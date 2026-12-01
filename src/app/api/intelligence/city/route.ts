import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/auth/session";
import { getCityIntelligenceBundle } from "@/lib/providers/orchestrator";

const querySchema = z.object({
  citySlug: z.string().min(1).max(80).default("srinagar"),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  placeName: z.string().max(160).optional(),
  includeAreaPois: z.enum(["true", "false"]).optional(),
  simulateTraffic: z.enum(["true", "false"]).optional(),
  refresh: z.enum(["true", "false"]).optional(),
});

export async function GET(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for") || "local";
  const rl = checkRateLimit(`intel:${ip}`, 90);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded", resetInSeconds: rl.resetInSeconds },
      { status: 429 }
    );
  }

  const parsed = querySchema.safeParse({
    citySlug: request.nextUrl.searchParams.get("citySlug") ?? "srinagar",
    lat: request.nextUrl.searchParams.get("lat") ?? undefined,
    lng: request.nextUrl.searchParams.get("lng") ?? undefined,
    placeName: request.nextUrl.searchParams.get("placeName") ?? undefined,
    includeAreaPois: request.nextUrl.searchParams.get("includeAreaPois") ?? undefined,
    simulateTraffic: request.nextUrl.searchParams.get("simulateTraffic") ?? undefined,
    refresh: request.nextUrl.searchParams.get("refresh") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const bundle = await getCityIntelligenceBundle({
    citySlug: parsed.data.citySlug,
    lat: parsed.data.lat,
    lng: parsed.data.lng,
    placeName: parsed.data.placeName,
    includeAreaPois: parsed.data.includeAreaPois === "true",
    simulateTraffic: parsed.data.simulateTraffic === "true",
    forceRefresh: parsed.data.refresh === "true",
  });

  return NextResponse.json(bundle);
}
