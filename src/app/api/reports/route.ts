import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clientRateIdentifier, hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { checkRateLimit, getCurrentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/database";

const reportSchema = z.object({
  citySlug: z.string().min(1).max(80),
  locationName: z.string().min(2).max(120),
  category: z.enum(["road_condition", "weather_observation", "landmark_update", "accessibility"]),
  description: z.string().min(10).max(600),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  const ip = clientRateIdentifier(request.headers);
  const rl = checkRateLimit(`report:${ip}`, 10);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const user = await getCurrentUser();
  const { data: body, oversized } = await readBoundedJson(request, 16384);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid report submission", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const report = getDb().createUserReport({
    ...parsed.data,
    submittedBy: user?.email ?? "anonymous-session",
  });

  return NextResponse.json(
    {
      ok: true,
      report,
      note: "Submitted for moderator verification before appearing as a verified public notice.",
    },
    { status: 201 }
  );
}
