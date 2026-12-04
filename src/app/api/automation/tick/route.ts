import { type NextRequest, NextResponse } from "next/server";
import { runLangGraphAutonomousTask } from "@/lib/ai/langgraph-agent";
import { hasTrustedMutationOrigin } from "@/lib/auth/request";
import { verifyN8nCallbackAuth } from "@/lib/automation/n8n";
import { getServerEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/database";
import { pgUpsertAgentSchedule } from "@/lib/db/postgres";

function isAuthorizedTick(request: NextRequest): boolean {
  const env = getServerEnv();
  const cronSecret = process.env.CRON_SECRET?.trim();
  const auth = request.headers.get("authorization") ?? "";
  if (cronSecret && (auth === `Bearer ${cronSecret}` || verifyN8nCallbackAuth(request.headers, "", cronSecret))) {
    return true;
  }
  if (env.n8nWebhookSecret && verifyN8nCallbackAuth(request.headers, "", env.n8nWebhookSecret)) {
    return true;
  }
  const origin = request.headers.get("origin");
  return request.method === "POST" && Boolean(origin) && hasTrustedMutationOrigin(request);
}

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

type TickPayload = {
  ok: true;
  executedCount: number;
  results: Array<{ scheduleId: string; name: string; taskId?: string; status?: string }>;
  timestamp: string;
};

let activeTickPromise: Promise<TickPayload> | null = null;

async function executeDueTickWork(): Promise<TickPayload> {
  const db = getDb();
  const due = readDueSchedules(db, 2);
  const results: Array<{ scheduleId: string; name: string; taskId?: string; status?: string }> = [];

  for (const schedule of due) {
    const outcome = await runLangGraphAutonomousTask({
      goal: schedule.prompt,
      citySlug: schedule.citySlug,
      requireApproval: false,
      dispatchN8n: schedule.n8nEnabled,
    });
    db.markScheduleRan(schedule.id);
    const updated = db.listAgentSchedules().find((s) => s.id === schedule.id);
    if (updated) {
      void pgUpsertAgentSchedule(updated);
    }
    results.push({
      scheduleId: schedule.id,
      name: schedule.name,
      taskId: outcome.task?.id,
      status: outcome.task?.status,
    });
  }

  return {
    ok: true,
    executedCount: results.length,
    results,
    timestamp: new Date().toISOString(),
  };
}

async function runDueTick() {
  try {
    if (!activeTickPromise) {
      activeTickPromise = executeDueTickWork().finally(() => {
        activeTickPromise = null;
      });
    }
    const payload = await activeTickPromise;
    return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Autonomous tick failed." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedTick(request)) {
    return NextResponse.json({ error: "Unauthorized autonomous tick request." }, { status: 401 });
  }
  return runDueTick();
}

export async function POST(request: NextRequest) {
  if (!isAuthorizedTick(request)) {
    return NextResponse.json({ error: "Unauthorized autonomous tick request." }, { status: 401 });
  }
  return runDueTick();
}
