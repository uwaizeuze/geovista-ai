import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";
import { prepareHotelBookingSummary } from "@/lib/travel/discovery";

const bookingActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare"),
    idempotencyKey: z.string().trim().min(4).max(120).optional(),
    citySlug: z.string().trim().min(1).max(80).default("srinagar"),
    propertyName: z.string().trim().min(2).max(160),
    roomCategory: z.string().trim().max(120).optional(),
    checkIn: z.string().trim().min(4).max(32),
    checkOut: z.string().trim().min(4).max(32),
    adults: z.number().int().min(1).max(12).default(2),
    children: z.number().int().min(0).max(10).default(0),
    rooms: z.number().int().min(1).max(6).default(1),
    estimatedNightlyInr: z.number().min(0).max(200_000).nullable().optional(),
    bookingUrl: z.string().url().max(500).nullable().optional(),
    provider: z.string().trim().max(120).optional(),
  }),
  z.object({
    action: z.literal("approve_referral"),
    id: z.string().trim().min(3).max(80),
  }),
  z.object({
    action: z.literal("cancel"),
    id: z.string().trim().min(3).max(80),
  }),
]);

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  const isAdmin = user?.role === "admin" || user?.role === "moderator";
  const bookings = getDb().listBookingRequests(user?.id ?? null, isAdmin, 30);
  return NextResponse.json({ ok: true, bookings }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`bookings:${ip}`, 20);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Booking rate limit exceeded." }, { status: 429 });
  }

  const { data, oversized } = await readBoundedJson(request, 24_576);
  if (oversized) return NextResponse.json({ error: "Payload too large." }, { status: 413 });
  const parsed = bookingActionSchema.safeParse(data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid booking action payload.", details: parsed.error.flatten() }, { status: 400 });
  }

  const user = await getCurrentUser().catch(() => null);
  const db = getDb();
  const body = parsed.data;

  if (body.action === "prepare") {
    const prepared = prepareHotelBookingSummary({
      ...body,
      userId: user?.id ?? null,
    });
    return NextResponse.json({
      ok: true,
      ...prepared,
      note: "GeoVista never charges payment cards automatically and never confirms bookings without direct partner API confirmation.",
    });
  }

  const existing = db.getBookingRequestById(body.id);
  if (!existing) {
    return NextResponse.json({ error: "Booking request not found." }, { status: 404 });
  }
  const isPrivileged = user?.role === "admin" || user?.role === "moderator";
  if (existing.userId && (!user || (existing.userId !== user.id && !isPrivileged))) {
    return NextResponse.json({ error: "Forbidden for this booking record." }, { status: 403 });
  }

  if (body.action === "approve_referral") {
    const updated = db.updateBookingRequestStatus(existing.id, {
      status: "referred",
      approvedBy: user?.email ?? "interactive-user",
      confirmationRef: null, // Honest Mode B referral: never fabricate a provider confirmation code
    });
    return NextResponse.json({
      ok: true,
      booking: updated,
      note: "User confirmed review of booking summary. Proceeding to verified partner/official booking website (Mode B referral — reservation not finalized until confirmed on provider site).",
    });
  }

  const cancelled = db.updateBookingRequestStatus(existing.id, { status: "cancelled" });
  return NextResponse.json({ ok: true, booking: cancelled });
}
