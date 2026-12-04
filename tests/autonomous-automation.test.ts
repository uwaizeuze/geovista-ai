import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  canUsePaidProvider,
  consumeFreeQuota,
  getZeroCostQuotaSnapshot,
  markQuotaExhausted,
} from "@/lib/ai/zero-cost";
import { runLangGraphAutonomousTask } from "@/lib/ai/langgraph-agent";
import { dispatchToN8nCommunity, signN8nPayload } from "@/lib/automation/n8n";
import { GET as controlCenterGet, POST as controlCenterPost } from "@/app/api/automation/control-center/route";
import { POST as n8nCallbackPost } from "@/app/api/automation/n8n-callback/route";
import { GET as tickGet, POST as tickPost } from "@/app/api/automation/tick/route";
import { POST as nativeWebhookPost } from "@/app/api/automation/webhook/geovista-agent/route";
import { BUILTIN_AUTONOMOUS_WORKFLOWS } from "@/lib/automation/builtin-workflows";
import { getDb } from "@/lib/db/database";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe("Zero-Cost Architecture & Free-Tier Budgets", () => {
  it("blocks paid commercial providers when FREE_ONLY_MODE is enabled", () => {
    process.env.FREE_ONLY_MODE = "true";
    const res = canUsePaidProvider("google-places");
    expect(res.allowed).toBe(false);
    expect(res.reason).toContain("FREE_ONLY_MODE");

    const snap = getZeroCostQuotaSnapshot();
    expect(snap.freeOnlyMode).toBe(true);
    expect(snap.estimatedMonthlyCostInr).toBe(0);
  });

  it("handles free-tier quota exhaustion cooldown cleanly", () => {
    const initial = consumeFreeQuota("wikidata");
    expect(initial.allowed).toBe(true);

    markQuotaExhausted("openai-free", 120, "Test 429 cooldown");
    const blocked = consumeFreeQuota("openai-free");
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain("429 cooldown");
  });
});

describe("LangGraph.js Autonomous Agent & Persistent Control Center", () => {
  it("executes a stateful LangGraph plan -> execute -> validate -> finalize task and persists approvals", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 404 }));

    const result = await runLangGraphAutonomousTask({
      goal: "Highlight Dal Lake and show weather advisories",
      citySlug: "srinagar",
      requireApproval: true,
      dispatchN8n: false,
    });

    expect(result.task).toBeDefined();
    expect(result.task?.status).toBe("awaiting_approval");
    expect(result.task?.plan.length).toBeGreaterThanOrEqual(2);
    expect(result.approvalId).toBeTruthy();

    const getRes = await controlCenterGet();
    expect(getRes.status).toBe(200);
    const overview = (await getRes.json()) as {
      tasks: Array<{ id: string }>;
      runs: Array<{ taskId: string }>;
      approvals: Array<{ id: string; status: string }>;
      quota: { estimatedMonthlyCostInr: number };
    };
    expect(overview.tasks.some((t) => t.id === result.task?.id)).toBe(true);
    expect(overview.runs.some((r) => r.taskId === result.task?.id)).toBe(true);
    expect(overview.approvals.some((a) => a.id === result.approvalId && a.status === "pending")).toBe(true);
    expect(overview.quota.estimatedMonthlyCostInr).toBe(0);

    // Approve the pending action through the Control Center POST endpoint
    const approveReq = new NextRequest("http://localhost:3000/api/automation/control-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve_approval", id: result.approvalId, decision: "approved" }),
    });
    const approveRes = await controlCenterPost(approveReq);
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as { approval: { status: string } };
    expect(approveJson.approval.status).toBe("approved");
  });

  it("creates, runs, and deletes scheduled automation workflows", async () => {
    const createReq = new NextRequest("http://localhost:3000/api/automation/control-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create_schedule",
        name: "Dal Lake Hourly Weather Check",
        citySlug: "srinagar",
        prompt: "Check Dal Lake weather conditions",
        intervalMinutes: 60,
        n8nEnabled: false,
      }),
    });
    const createRes = await controlCenterPost(createReq);
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { schedule: { id: string } };

    const delReq = new NextRequest("http://localhost:3000/api/automation/control-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_schedule", id: created.schedule.id }),
    });
    const delRes = await controlCenterPost(delReq);
    expect(delRes.status).toBe(200);
  });
});

