import { type NextRequest, NextResponse } from "next/server";
import { getServerEnv } from "@/lib/config/env";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ z: string; x: string; y: string }> }
) {
  const env = getServerEnv();
  if (!env.tomtomApiKey) {
    return new NextResponse(null, { status: 204 });
  }

  const { z, x, y } = await context.params;
  const zi = Number(z);
  const xi = Number(x);
  const yi = Number(y);
  if (
    !Number.isInteger(zi) ||
    !Number.isInteger(xi) ||
    !Number.isInteger(yi) ||
    zi < 6 ||
    zi > 20 ||
    xi < 0 ||
    yi < 0
  ) {
    return NextResponse.json({ error: "Invalid tile coordinates" }, { status: 400 });
  }

  const url = `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/${zi}/${xi}/${yi}.png?tileSize=256&key=${encodeURIComponent(
    env.tomtomApiKey
  )}`;

  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "image/png" },
    });
    if (!res.ok) {
      return new NextResponse(null, { status: 204 });
    }
    const buffer = await res.arrayBuffer();
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=90, s-maxage=90",
      },
    });
  } catch {
    return new NextResponse(null, { status: 204 });
  }
}
