import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runAutonomousAgent } from "@/lib/ai/agent";
import { CHAT_STREAM_TYPE, type ChatStreamEvent } from "@/lib/ai/chat-stream";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit } from "@/lib/auth/session";

const point = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const chatSchema = z.object({
  message: z.string().trim().min(1).max(1200),
  citySlug: z.string().min(1).max(80).default("srinagar"),
  simulateTraffic: z.boolean().optional().default(false),
  context: z
    .object({
      selectedDestinationSlug: z.string().max(120).optional(),
      selectedDestinationName: z.string().max(160).optional(),
      viewportName: z.string().max(160).optional(),
      viewportCenter: z.tuple([point.shape.lng, point.shape.lat]).optional(),
      viewportZoom: z.number().min(0).max(24).optional(),
      userPosition: point.optional(),
      tripDestination: point.extend({ name: z.string().max(160) }).optional(),
      activeRoute: z.object({
        destinationName: z.string().max(160),
        distanceKm: z.number().nonnegative(),
        durationMinutes: z.number().nonnegative(),
        trafficAdjustedMinutes: z.number().nonnegative().nullable(),
        incidents: z.array(z.string().max(100)).max(10),
      }).optional(),
      enabledLayers: z.array(z.string().max(40)).max(40).optional(),
      responseLanguage: z.enum(["en-IN", "hi-IN", "ur-IN", "ks-IN"]).optional(),
    })
    .optional(),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(12)
    .optional(),
});

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const rl = checkRateLimit(`ai:${ip}`, 30);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "AI agent rate limit reached", resetInSeconds: rl.resetInSeconds },
      { status: 429, headers: { "Retry-After": String(rl.resetInSeconds) } }
    );
  }

  const { data: body, oversized } = await readBoundedJson(request, 262144);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = chatSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid chat request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  if (!request.headers.get("accept")?.includes(CHAT_STREAM_TYPE)) {
    const response = await runAutonomousAgent({ ...parsed.data, signal: request.signal });
    return NextResponse.json(response);
  }

  const cancellation = new AbortController();
  const signal = AbortSignal.any([request.signal, cancellation.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: ChatStreamEvent) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };

      emit({ type: "status", status: "starting" });
      void runAutonomousAgent({ ...parsed.data, signal, onProgress: emit })
        .then((payload) => emit({ type: "result", payload }))
        .catch(() => emit({ type: "error", message: "The assistant could not finish this request. Try again." }))
        .finally(() => {
          if (!cancellation.signal.aborted) controller.close();
        });
    },
    cancel() {
      cancellation.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": `${CHAT_STREAM_TYPE}; charset=utf-8`,
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
