import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { cancelLangGraphTask, runLangGraphAutonomousTask } from "@/lib/ai/langgraph-agent";
import { getZeroCostQuotaSnapshot } from "@/lib/ai/zero-cost";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, getCurrentUser } from "@/lib/auth/session";
import { seedBuiltInAutonomousWorkflows } from "@/lib/automation/builtin-workflows";
import {
  dispatchToN8nCommunity,
  fetchN8nControlPlane,
  getN8nStatus,
  provisionGeoVistaWorkflowsToN8n,
  testN8nConnection,
} from "@/lib/automation/n8n";
import { getDb } from "@/lib/db/database";
import {
  pgDeleteAgentSchedule,
  pgUpsertAgentApproval,
  pgUpsertAgentSchedule,
  pgUpsertAgentTask,
} from "@/lib/db/postgres";
import { getProviderHealthList } from "@/lib/providers/orchestrator";

function readDueSchedules(db: ReturnType<typeof getDb>, limit: number) {
  if (typeof db.getDueAgentSchedules === "function") {
    return db.getDueAgentSchedules(limit);
  }
  const nowIso = new Date().toISOString();
  return db
    .listAgentSchedules()
    .filter((s) => s.enabled && (!s.nextRunAt || s.nextRunAt <= nowIso))
    .slice(0, limit);
}

