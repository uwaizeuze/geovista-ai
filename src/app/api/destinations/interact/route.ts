import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";

const schema = z.object({
  destinationId: z.string().min(1).max(120),
});

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  const limit = checkRateLimit(`interaction:${clientRateIdentifier(request.headers)}`, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, {
      status: 429,
      headers: { "Retry-After": String(limit.resetInSeconds) },
    });
  }
  const { data: body, oversized } = await readBoundedJson(request, 4096);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }
  const db = getDb();
  const dest = db.getDestinationBySlugOrId(parsed.data.destinationId);
  if (!dest) {
    return NextResponse.json({ error: "Destination not found" }, { status: 404 });
  }
  db.recordInteraction(dest.id);
  return NextResponse.json({ ok: true, destinationId: dest.id });
}
