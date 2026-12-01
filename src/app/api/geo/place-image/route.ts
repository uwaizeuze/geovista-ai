import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPlaceImage } from "@/lib/providers/place-images";

const schema = z.object({
  name: z.string().min(1).max(160),
  slug: z.string().max(120).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});

export async function GET(request: NextRequest) {
  const parsed = schema.safeParse({
    name: request.nextUrl.searchParams.get("name"),
    slug: request.nextUrl.searchParams.get("slug") ?? undefined,
    lat: request.nextUrl.searchParams.get("lat") ?? undefined,
    lng: request.nextUrl.searchParams.get("lng") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid place query" }, { status: 400 });
  }

  const image = await getPlaceImage(parsed.data);
  return NextResponse.json({ image });
}
