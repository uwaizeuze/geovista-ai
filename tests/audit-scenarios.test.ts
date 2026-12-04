import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { runAutonomousAgent } from "@/lib/ai/agent";
import { runLangGraphAutonomousTask, cancelLangGraphTask } from "@/lib/ai/langgraph-agent";
import { canUsePaidProvider, consumeFreeQuota, markQuotaExhausted } from "@/lib/ai/zero-cost";
import { POST as controlCenterPost } from "@/app/api/automation/control-center/route";
import { POST as n8nCallbackPost } from "@/app/api/automation/n8n-callback/route";
import { POST as tickPost } from "@/app/api/automation/tick/route";
import { POST as nativeWebhookPost } from "@/app/api/automation/webhook/geovista-agent/route";
import { getDb } from "@/lib/db/database";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe("Autonomous Agent Audit Scenarios A–I", () => {
  it("Scenario A (Tourism Research): selects tools and creates a Dal Lake 1-day itinerary", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const outcome = await runLangGraphAutonomousTask({
      goal: "Find the best tourist places near Dal Lake, Srinagar, and generate a one-day travel itinerary.",
      citySlug: "srinagar",
    });
    expect(outcome.task?.status).toBe("completed");
    expect(outcome.payload?.toolExecutions.length).toBeGreaterThan(0);
    expect(outcome.payload?.toolExecutions.some((t) => t.tool === "create_itinerary")).toBe(true);
    expect(outcome.payload?.reply).toMatch(/Dal Lake|Day 1|Itinerary/i);
  });

  it("Scenario B (Weather Intelligence): executes weather lookup and outputs grounded recommendation", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const payload = await runAutonomousAgent({
      message: "Check today's weather in Srinagar and recommend suitable outdoor activities.",
      citySlug: "srinagar",
    });
    expect(payload.toolExecutions.some((t) => t.tool === "get_live_weather")).toBe(true);
    expect(payload.reply.length).toBeGreaterThan(20);
  });

  it("Scenario C (Route Planning): computes route geometry from Lal Chowk to Dal Lake", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.TOMTOM_API_KEY;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("osrm") || url.includes("openstreetmap")) {
        return new Response(
          JSON.stringify({
            code: "Ok",
            routes: [
              {
                distance: 4200,
                duration: 540,
                geometry: {
                  coordinates: [
                    [74.8096, 34.0725],
                    [74.824, 34.085],
                    [74.8439, 34.1027],
                  ],
                },
                legs: [
                  {
                    steps: [
                      { name: "Residency Road", distance: 1200, duration: 180, maneuver: { type: "depart" } },
                      { name: "Boulevard Road", distance: 3000, duration: 360, maneuver: { type: "turn", modifier: "left" } },
                    ],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    });
    const payload = await runAutonomousAgent({
      message: "Find a route from Lal Chowk to Dal Lake and identify nearby attractions.",
      citySlug: "srinagar",
    });
    expect(payload.toolExecutions.some((t) => t.tool === "get_route")).toBe(true);
    expect(payload.toolExecutions.some((t) => t.tool === "find_nearby_places")).toBe(true);
    expect(payload.activeRoute).not.toBeNull();
    expect(payload.activeRoute?.origin.name).toMatch(/Lal Chowk/i);
    expect(payload.activeRoute?.destination.name).toMatch(/Dal Lake/i);
    expect(payload.activeRoute?.geometry.length).toBeGreaterThanOrEqual(2);
  });

  it("Scenario D (Emergency Assistance): retrieves verified emergency contacts without contacting services", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const payload = await runAutonomousAgent({
      message: "Find nearby hospitals and verified emergency contact numbers.",
      citySlug: "srinagar",
    });
    expect(payload.toolExecutions.some((t) => t.tool === "getVerifiedEmergencyContacts")).toBe(true);
    expect(payload.reply).toMatch(/112|Hospital|Emergency/i);
  });

  it("Scenario E (Autonomous Background Workflow): executes due schedule via /api/automation/tick", async () => {
    process.env.N8N_WEBHOOK_SECRET = "scenario-e-secret-32chars-minimum";
    const db = getDb();
    const sched = db.upsertAgentSchedule({
      name: "Scenario E Weather Sync",
      citySlug: "srinagar",
      prompt: "Check today's weather in Srinagar",
      intervalMinutes: 60,
      n8nEnabled: false,
      enabled: true,
    });
    (db as unknown as { db: { prepare: (q: string) => { run: (...a: unknown[]) => void } } }).db
      .prepare("UPDATE agent_schedules SET next_run_at = ? WHERE id = ?")
      .run("2020-01-01T00:00:00.000Z", sched.id);

    const res = await tickPost(
      new NextRequest("http://localhost:3000/api/automation/tick", {
        method: "POST",
        headers: { "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET },
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; executedCount: number };
    expect(json.ok).toBe(true);
    expect(json.executedCount).toBeGreaterThanOrEqual(1);
    db.deleteAgentSchedule(sched.id);
  });

  it("Scenario F (Provider Failure): degrades gracefully from upstream 503 to deterministic tools", async () => {
    process.env.GEMINI_API_KEY = "simulated-key";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("Upstream error", { status: 503 }));

    const outcome = await runLangGraphAutonomousTask({
      goal: "Check today's weather in Srinagar",
      citySlug: "srinagar",
    });
    expect(outcome.task?.status).toBe("completed");
    expect(outcome.payload?.engine).toBe("deterministic_tool_orchestrator");
  });

  it("Scenario G (Quota Exhaustion): pauses exhausted Gemini quota without switching to paid providers", async () => {
    process.env.FREE_ONLY_MODE = "true";
    markQuotaExhausted("gemini-free", 180, "Scenario G simulated daily quota reached");
    const quotaCheck = consumeFreeQuota("gemini-free");
    expect(quotaCheck.allowed).toBe(false);
    expect(canUsePaidProvider("openai-paid").allowed).toBe(false);
    expect(canUsePaidProvider("google-places").allowed).toBe(false);

    const payload = await runAutonomousAgent({
      message: "Check today's weather in Srinagar",
      citySlug: "srinagar",
    });
    expect(payload.engine).toBe("deterministic_tool_orchestrator");
  });

  it("Scenario H (Unauthorized & Replayed Webhook): rejects invalid secrets and expired timestamps", async () => {
    process.env.N8N_WEBHOOK_SECRET = "scenario-h-secret-32chars-minimum";
    const body = JSON.stringify({ goal: "Highlight Dal Lake", citySlug: "srinagar" });

    const noAuth = await nativeWebhookPost(
      new NextRequest("http://localhost:3000/api/automation/webhook/geovista-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      })
    );
    expect(noAuth.status).toBe(401);

    const staleTimestamp = String(Date.now() - 10 * 60_000);
    const replayRes = await n8nCallbackPost(
      new NextRequest("http://localhost:3000/api/automation/n8n-callback", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET,
          "x-geovista-timestamp": staleTimestamp,
        },
        body,
      })
    );
    expect(replayRes.status).toBe(401);
  });

  it("Scenario I (Duplicate Prevention, Cancel & Retry): prevents duplicate idempotent tasks and supports cancel/retry", async () => {
    process.env.N8N_WEBHOOK_SECRET = "scenario-i-secret-32chars-minimum";
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const idem = `idem-${Date.now()}`;
    const body = JSON.stringify({
      goal: "Highlight Dal Lake for idempotency check",
      citySlug: "srinagar",
      idempotencyKey: idem,
    });

    const firstRes = await nativeWebhookPost(
      new NextRequest("http://localhost:3000/api/automation/webhook/geovista-agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET,
        },
        body,
      })
    );
    const firstJson = (await firstRes.json()) as { deduplicated: boolean; task: { id: string } };
    expect(firstJson.deduplicated).toBe(false);

    const secondRes = await nativeWebhookPost(
      new NextRequest("http://localhost:3000/api/automation/webhook/geovista-agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET,
        },
        body,
      })
    );
    const secondJson = (await secondRes.json()) as { deduplicated: boolean; task: { id: string } };
    expect(secondJson.deduplicated).toBe(true);
    expect(secondJson.task.id).toBe(firstJson.task.id);

    // Verify task cancellation and retry
    const pendingTask = getDb().createAgentTask({
      citySlug: "srinagar",
      goal: "Highlight Dal Lake for cancel & retry test",
      status: "awaiting_approval",
      engine: "langgraph_geovista_v1",
      plan: ["Step 1"],
    });
    const cancelled = cancelLangGraphTask(pendingTask.id);
    expect(cancelled?.status).toBe("cancelled");

    const retryRes = await controlCenterPost(
      new NextRequest("http://localhost:3000/api/automation/control-center", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry_task", id: pendingTask.id }),
      })
    );
    expect(retryRes.status).toBe(200);
    const retryJson = (await retryRes.json()) as { ok: boolean; retriedFromId: string; task: { id: string } };
    expect(retryJson.ok).toBe(true);
    expect(retryJson.retriedFromId).toBe(pendingTask.id);
    expect(retryJson.task.id).not.toBe(pendingTask.id);
  });
});
