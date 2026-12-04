import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runLangGraphAutonomousTask } from "@/lib/ai/langgraph-agent";
import { verifyN8nCallbackAuth, verifyN8nReplayProtection } from "@/lib/automation/n8n";
import { getServerEnv } from "@/lib/config/env";

const webhookSchema = z.object({
  event: z.string().trim().max(120).optional().default("geovista.webhook.trigger"),
  goal: z.string().trim().min(3).max(600),
  citySlug: z.string().trim().min(1).max(80).default("srinagar"),
  requireApproval: z.boolean().optional().default(false),
  idempotencyKey: z.string().trim().min(1).max(120).optional(),
});

/**
 * Built-in permanently free (₹0/mo) replacement for external n8n webhook nodes.
 * Accepts signed requests authenticated by N8N_WEBHOOK_SECRET (`x-webhook-secret`,
 * `x-geovista-secret`, or HMAC `x-geovista-signature`).
 */
export async function POST(request: NextRequest) {
  const env = getServerEnv();
  if (!env.n8nWebhookSecret) {
    return NextResponse.json(
      { error: "N8N_WEBHOOK_SECRET is not configured." },
      { status: 503 }
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 16_384) {
    return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  }

  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: "Unable to read webhook payload." }, { status: 400 });
  }
  if (Buffer.byteLength(rawBody, "utf8") > 16_384) {
    return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  }

  if (!verifyN8nCallbackAuth(request.headers, rawBody, env.n8nWebhookSecret)) {
    return NextResponse.json(
      { error: "Unauthorized webhook request." },
      { status: 401 }
    );
  }
  if (!verifyN8nReplayProtection(request.headers)) {
    return NextResponse.json(
      { error: "Expired or invalid replay timestamp." },
      { status: 401 }
    );
  }

  let data: unknown;
  try {
    data = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  const parsed = webhookSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid webhook payload.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const headerIdem = request.headers.get("x-idempotency-key")?.trim();
  const outcome = await runLangGraphAutonomousTask({
    goal: parsed.data.goal,
    citySlug: parsed.data.citySlug,
    requireApproval: parsed.data.requireApproval,
    dispatchN8n: false,
    idempotencyKey: parsed.data.idempotencyKey ?? (headerIdem || undefined),
  });

  return NextResponse.json({
    ok: true,
    mode: "geovista_native_free",
    deduplicated: Boolean(outcome.deduplicated),
    event: parsed.data.event,
    task: outcome.task,
    approvalId: outcome.approvalId,
    engine: outcome.payload?.engine ?? outcome.task?.engine ?? "langgraph",
  });
}
