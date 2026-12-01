import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier } from "@/lib/auth/request";
import { checkRateLimit } from "@/lib/auth/session";
import { procureFacilityPhone } from "@/lib/providers/emergency-live";

const schema = z.object({
  name: z.string().trim().min(1).max(160),
  city: z.string().trim().max(120).optional(),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  wikidata: z.string().trim().max(32).optional(),
  website: z.string().trim().max(300).optional(),
});

export async function GET(request: NextRequest) {
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`facility-phone:${ip}`, 40);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many lookup requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.resetInSeconds) } }
    );
  }

  const p = request.nextUrl.searchParams;
  const parsed = schema.safeParse({
    name: p.get("name"),
    city: p.get("city") || undefined,
    lat: p.get("lat"),
    lng: p.get("lng"),
    wikidata: p.get("wikidata") || undefined,
    website: p.get("website") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid facility lookup parameters." }, { status: 400 });
  }

  const result = await procureFacilityPhone(parsed.data);
  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
