import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier } from "@/lib/auth/request";
import { checkRateLimit } from "@/lib/auth/session";
import { procureLiveEmergencyContacts } from "@/lib/providers/emergency-live";

const schema = z.object({
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
  state: z.string().trim().max(120).optional(),
  city: z.string().trim().max(120).optional(),
  district: z.string().trim().max(120).optional(),
  name: z.string().trim().max(120).optional(),
});

export async function GET(request: NextRequest) {
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`safety-contacts:${ip}`, 40);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many safety directory requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.resetInSeconds) } }
    );
  }

  const params = request.nextUrl.searchParams;
  const parsed = schema.safeParse({
    countryCode: params.get("countryCode") || undefined,
    state: params.get("state") || undefined,
    city: params.get("city") || undefined,
    district: params.get("district") || undefined,
    name: params.get("name") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid emergency contact parameters." }, { status: 400 });
  }

  const result = await procureLiveEmergencyContacts(parsed.data);
  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
