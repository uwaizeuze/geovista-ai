import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";

const saveSchema = z.object({
  id: z.string().trim().max(80).optional(),
  citySlug: z.string().trim().min(1).max(80).default("srinagar"),
  title: z.string().trim().min(2).max(180),
  daysCount: z.number().int().min(1).max(7),
  plan: z.record(z.string(), z.unknown()),
});

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  const itineraries = getDb().listTravelItineraries(user?.id ?? null, 20);
  return NextResponse.json({ ok: true, itineraries }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`itineraries:${ip}`, 20);
  if (!limit.allowed) return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });

  const { data, oversized } = await readBoundedJson(request, 65_536);
  if (oversized) return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  const parsed = saveSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid itinerary payload.", details: parsed.error.flatten() }, { status: 400 });
  }

  const user = await getCurrentUser().catch(() => null);
  const db = getDb();
  if (parsed.data.id) {
    const existing = db.getTravelItineraryById(parsed.data.id);
    if (existing?.userId && existing.userId !== user?.id && user?.role !== "admin") {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
  }
  const itinerary = db.saveTravelItinerary({
    ...parsed.data,
    userId: user?.id ?? null,
  });
  return NextResponse.json({ ok: true, itinerary }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const id = request.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing itinerary id." }, { status: 400 });
  const user = await getCurrentUser().catch(() => null);
  const db = getDb();
  const existing = db.getTravelItineraryById(id);
  if (!existing) return NextResponse.json({ error: "Itinerary not found." }, { status: 404 });
  if (existing.userId && (!user || (existing.userId !== user.id && user.role !== "admin"))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  db.deleteTravelItinerary(id);
  return NextResponse.json({ ok: true });
}
