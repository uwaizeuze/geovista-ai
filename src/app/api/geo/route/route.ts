import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit } from "@/lib/auth/session";
import { computeRoute } from "@/lib/providers/routing";

const latitude = z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().min(-90).max(90));
const longitude = z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().min(-180).max(180));
const stopName = z.string().trim().min(1).max(120);
const routeSchema = z.object({
  originLat: latitude,
  originLng: longitude,
  originName: stopName.default("Origin"),
  destLat: latitude,
  destLng: longitude,
  destName: stopName.default("Destination"),
  mode: z.enum(["driving", "walking", "cycling", "transit"]).default("driving"),
  waypoints: z.array(z.object({ lat: latitude, lng: longitude, name: stopName })).max(3).default([]),
  forceRefresh: z.boolean().optional(),
}).refine(({ mode, waypoints }) => mode !== "transit" || waypoints.length === 0, {
  message: "Transit routing supports one destination per trip.",
});

async function handleRoute(request: NextRequest, input: unknown) {
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`route:${ip}`, 30);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Route request rate limit exceeded." }, {
      status: 429, headers: { "Retry-After": String(limit.resetInSeconds) },
    });
  }
  const parsed = routeSchema.safeParse(input);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.path.length ? "Invalid route parameters." : parsed.error.issues[0]?.message }, { status: 400 });
  }
  return NextResponse.json(await computeRoute(parsed.data), {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  return handleRoute(request, {
    originLat: query.get("originLat"),
    originLng: query.get("originLng"),
    originName: query.get("originName") ?? undefined,
    destLat: query.get("destLat"),
    destLng: query.get("destLng"),
    destName: query.get("destName") ?? undefined,
    mode: query.get("mode") ?? undefined,
    forceRefresh: query.get("refresh") === "true",
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const { data, oversized } = await readBoundedJson(request, 32_768);
  if (oversized) {
    return NextResponse.json({ error: "Route request body too large." }, { status: 413 });
  }
  return handleRoute(request, data);
}
