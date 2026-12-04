import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";
import { createConfirmedRescueReport, discoverAnimalRescueServices } from "@/lib/safety/animal-rescue";

const rescueSchema = z.object({
  idempotencyKey: z.string().trim().max(120).optional(),
  citySlug: z.string().trim().min(1).max(80).default("srinagar"),
  category: z.string().trim().min(2).max(60),
  animalType: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(800),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  locationLabel: z.string().trim().min(2).max(180),
  organizationId: z.string().trim().max(120).nullable().optional(),
  organizationName: z.string().trim().max(160).nullable().optional(),
  organizationPhone: z.string().trim().max(40).nullable().optional(),
  reporterContact: z.string().trim().max(60).nullable().optional(),
  consentGiven: z.boolean(),
  confirmedByUser: z.boolean().default(false),
});

export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get("mode");
  if (mode === "orgs") {
    const lat = Number(request.nextUrl.searchParams.get("lat") ?? "34.0837");
    const lng = Number(request.nextUrl.searchParams.get("lng") ?? "74.7973");
    const citySlug = request.nextUrl.searchParams.get("citySlug") ?? "srinagar";
    const category = request.nextUrl.searchParams.get("category") ?? undefined;
    const validLat = Number.isFinite(lat) && Math.abs(lat) <= 90 ? lat : 34.0837;
    const validLng = Number.isFinite(lng) && Math.abs(lng) <= 180 ? lng : 74.7973;
    const data = await discoverAnimalRescueServices({ lat: validLat, lng: validLng, citySlug, category });
    return NextResponse.json({ ok: true, ...data });
  }

  const user = await getCurrentUser().catch(() => null);
  const isAdmin = user?.role === "admin" || user?.role === "moderator";
  const reports = getDb().listRescueReports(user?.id ?? null, isAdmin, 25);
  return NextResponse.json({ ok: true, reports }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`rescue:${ip}`, 15);
  if (!limit.allowed) return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });

  const { data, oversized } = await readBoundedJson(request, 24_576);
  if (oversized) return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  const parsed = rescueSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid rescue report payload.", details: parsed.error.flatten() }, { status: 400 });
  }

  if (parsed.data.confirmedByUser && !parsed.data.consentGiven) {
    return NextResponse.json({ error: "Explicit reporter consent is required before submitting." }, { status: 400 });
  }

  const user = await getCurrentUser().catch(() => null);
  const outcome = createConfirmedRescueReport({
    ...parsed.data,
    userId: user?.id ?? null,
  });

  return NextResponse.json({ ok: true, ...outcome }, { status: outcome.deduplicated ? 200 : 201 });
}
