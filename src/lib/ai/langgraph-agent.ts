import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runAutonomousAgent } from "@/lib/ai/agent";
import { dispatchToN8nCommunity } from "@/lib/automation/n8n";
import { getDb, type AgentTaskEntry } from "@/lib/db/database";
import {
  pgRecordAgentRunStep,
  pgUpsertAgentApproval,
  pgUpsertAgentTask,
} from "@/lib/db/postgres";
import type { AgentResponsePayload } from "@/lib/types/geo";

const AgentGraphState = Annotation.Root({
  taskId: Annotation<string>,
  goal: Annotation<string>,
  citySlug: Annotation<string>,
  requireApproval: Annotation<boolean>,
  dispatchN8n: Annotation<boolean>,
  idempotencyKey: Annotation<string | undefined>,
  startedAtMs: Annotation<number>,
  plan: Annotation<string[]>,
  agentPayload: Annotation<AgentResponsePayload | null>,
  validationStatus: Annotation<AgentTaskEntry["validationStatus"]>,
  finalStatus: Annotation<AgentTaskEntry["status"]>,
  approvalId: Annotation<string | null>,
  n8nMessage: Annotation<string | null>,
});

type GraphState = typeof AgentGraphState.State;

const globalControllers = globalThis as unknown as {
  __geovistaActiveTaskControllers?: Map<string, AbortController>;
};

function getControllerMap(): Map<string, AbortController> {
  if (!globalControllers.__geovistaActiveTaskControllers) {
    globalControllers.__geovistaActiveTaskControllers = new Map();
  }
  return globalControllers.__geovistaActiveTaskControllers;
}

export function cancelLangGraphTask(taskId: string): AgentTaskEntry | null {
  const controller = getControllerMap().get(taskId);
  if (controller) {
    controller.abort(new Error("Cancelled by operator"));
  }
  const db = getDb();
  const existing = db.getAgentTaskById(taskId);
  if (!existing) return null;
  if (
    existing.status === "queued" ||
    existing.status === "planning" ||
    existing.status === "running" ||
    existing.status === "awaiting_approval"
  ) {
    db.updateAgentTask(taskId, {
      status: "cancelled",
      validationStatus: "failed",
      resultSummary: existing.resultSummary || "Task cancelled by operator.",
    });
    db.addAgentRunStep({
      taskId,
      stepName: "cancel",
      status: "failed",
      detail: "Cancelled by operator",
      durationMs: 1,
    });
    const updated = db.getAgentTaskById(taskId);
    if (updated) void pgUpsertAgentTask(updated);
    return updated;
  }
  return existing;
}

function buildExecutionPlan(goal: string): string[] {
  const steps = ["Resolve active geography & free-tier quota budget"];
  if (/weather|rain|snow|forecast|temp/i.test(goal)) {
    steps.push("Fetch live Open-Meteo weather & hazard cues");
  }
  if (/traffic|road|route|drive|directions|dal lake|lal chowk|jam/i.test(goal)) {
    steps.push("Inspect road corridors, congestion delays & OSRM routing");
  }
  if (/animal|veterinar|wildlife|stray|bird/i.test(goal)) {
    steps.push("Triage animal/wildlife incident, check nearby vet shelters & surface mandatory safety guidance");
  }
  if (/hospital|police|sos|emergency|helpline|safety|phone/i.test(goal)) {
    steps.push("Procure verified Wikidata / official NIC helplines & Overpass facilities");
  }
  if (/hotel|houseboat|resort|homestay|stay|book|budget|itinerary|trip/i.test(goal)) {
    steps.push("Query accommodations/itinerary & enforce mandatory human booking approval gate");
  }
  if (/restaurant|cafe|wazwan|kahwa|shikara|gondola|tour|iconic|nearby|market|discover/i.test(goal)) {
    steps.push("Query nearby OSM / curated travel POIs, cuisine & weather-checked activities");
  }
  if (steps.length === 1) {
    steps.push("Execute grounded GeoVista geospatial & travel intelligence tools");
  }
  steps.push("Validate tool grounding & persist task audit trail");
  return steps;
}

