import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";
import { pgFindNearbyDestinations } from "@/lib/db/postgres";
import { matchesNearbyCategory, nearbyCategories, type NearbyDiscoveryResult } from "@/lib/nearby-discovery";
import { fetchNearbyPoiBundle } from "@/lib/providers/geocoding";
import { haversineDistanceKm } from "@/lib/utils";

const coordinate = (minimum: number, maximum: number) =>
  z.string().trim().min(1).pipe(z.coerce.number<string>().min(minimum).max(maximum));

const schema = z.object({
  lat: coordinate(-90, 90),
  lng: coordinate(-180, 180),
  radiusKm: z.coerce.number().min(0.5).max(80).default(8),
  category: z.enum(nearbyCategories).default("all"),
});

export async function GET(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 80) || "local";
  if (!checkRateLimit(`nearby:${ip}`, 40).allowed) {
    return NextResponse.json({ error: "Too many nearby searches. Try again shortly." }, { status: 429 });
  }
  const params = request.nextUrl.searchParams;
  const parsed = schema.safeParse({
    lat: params.get("lat"),
    lng: params.get("lng"),
    radiusKm: params.get("radiusKm") ?? undefined,
    category: params.get("category") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid nearby search parameters." }, { status: 400 });
  }

  const { lat, lng, radiusKm, category } = parsed.data;
  const [pgNearby, result] = await Promise.all([
    pgFindNearbyDestinations(lat, lng, radiusKm, 36),
    fetchNearbyPoiBundle({ lat, lng, radiusMeters: Math.round(radiusKm * 1000), category }),
  ]);
  const localNearby = (pgNearby ?? getDb().findNearbyDestinations(lat, lng, radiusKm, 36))
    .filter((place) => matchesNearbyCategory(place, category));
  const response: NearbyDiscoveryResult = {
    center: { lat, lng },
    radiusKm,
    spatialEngine: pgNearby ? "PostgreSQL + PostGIS" : "SQLite",
    localNearby,
    osmNearby: result.records.map((place) => ({
      ...place,
      distanceKm: Math.round(haversineDistanceKm(lat, lng, place.lat, place.lng) * 100) / 100,
    })),
    coverage: result.coverage,
  };
  return NextResponse.json(response);
}
