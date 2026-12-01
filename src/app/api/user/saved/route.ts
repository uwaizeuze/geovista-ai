import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";

const saveSchema = z.object({
  destinationId: z.string().min(1).max(120),
  notes: z.string().max(400).optional(),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ user: null, saved: [] });
  }
  const saved = getDb().getSavedLocationsForUser(user.id);
  return NextResponse.json({ user, saved });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required to save locations" }, { status: 401 });
  }
  const { data: body, oversized } = await readBoundedJson(request, 8192);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = saveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid destinationId" }, { status: 400 });
  }
  const db = getDb();
  const dest = db.getDestinationBySlugOrId(parsed.data.destinationId);
  if (!dest) {
    return NextResponse.json({ error: "Destination not found" }, { status: 404 });
  }
  db.saveLocationForUser(user.id, dest.id, parsed.data.notes ?? "");
  return NextResponse.json({ ok: true, saved: db.getSavedLocationsForUser(user.id) });
}

export async function DELETE(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const destinationId = request.nextUrl.searchParams.get("destinationId");
  if (!destinationId) {
    return NextResponse.json({ error: "Missing destinationId" }, { status: 400 });
  }
  const db = getDb();
  db.removeSavedLocation(user.id, destinationId);
  return NextResponse.json({ ok: true, saved: db.getSavedLocationsForUser(user.id) });
}
