import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, getCurrentUser } from "@/lib/auth/session";
import {
  discoverAccommodations,
  discoverActivitiesAndTransport,
  discoverIconicPlaces,
  discoverRestaurants,
  generateTravelItinerary,
} from "@/lib/travel/discovery";

const discoverSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("iconic"),
    destination: z.string().trim().max(120).optional(),
    citySlug: z.string().trim().max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    theme: z.string().trim().max(80).optional(),
    radiusKm: z.number().min(1).max(25).optional(),
  }),
  z.object({
    kind: z.literal("hotels"),
    destination: z.string().trim().max(120).optional(),
    citySlug: z.string().trim().max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    category: z.enum(["all", "hotel", "resort", "houseboat", "homestay", "guesthouse", "hostel"]).optional(),
    maxBudgetInr: z.number().min(300).max(200_000).nullable().optional(),
    adults: z.number().int().min(1).max(12).optional(),
    checkIn: z.string().trim().max(32).optional(),
    checkOut: z.string().trim().max(32).optional(),
    amenities: z.array(z.string().trim().max(40)).max(10).optional(),
    radiusKm: z.number().min(1).max(20).optional(),
  }),
  z.object({
    kind: z.literal("restaurants"),
    destination: z.string().trim().max(120).optional(),
    citySlug: z.string().trim().max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    cuisineOrSpecialty: z.string().trim().max(80).optional(),
    radiusKm: z.number().min(1).max(15).optional(),
  }),
  z.object({
    kind: z.literal("activities"),
    destination: z.string().trim().max(120).optional(),
    citySlug: z.string().trim().max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }),
  z.object({
    kind: z.literal("itinerary"),
    destination: z.string().trim().max(120).optional(),
    citySlug: z.string().trim().max(80).optional(),
    days: z.number().int().min(1).max(7).default(3),
    adults: z.number().int().min(1).max(12).default(2),
    children: z.number().int().min(0).max(10).default(0),
    budgetInr: z.number().min(1500).max(500_000).default(20_000),
    preferences: z.string().trim().max(160).optional(),
    save: z.boolean().optional().default(false),
  }),
]);

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`travel:${ip}`, 35);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
  }

  const { data, oversized } = await readBoundedJson(request, 24_576);
  if (oversized) return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  const parsed = discoverSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid discovery request.", details: parsed.error.flatten() }, { status: 400 });
  }

  const body = parsed.data;
  try {
    if (body.kind === "iconic") {
      const res = await discoverIconicPlaces(body);
      return NextResponse.json({ ok: true, kind: "iconic", ...res });
    }
    if (body.kind === "hotels") {
      const res = await discoverAccommodations(body);
      return NextResponse.json({ ok: true, kind: "hotels", ...res });
    }
    if (body.kind === "restaurants") {
      const res = await discoverRestaurants(body);
      return NextResponse.json({ ok: true, kind: "restaurants", ...res });
    }
    if (body.kind === "activities") {
      const res = await discoverActivitiesAndTransport(body);
      return NextResponse.json({ ok: true, kind: "activities", ...res });
    }
    const user = await getCurrentUser().catch(() => null);
    const itinerary = await generateTravelItinerary({
      ...body,
      userId: user?.id ?? null,
    });
    return NextResponse.json({ ok: true, kind: "itinerary", itinerary });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Travel discovery failed." },
      { status: 500 }
    );
  }
}