const graph = new StateGraph(AgentGraphState)
  .addNode("plan_node", (state: GraphState) => {
    const db = getDb();
    const steps = buildExecutionPlan(state.goal);
    const task = db.createAgentTask({
      id: state.taskId,
      citySlug: state.citySlug,
      goal: state.goal,
      status: "planning",
      engine: "langgraph_geovista_v1",
      plan: steps,
      idempotencyKey: state.idempotencyKey,
    });
    db.addAgentRunStep({
      taskId: task.id,
      stepName: "plan",
      status: "completed",
      detail: `Planned ${steps.length} LangGraph steps for ${state.citySlug}`,
      durationMs: Math.max(1, Date.now() - state.startedAtMs),
    });
    return { plan: steps };
  })
  .addNode("execute_node", async (state: GraphState) => {
    const db = getDb();
    const t0 = Date.now();
    db.updateAgentTask(state.taskId, { status: "running" });
    const signal = getControllerMap().get(state.taskId)?.signal;

    const payload = await runAutonomousAgent({
      message: state.goal,
      citySlug: state.citySlug,
      simulateTraffic: false,
      signal,
    });

    const elapsed = Date.now() - t0;
    db.addAgentRunStep({
      taskId: state.taskId,
      stepName: "execute",
      status: "completed",
      detail: `Engine=${payload.engine}; tools=[${payload.toolExecutions.map((e) => e.tool).join(", ") || "none"}]`,
      durationMs: elapsed,
    });

    return { agentPayload: payload };
  })
  .addNode("validate_node", (state: GraphState) => {
    const db = getDb();
    const payload = state.agentPayload;
    const hasTools = Boolean(payload && payload.toolExecutions.length > 0);
    const hasReply = Boolean(payload && payload.reply.trim().length > 0);
    const validationStatus: AgentTaskEntry["validationStatus"] =
      hasReply && hasTools ? "verified" : hasReply ? "partial" : "failed";

    let approvalId: string | null = null;
    let finalStatus: AgentTaskEntry["status"] = hasReply ? "completed" : "failed";

    if (state.requireApproval && hasReply) {
      const approval = db.createAgentApproval({
        taskId: state.taskId,
        actionType: state.dispatchN8n ? "n8n_webhook_dispatch" : "autonomous_task_review",
        payload: {
          citySlug: state.citySlug,
          goal: state.goal,
          dispatchN8n: state.dispatchN8n,
          summary: payload?.reply.slice(0, 400) ?? "",
        },
        summary: `Review autonomous run for "${state.goal.slice(0, 90)}"`,
      });
      approvalId = approval.id;
      finalStatus = "awaiting_approval";
    }

    db.addAgentRunStep({
      taskId: state.taskId,
      stepName: "validate",
      status: finalStatus === "awaiting_approval" ? "awaiting_approval" : "completed",
      detail: `Validation=${validationStatus}; tools=${payload?.toolExecutions.length ?? 0}`,
      durationMs: 2,
    });

    return { validationStatus, finalStatus, approvalId };
  })
  .addNode("finalize_node", async (state: GraphState) => {
    const db = getDb();
    const payload = state.agentPayload;
    let n8nMessage: string | null = null;

    if (state.dispatchN8n && state.finalStatus === "completed") {
      const t0 = Date.now();
      const n8nRes = await dispatchToN8nCommunity({
        event: "geovista.agent.completed",
        taskId: state.taskId,
        citySlug: state.citySlug,
        summary: payload?.reply.slice(0, 600) ?? "",
        data: {
          engine: payload?.engine,
          toolsCalled: payload?.toolExecutions.map((e) => e.tool) ?? [],
        },
      });
      n8nMessage = n8nRes.message;
      db.addAgentRunStep({
        taskId: state.taskId,
        stepName: "n8n_dispatch",
        status: n8nRes.delivered ? "completed" : "failed",
        detail: n8nRes.message,
        durationMs: Date.now() - t0,
      });
    }

    const totalMs = Math.max(1, Date.now() - state.startedAtMs);
    db.updateAgentTask(state.taskId, {
      status: state.finalStatus,
      engine: `langgraph:${payload?.engine ?? "deterministic"}`,
      resultSummary: payload?.reply.slice(0, 500) ?? "No output generated.",
      toolsCalled: payload?.toolExecutions.map((e) => e.tool) ?? [],
      validationStatus: state.validationStatus,
      durationMs: totalMs,
    });

    return { n8nMessage };
  })
  .addEdge(START, "plan_node")
  .addEdge("plan_node", "execute_node")
  .addEdge("execute_node", "validate_node")
  .addEdge("validate_node", "finalize_node")
  .addEdge("finalize_node", END)
  .compile();