describe("Self-Hosted n8n Community Edition Integration", () => {
  it("reports unconfigured transparently when N8N_WEBHOOK_URL is absent", async () => {
    delete process.env.N8N_WEBHOOK_URL;
    const res = await dispatchToN8nCommunity({
      event: "test.event",
      taskId: "t-1",
      citySlug: "srinagar",
      summary: "Test",
    });
    expect(res.configured).toBe(false);
    expect(res.delivered).toBe(false);
  });

  it("signs and dispatches webhooks when N8N_WEBHOOK_URL and N8N_WEBHOOK_SECRET are set", async () => {
    process.env.N8N_WEBHOOK_URL = "https://n8n.example.org/webhook/geovista";
    process.env.N8N_WEBHOOK_SECRET = "super-secret-hmac-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok", { status: 200 }));

    const res = await dispatchToN8nCommunity({
      event: "geovista.agent.completed",
      taskId: "t-2",
      citySlug: "srinagar",
      summary: "Weather verified",
    });
    expect(res.configured).toBe(true);
    expect(res.delivered).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const headers = fetchSpy.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers["X-GeoVista-Signature"]).toMatch(/^sha256=[a-f0-9]{64}$/);
    expect(headers["X-Webhook-Secret"]).toBe("super-secret-hmac-key");
  });

  it("ships 11 valid importable n8n workflows and infra compose files", () => {
    const wfDir = path.join(process.cwd(), "infra", "n8n", "workflows");
    const files = fs.readdirSync(wfDir).filter((f) => f.endsWith(".json"));
    expect(files.length).toBe(11);
    for (const file of files) {
      const parsed = JSON.parse(fs.readFileSync(path.join(wfDir, file), "utf8")) as {
        name?: string;
        nodes?: unknown[];
        connections?: Record<string, unknown>;
      };
      expect(parsed.name).toBeTruthy();
      expect(Array.isArray(parsed.nodes) && parsed.nodes.length >= 2).toBe(true);
      expect(parsed.connections).toBeTypeOf("object");
    }
    expect(fs.existsSync(path.join(process.cwd(), "infra", "n8n", "compose.yaml"))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "infra", "n8n", "Caddyfile"))).toBe(true);
  });

  it("tests n8n connectivity via control-center test_n8n action", async () => {
    process.env.N8N_WEBHOOK_URL = "https://n8n.example.org/webhook/geovista-agent";
    process.env.N8N_API_KEY = "test-api-key";
    process.env.N8N_WEBHOOK_SECRET = "test-hmac-secret";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"received":true}', { status: 200 }));

    const req = new NextRequest("http://localhost:3000/api/automation/control-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "test_n8n", citySlug: "srinagar" }),
    });
    const res = await controlCenterPost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; n8nMessage: string };
    expect(json.ok).toBe(true);
    expect(json.n8nMessage).toContain("Delivered");
  });

  it("authenticates inbound n8n callbacks via x-geovista-secret and HMAC x-geovista-signature", async () => {
    process.env.N8N_WEBHOOK_SECRET = "callback-hmac-secret-123456";
    const body = JSON.stringify({
      goal: "Highlight Dal Lake for scheduled briefing",
      citySlug: "srinagar",
      requireApproval: false,
    });

    const badReq = new NextRequest("http://localhost:3000/api/automation/n8n-callback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-geovista-secret": "wrong-secret" },
      body,
    });
    const badRes = await n8nCallbackPost(badReq);
    expect(badRes.status).toBe(401);

    const hmacSig = signN8nPayload(body, process.env.N8N_WEBHOOK_SECRET);
    const okReq = new NextRequest("http://localhost:3000/api/automation/n8n-callback", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-geovista-signature": hmacSig },
      body,
    });
    const okRes = await n8nCallbackPost(okReq);
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean; task: { id: string } };
    expect(okJson.ok).toBe(true);
    expect(okJson.task.id).toBeTruthy();
  });

  it("keeps .env.example free of committed live credentials", () => {
    const example = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
    expect(example).not.toMatch(/postgresql:\/\/neondb_owner:/i);
    expect(example).not.toMatch(/rediss:\/\/default:/i);
    expect(example).not.toMatch(/sk-proj-/i);
    expect(example).not.toMatch(/AIzaSy/);
    expect(example).not.toMatch(/pk\.eyJ/);
  });

  it("provisions GeoVista workflows via N8N_API_KEY REST API and activates GeoVista AI Automation", async () => {
    process.env.N8N_WEBHOOK_URL = "https://n8n.example.org/webhook/geovista-agent";
    process.env.N8N_API_KEY = "real-n8n-api-key-test";
    process.env.N8N_WEBHOOK_SECRET = "real-webhook-secret-for-n8n-cred-binding";

    let seq = 1;
    let credCreated = false;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/v1/workflows?limit=25")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/executions?limit=15")) {
        return new Response(JSON.stringify({ data: [{ id: "ex-1" }] }), { status: 200 });
      }
      if (url.endsWith("/api/v1/credentials") && init?.method === "POST") {
        credCreated = true;
        return new Response(JSON.stringify({ id: "cred-1", name: "GeoVista Webhook Secret" }), { status: 200 });
      }
      if (url.endsWith("/api/v1/workflows") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: `wf-${seq++}` }), { status: 200 });
      }
      if (url.endsWith("/activate") && init?.method === "POST") {
        return new Response(JSON.stringify({ active: true }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    const req = new NextRequest("http://localhost:3000/api/automation/control-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sync_n8n_workflows" }),
    });
    const res = await controlCenterPost(req);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; created: string[]; activated: string[] };
    expect(json.ok).toBe(true);
    expect(credCreated).toBe(true);
    expect(json.created.length).toBe(11);
    expect(json.activated).toContain("GeoVista AI Automation");
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("enforces auth on /api/automation/tick and runs due autonomous schedules", async () => {
    process.env.N8N_WEBHOOK_SECRET = "tick-auth-secret-32chars-minimum";
    const unauthReq = new NextRequest("http://localhost:3000/api/automation/tick", { method: "GET" });
    const unauthRes = await tickGet(unauthReq);
    expect(unauthRes.status).toBe(401);

    const db = getDb();
    const sched = db.upsertAgentSchedule({
      name: "Due Autonomous Check",
      citySlug: "srinagar",
      prompt: "Highlight Dal Lake for scheduled briefing",
      intervalMinutes: 60,
      n8nEnabled: false,
      enabled: true,
    });
    // Mark next_run_at in the past so getDueAgentSchedules picks it up
    (db as unknown as { db: { prepare: (q: string) => { run: (...a: unknown[]) => void } } }).db
      .prepare("UPDATE agent_schedules SET next_run_at = ? WHERE id = ?")
      .run("2020-01-01T00:00:00.000Z", sched.id);

    const okReq = new NextRequest("http://localhost:3000/api/automation/tick", {
      method: "POST",
      headers: { "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET },
    });
    const okRes = await tickPost(okReq);
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as { ok: boolean; executedCount: number };
    expect(json.ok).toBe(true);
    expect(json.executedCount).toBeGreaterThanOrEqual(1);
    db.deleteAgentSchedule(sched.id);
  });

  it("supports zero-key GeoVista Native Free Mode (seed_builtin_workflows + native webhook)", async () => {
    process.env.N8N_WEBHOOK_SECRET = "native-free-webhook-secret-32bytes";
    const db = getDb();
    const beforeNames = new Set(db.listAgentSchedules().map((s) => s.name));

    const seedReq = new NextRequest("http://localhost:3000/api/automation/control-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "seed_builtin_workflows", citySlug: "srinagar" }),
    });
    const seedRes = await controlCenterPost(seedReq);
    expect(seedRes.status).toBe(200);
    const seedJson = (await seedRes.json()) as { ok: boolean; createdCount: number; skippedCount: number };
    expect(seedJson.ok).toBe(true);
    expect(seedJson.createdCount + seedJson.skippedCount).toBe(BUILTIN_AUTONOMOUS_WORKFLOWS.length);

    // Clean up only the rows added during this test run
    for (const s of db.listAgentSchedules()) {
      if (!beforeNames.has(s.name) && BUILTIN_AUTONOMOUS_WORKFLOWS.some((w) => w.name === s.name)) {
        db.deleteAgentSchedule(s.id);
      }
    }

    const body = JSON.stringify({
      event: "geovista.native.test",
      goal: "Highlight Dal Lake for native webhook test",
      citySlug: "srinagar",
    });
    const unauthRes = await nativeWebhookPost(
      new NextRequest("http://localhost:3000/api/automation/webhook/geovista-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      })
    );
    expect(unauthRes.status).toBe(401);

    const authRes = await nativeWebhookPost(
      new NextRequest("http://localhost:3000/api/automation/webhook/geovista-agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET,
        },
        body,
      })
    );
    expect(authRes.status).toBe(200);
    const authJson = (await authRes.json()) as { ok: boolean; mode: string; task: { id: string } };
    expect(authJson.ok).toBe(true);
    expect(authJson.mode).toBe("geovista_native_free");
    expect(authJson.task.id).toBeTruthy();
  });
});
