import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit } from "@/lib/auth/session";
import { enrichFacilityContacts } from "@/lib/providers/emergency-enrichment";

const schema = z.object({
  facilityId: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(200),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  tags: z.record(z.string(), z.string()).optional(),
  jurisdiction: z
    .object({
      countryCode: z.string().trim().min(2).max(3).default("IN"),
      state: z.string().trim().max(120).optional(),
      district: z.string().trim().max(120).optional(),
      city: z.string().trim().max(120).optional(),
      local: z.string().trim().max(120).optional(),
    })
    .optional(),
  forceRefresh: z.boolean().optional(),
});

async function handleEnrich(request: NextRequest, input: unknown) {
  const ip = clientRateIdentifier(request.headers);
  const limit = checkRateLimit(`safety-enrich:${ip}`, 30);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many contact enrichment requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limit.resetInSeconds) } }
    );
  }

  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid facility enrichment parameters." }, { status: 400 });
  }

  const result = await enrichFacilityContacts(parsed.data);
  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  return handleEnrich(request, {
    facilityId: p.get("facilityId"),
    name: p.get("name"),
    lat: p.get("lat"),
    lng: p.get("lng"),
    forceRefresh: p.get("refresh") === "true",
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Untrusted request origin." }, { status: 403 });
  }
  const { data, oversized } = await readBoundedJson(request, 16_384);
  if (oversized) {
    return NextResponse.json({ error: "Enrichment request body too large." }, { status: 413 });
  }
  return handleEnrich(request, data);
}