export async function runLangGraphAutonomousTask(params: {
  goal: string;
  citySlug?: string;
  requireApproval?: boolean;
  dispatchN8n?: boolean;
  idempotencyKey?: string;
}): Promise<{
  task: AgentTaskEntry | undefined;
  payload: AgentResponsePayload | null;
  approvalId: string | null;
  n8nMessage: string | null;
  deduplicated?: boolean;
}> {
  const db = getDb();
  const idem = params.idempotencyKey?.trim();
  if (idem) {
    const existing = db.findAgentTaskByIdempotencyKey(idem);
    if (existing) {
      return {
        task: existing,
        payload: null,
        approvalId: null,
        n8nMessage: "Duplicate request prevented by idempotency key.",
        deduplicated: true,
      };
    }
  }

  const taskId = `lg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const controller = new AbortController();
  getControllerMap().set(taskId, controller);

  let finalState: GraphState | null = null;
  try {
    finalState = await graph.invoke({
      taskId,
      goal: params.goal.trim(),
      citySlug: params.citySlug?.trim() || "srinagar",
      requireApproval: Boolean(params.requireApproval),
      dispatchN8n: Boolean(params.dispatchN8n),
      idempotencyKey: idem,
      startedAtMs: Date.now(),
      plan: [],
      agentPayload: null,
      validationStatus: "pending",
      finalStatus: "planning",
      approvalId: null,
      n8nMessage: null,
    });
  } catch (err) {
    if (controller.signal.aborted) {
      db.updateAgentTask(taskId, {
        status: "cancelled",
        validationStatus: "failed",
        resultSummary: "Task cancelled during execution.",
      });
    } else {
      db.updateAgentTask(taskId, {
        status: "failed",
        validationStatus: "failed",
        resultSummary: err instanceof Error ? err.message.slice(0, 300) : "Execution error",
      });
    }
  } finally {
    getControllerMap().delete(taskId);
  }

  const task = db.getAgentTaskById(taskId) ?? undefined;
  if (task) {
    const runs = db.listAgentRuns(60).filter((r) => r.taskId === task.id).reverse();
    const approval = finalState?.approvalId
      ? db.listAgentApprovals().find((a) => a.id === finalState.approvalId)
      : null;
    void (async () => {
      await pgUpsertAgentTask(task);
      for (const step of runs) {
        await pgRecordAgentRunStep(step);
      }
      if (approval) {
        await pgUpsertAgentApproval({
          id: approval.id,
          taskId: approval.taskId,
          actionType: approval.actionType,
          payload: approval.payload,
          summary: approval.summary,
          status: approval.status,
          resolvedBy: approval.reviewedBy,
          resolvedAt: approval.reviewedAt,
        });
      }
    })();
  }
  return {
    task,
    payload: finalState?.agentPayload ?? null,
    approvalId: finalState?.approvalId ?? null,
    n8nMessage: finalState?.n8nMessage ?? null,
  };
}