export async function GET() {
  try {
    const db = getDb();
    const user = await getCurrentUser().catch(() => null);
    const isOperator = user?.role === "admin" || user?.role === "moderator";
    const n8n = getN8nStatus();
    const n8nControlPlane =
      n8n.configured && n8n.apiKeyConfigured && isOperator
        ? await fetchN8nControlPlane()
        : {
            apiConfigured: false,
            reachable: false,
            workflowsCount: 0,
            activeWorkflowsCount: 0,
            recentExecutionsCount: 0,
            workflows: [],
            error: null,
          };
    return NextResponse.json(
      {
        tasks: db.listAgentTasks(30),
        runs: db.listAgentRuns(60),
        schedules: db.listAgentSchedules(),
        dueSchedulesCount: readDueSchedules(db, 10).length,
        approvals: db.listAgentApprovals(),
        recentLogs: isOperator ? db.getRecentAgentLogs(25) : [],
        providers: getProviderHealthList(),
        quota: getZeroCostQuotaSnapshot(),
        n8n,
        n8nControlPlane,
        operatorAuthorized: isOperator,
        timestamp: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load control center telemetry." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("run_task"),
    goal: z.string().trim().min(3).max(600),
    citySlug: z.string().trim().min(1).max(80).default("srinagar"),
    requireApproval: z.boolean().optional().default(false),
    dispatchN8n: z.boolean().optional().default(false),
    idempotencyKey: z.string().trim().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("cancel_task"),
    id: z.string().trim().min(1).max(80),
  }),
  z.object({
    action: z.literal("retry_task"),
    id: z.string().trim().min(1).max(80),
  }),
  z.object({
    action: z.literal("create_schedule"),
    name: z.string().trim().min(2).max(120),
    citySlug: z.string().trim().min(1).max(80).default("srinagar"),
    prompt: z.string().trim().min(3).max(600),
    intervalMinutes: z.number().int().min(5).max(1440).default(60),
    n8nEnabled: z.boolean().optional().default(false),
    enabled: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal("toggle_schedule"),
    id: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("run_schedule"),
    id: z.string().trim().min(1).max(80),
  }),
  z.object({
    action: z.literal("delete_schedule"),
    id: z.string().trim().min(1).max(80),
  }),
  z.object({
    action: z.literal("resolve_approval"),
    id: z.string().trim().min(1).max(80),
    decision: z.enum(["approved", "rejected"]),
  }),
  z.object({
    action: z.literal("test_n8n"),
    citySlug: z.string().trim().min(1).max(80).default("srinagar"),
  }),
  z.object({
    action: z.literal("sync_n8n_workflows"),
  }),
  z.object({
    action: z.literal("run_due_schedules"),
  }),
  z.object({
    action: z.literal("seed_builtin_workflows"),
    citySlug: z.string().trim().min(1).max(80).default("srinagar"),
  }),
]);

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`automation:${ip}`, 25);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Automation rate limit exceeded. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.resetInSeconds) } }
    );
  }

  const { data, oversized } = await readBoundedJson(request, 32_768);
  if (oversized) {
    return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  }
  const parsed = actionSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid automation action payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const user = await getCurrentUser().catch(() => null);
  const body = parsed.data;

  switch (body.action) {
    case "run_task": {
      const outcome = await runLangGraphAutonomousTask({
        goal: body.goal,
        citySlug: body.citySlug,
        requireApproval: body.requireApproval,
        dispatchN8n: body.dispatchN8n,
        idempotencyKey: body.idempotencyKey,
      });
      return NextResponse.json({ ok: true, ...outcome });
    }

    case "cancel_task": {
      const cancelled = cancelLangGraphTask(body.id);
      if (!cancelled) {
        return NextResponse.json({ error: "Task not found." }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        task: cancelled,
        n8nMessage: `Task ${cancelled.id} marked cancelled.`,
      });
    }

    case "retry_task": {
      const existing = db.getAgentTaskById(body.id);
      if (!existing) {
        return NextResponse.json({ error: "Task not found." }, { status: 404 });
      }
      const outcome = await runLangGraphAutonomousTask({
        goal: existing.goal,
        citySlug: existing.citySlug,
        requireApproval: false,
        dispatchN8n: false,
      });
      return NextResponse.json({ ok: true, ...outcome, retriedFromId: existing.id });
    }

    case "create_schedule": {
      const schedule = db.upsertAgentSchedule({
        name: body.name,
        citySlug: body.citySlug,
        prompt: body.prompt,
        intervalMinutes: body.intervalMinutes,
        n8nEnabled: body.n8nEnabled,
        enabled: body.enabled,
      });
      void pgUpsertAgentSchedule(schedule);
      return NextResponse.json({ ok: true, schedule }, { status: 201 });
    }

    case "toggle_schedule": {
      const existing = db.listAgentSchedules().find((s) => s.id === body.id);
      if (!existing) {
        return NextResponse.json({ error: "Schedule not found." }, { status: 404 });
      }
      const updated = db.upsertAgentSchedule({
        id: existing.id,
        name: existing.name,
        citySlug: existing.citySlug,
        prompt: existing.prompt,
        intervalMinutes: existing.intervalMinutes,
        n8nEnabled: existing.n8nEnabled,
        enabled: body.enabled,
      });
      void pgUpsertAgentSchedule(updated);
      return NextResponse.json({ ok: true, schedule: updated });
    }

    case "run_schedule": {
      const existing = db.listAgentSchedules().find((s) => s.id === body.id);
      if (!existing) {
        return NextResponse.json({ error: "Schedule not found." }, { status: 404 });
      }
      const outcome = await runLangGraphAutonomousTask({
        goal: existing.prompt,
        citySlug: existing.citySlug,
        requireApproval: false,
        dispatchN8n: existing.n8nEnabled,
      });
      db.markScheduleRan(existing.id);
      const updatedSchedule = db.listAgentSchedules().find((s) => s.id === existing.id);
      if (updatedSchedule) {
        void pgUpsertAgentSchedule(updatedSchedule);
      }
      return NextResponse.json({ ok: true, ...outcome });
    }

    case "delete_schedule": {
      db.deleteAgentSchedule(body.id);
      void pgDeleteAgentSchedule(body.id);
      return NextResponse.json({ ok: true });
    }

    case "resolve_approval": {
      const resolved = db.resolveAgentApproval(
        body.id,
        body.decision,
        user?.email ?? "workspace-operator"
      );
      if (!resolved) {
        return NextResponse.json({ error: "Approval record not found." }, { status: 404 });
      }
      let n8nMessage: string | null = null;
      if (body.decision === "approved") {
        db.updateAgentTask(resolved.taskId, { status: "completed" });
        if (resolved.payload.dispatchN8n) {
          const n8nRes = await dispatchToN8nCommunity({
            event: "geovista.approval.executed",
            taskId: resolved.taskId,
            citySlug: String(resolved.payload.citySlug ?? "srinagar"),
            summary: String(resolved.payload.summary ?? resolved.summary),
            data: resolved.payload,
          });
          n8nMessage = n8nRes.message;
          db.addAgentRunStep({
            taskId: resolved.taskId,
            stepName: "n8n_dispatch",
            status: n8nRes.delivered ? "completed" : "failed",
            detail: n8nRes.message,
            durationMs: 1,
          });
        }
      } else {
        db.updateAgentTask(resolved.taskId, { status: "failed", validationStatus: "failed" });
      }
      const updatedTask = db.listAgentTasks(40).find((t) => t.id === resolved.taskId);
      void (async () => {
        if (updatedTask) {
          await pgUpsertAgentTask(updatedTask);
        }
        await pgUpsertAgentApproval({
          id: resolved.id,
          taskId: resolved.taskId,
          actionType: resolved.actionType,
          payload: resolved.payload,
          summary: resolved.summary,
          status: resolved.status,
          resolvedBy: resolved.reviewedBy,
          resolvedAt: resolved.reviewedAt,
        });
      })();
      return NextResponse.json({ ok: true, approval: resolved, n8nMessage });
    }

    case "test_n8n": {
      const probe = await testN8nConnection(body.citySlug);
      return NextResponse.json({ ok: probe.delivered, probe, n8nMessage: probe.message });
    }

    case "sync_n8n_workflows": {
      const syncResult = await provisionGeoVistaWorkflowsToN8n();
      return NextResponse.json({ ...syncResult, n8nMessage: syncResult.message });
    }

    case "run_due_schedules": {
      const due = readDueSchedules(db, 2);
      const executed: Array<{ scheduleId: string; taskId?: string }> = [];
      for (const s of due) {
        const outcome = await runLangGraphAutonomousTask({
          goal: s.prompt,
          citySlug: s.citySlug,
          requireApproval: false,
          dispatchN8n: s.n8nEnabled,
        });
        db.markScheduleRan(s.id);
        const updated = db.listAgentSchedules().find((row) => row.id === s.id);
        if (updated) void pgUpsertAgentSchedule(updated);
        executed.push({ scheduleId: s.id, taskId: outcome.task?.id });
      }
      return NextResponse.json({
        ok: true,
        executedCount: executed.length,
        executed,
        n8nMessage:
          executed.length > 0
            ? `Autonomous Agent executed ${executed.length} due workflow(s).`
            : "No due scheduled workflows at this time.",
      });
    }

    case "seed_builtin_workflows": {
      const seeded = seedBuiltInAutonomousWorkflows(body.citySlug);
      return NextResponse.json({
        ok: true,
        createdCount: seeded.created.length,
        skippedCount: seeded.skipped,
        n8nMessage:
          seeded.created.length > 0
            ? `Loaded ${seeded.created.length} built-in free workflows for ${body.citySlug} (₹0/mo Native Mode).`
            : `All ${seeded.skipped} built-in workflows are already loaded.`,
      });
    }
  }
}
