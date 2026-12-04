import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { consumeFreeQuota } from "@/lib/ai/zero-cost";
import { getAppBaseUrl, getServerEnv, redactDiagnosticError } from "@/lib/config/env";

export interface N8nDispatchResult {
  configured: boolean;
  delivered: boolean;
  statusCode: number | null;
  message: string;
}

export interface N8nStatusSummary {
  configured: boolean;
  webhookHost: string | null;
  hmacSigned: boolean;
  apiKeyConfigured: boolean;
}

export function getN8nStatus(): N8nStatusSummary {
  const env = getServerEnv();
  const url = env.n8nWebhookUrl;
  const hmacSigned = Boolean(env.n8nWebhookSecret);
  const apiKeyConfigured = Boolean(env.n8nApiKey);
  if (!url) {
    return { configured: false, webhookHost: null, hmacSigned, apiKeyConfigured };
  }
  try {
    const parsed = new URL(url);
    return { configured: true, webhookHost: parsed.host, hmacSigned, apiKeyConfigured };
  } catch {
    return { configured: false, webhookHost: null, hmacSigned, apiKeyConfigured };
  }
}

export function signN8nPayload(rawBody: string, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return `sha256=${digest}`;
}

function timingSafeEqualUtf8(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

/**
 * Verifies inbound n8n webhook authentication using either:
 * 1. `x-geovista-secret: <N8N_WEBHOOK_SECRET>` or `x-webhook-secret: <N8N_WEBHOOK_SECRET>`
 * 2. `x-geovista-signature: sha256=<hmac_sha256_hex_of_raw_body>`
 */
export function verifyN8nCallbackAuth(
  headers: Headers,
  rawBody: string,
  secret: string
): boolean {
  const directSecret =
    headers.get("x-geovista-secret")?.trim() ??
    headers.get("x-webhook-secret")?.trim() ??
    "";
  if (directSecret && timingSafeEqualUtf8(directSecret, secret)) {
    return true;
  }
  const providedSig = headers.get("x-geovista-signature")?.trim() ?? "";
  if (providedSig) {
    const expectedSig = signN8nPayload(rawBody, secret);
    if (timingSafeEqualUtf8(providedSig, expectedSig)) {
      return true;
    }
  }
  return false;
}

export function verifyN8nReplayProtection(headers: Headers, maxSkewMs = 300_000): boolean {
  const tsHeader = headers.get("x-geovista-timestamp")?.trim();
  if (!tsHeader) return true;
  const parsed = Number(tsHeader);
  if (!Number.isFinite(parsed)) return false;
  return Math.abs(Date.now() - parsed) <= maxSkewMs;
}

export async function dispatchToN8nCommunity(payload: {
  event: string;
  taskId: string;
  citySlug: string;
  summary: string;
  data?: Record<string, unknown>;
}): Promise<N8nDispatchResult> {
  const env = getServerEnv();
  if (!env.n8nWebhookUrl) {
    return {
      configured: false,
      delivered: false,
      statusCode: null,
      message:
        "N8N_WEBHOOK_URL is not configured. Configure a self-hosted n8n Community webhook to enable external workflow triggers.",
    };
  }

  let target: URL;
  try {
    target = new URL(env.n8nWebhookUrl);
    if (target.protocol !== "https:" && target.protocol !== "http:") {
      return {
        configured: false,
        delivered: false,
        statusCode: null,
        message: "Invalid N8N_WEBHOOK_URL protocol.",
      };
    }
  } catch {
    return {
      configured: false,
      delivered: false,
      statusCode: null,
      message: "Invalid N8N_WEBHOOK_URL format.",
    };
  }

  const quota = consumeFreeQuota("n8n-community");
  if (!quota.allowed) {
    return {
      configured: true,
      delivered: false,
      statusCode: 429,
      message: quota.reason ?? "n8n dispatch budget reached.",
    };
  }

  const body = JSON.stringify({
    ...payload,
    source: "geovista-ai",
    freeOnlyMode: env.freeOnlyMode,
    dispatchedAt: new Date().toISOString(),
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "GeoVista-AI-LangGraph/1.0",
    "X-GeoVista-Timestamp": String(Date.now()),
  };
  if (env.n8nApiKey) {
    headers["X-N8N-API-KEY"] = env.n8nApiKey;
  }
  if (env.n8nWebhookSecret) {
    headers["X-Webhook-Secret"] = env.n8nWebhookSecret;
    headers["X-GeoVista-Signature"] = signN8nPayload(body, env.n8nWebhookSecret);
  }

  try {
    const res = await fetch(target.toString(), {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(6000),
    });
    return {
      configured: true,
      delivered: res.ok,
      statusCode: res.status,
      message: res.ok
        ? `Delivered to self-hosted n8n (${res.status}).`
        : `n8n webhook returned HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      configured: true,
      delivered: false,
      statusCode: null,
      message: redactDiagnosticError(err),
    };
  }
}

export async function testN8nConnection(citySlug = "srinagar"): Promise<N8nDispatchResult> {
  return dispatchToN8nCommunity({
    event: "geovista.webhook.ping",
    taskId: `ping-${Date.now().toString(36)}`,
    citySlug,
    summary: `Connectivity probe from GeoVista AI Control Center (${citySlug}).`,
    data: { probe: true },
  });
}

export interface N8nControlPlaneSummary {
  apiConfigured: boolean;
  reachable: boolean;
  workflowsCount: number;
  activeWorkflowsCount: number;
  recentExecutionsCount: number;
  workflows: Array<{ id: string; name: string; active: boolean }>;
  error: string | null;
}

export function getN8nApiOrigin(): string | null {
  const webhookUrl = getServerEnv().n8nWebhookUrl;
  if (!webhookUrl) return null;
  try {
    const parsed = new URL(webhookUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

export async function fetchN8nControlPlane(): Promise<N8nControlPlaneSummary> {
  const env = getServerEnv();
  const origin = getN8nApiOrigin();
  if (!origin || !env.n8nApiKey) {
    return {
      apiConfigured: Boolean(origin && env.n8nApiKey),
      reachable: false,
      workflowsCount: 0,
      activeWorkflowsCount: 0,
      recentExecutionsCount: 0,
      workflows: [],
      error: null,
    };
  }

  try {
    const headers = { "X-N8N-API-KEY": env.n8nApiKey, Accept: "application/json" };
    const [wfRes, exRes] = await Promise.all([
      fetch(`${origin}/api/v1/workflows?limit=25`, { headers, signal: AbortSignal.timeout(4500) }),
      fetch(`${origin}/api/v1/executions?limit=15`, { headers, signal: AbortSignal.timeout(4500) }),
    ]);
    if (!wfRes.ok) {
      return {
        apiConfigured: true,
        reachable: false,
        workflowsCount: 0,
        activeWorkflowsCount: 0,
        recentExecutionsCount: 0,
        workflows: [],
        error: `n8n management API returned HTTP ${wfRes.status}.`,
      };
    }
    const wfJson = (await wfRes.json()) as {
      data?: Array<{ id: string; name: string; active?: boolean }>;
    };
    const exJson = exRes.ok
      ? ((await exRes.json()) as { data?: Array<{ id: string }> })
      : { data: [] };
    const workflows = (wfJson.data ?? []).map((w) => ({
      id: String(w.id),
      name: String(w.name),
      active: Boolean(w.active),
    }));
    return {
      apiConfigured: true,
      reachable: true,
      workflowsCount: workflows.length,
      activeWorkflowsCount: workflows.filter((w) => w.active).length,
      recentExecutionsCount: exJson.data?.length ?? 0,
      workflows: workflows.slice(0, 12),
      error: null,
    };
  } catch (err) {
    return {
      apiConfigured: true,
      reachable: false,
      workflowsCount: 0,
      activeWorkflowsCount: 0,
      recentExecutionsCount: 0,
      workflows: [],
      error: redactDiagnosticError(err),
    };
  }
}

export async function provisionGeoVistaWorkflowsToN8n(): Promise<{
  ok: boolean;
  created: string[];
  skipped: string[];
  activated: string[];
  message: string;
}> {
  const env = getServerEnv();
  const origin = getN8nApiOrigin();
  if (!origin || !env.n8nApiKey) {
    return {
      ok: false,
      created: [],
      skipped: [],
      activated: [],
      message: "Set both N8N_WEBHOOK_URL and N8N_API_KEY to provision workflows via the n8n REST API.",
    };
  }

  const wfDir = path.join(process.cwd(), "infra", "n8n", "workflows");
  if (!fs.existsSync(wfDir)) {
    return {
      ok: false,
      created: [],
      skipped: [],
      activated: [],
      message: "No infra/n8n/workflows directory found.",
    };
  }

  const plane = await fetchN8nControlPlane();
  if (!plane.reachable) {
    return {
      ok: false,
      created: [],
      skipped: [],
      activated: [],
      message: plane.error ?? "Remote n8n REST API is unreachable.",
    };
  }

  const existingNames = new Set(plane.workflows.map((w) => w.name));
  const created: string[] = [];
  const skipped: string[] = [];
  const activated: string[] = [];
  const headers = {
    "X-N8N-API-KEY": env.n8nApiKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  let headerCred: { id: string; name: string } | null = null;
  if (env.n8nWebhookSecret) {
    try {
      const credRes = await fetch(`${origin}/api/v1/credentials`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: "GeoVista Webhook Secret",
          type: "httpHeaderAuth",
          data: {
            name: "X-Webhook-Secret",
            value: env.n8nWebhookSecret,
          },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (credRes.ok) {
        const credJson = (await credRes.json()) as { id?: string; name?: string };
        if (credJson.id) {
          headerCred = { id: String(credJson.id), name: credJson.name ?? "GeoVista Webhook Secret" };
        }
      }
    } catch {
      // Optional automatic credential provisioning
    }
  }

  const targetBaseUrl = getAppBaseUrl() ?? "https://geovista-ai.vercel.app";

  for (const file of fs.readdirSync(wfDir).filter((f) => f.endsWith(".json")).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(wfDir, file), "utf8")) as {
      name?: string;
      nodes?: Array<Record<string, unknown>>;
      connections?: Record<string, unknown>;
      settings?: Record<string, unknown>;
    };
    const name = raw.name?.trim();
    if (!name) continue;
    if (existingNames.has(name)) {
      skipped.push(name);
      continue;
    }

    const preparedNodes = (raw.nodes ?? []).map((node) => {
      const next = structuredClone(node);
      const params = (next.parameters ?? {}) as Record<string, unknown>;
      if (typeof params.url === "string") {
        params.url = params.url.replace(
          /=\{\{\s*\$env\.GEOVISTA_BASE_URL\s*\|\|\s*['"][^'"]+['"]\s*\}\}/g,
          targetBaseUrl
        );
      }
      if (headerCred) {
        if (next.type === "n8n-nodes-base.webhook" && params.authentication === "headerAuth") {
          next.credentials = {
            ...((next.credentials as Record<string, unknown> | undefined) ?? {}),
            httpHeaderAuth: headerCred,
          };
        } else if (
          next.type === "n8n-nodes-base.httpRequest" &&
          typeof params.url === "string" &&
          params.url.includes("/api/automation/n8n-callback")
        ) {
          params.authentication = "genericCredentialType";
          params.genericAuthType = "httpHeaderAuth";
          delete params.sendHeaders;
          delete params.headerParameters;
          next.credentials = {
            ...((next.credentials as Record<string, unknown> | undefined) ?? {}),
            httpHeaderAuth: headerCred,
          };
        }
      }
      next.parameters = params;
      return next;
    });

    const createRes = await fetch(`${origin}/api/v1/workflows`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name,
        nodes: preparedNodes,
        connections: raw.connections ?? {},
        settings: raw.settings ?? { executionOrder: "v1" },
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!createRes.ok) continue;

    const createdJson = (await createRes.json()) as { id?: string };
    created.push(name);
    if (createdJson.id && name === "GeoVista AI Automation") {
      const actRes = await fetch(`${origin}/api/v1/workflows/${encodeURIComponent(createdJson.id)}/activate`, {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(4500),
      });
      if (actRes.ok) activated.push(name);
    }
  }

  return {
    ok: true,
    created,
    skipped,
    activated,
    message: `n8n sync finished: ${created.length} created, ${skipped.length} already present, ${activated.length} activated.`,
  };
}
