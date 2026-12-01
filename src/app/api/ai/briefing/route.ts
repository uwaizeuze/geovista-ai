import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCityIntelligenceBundle } from "@/lib/providers/orchestrator";

const citySlugSchema = z.string().trim().min(1).max(80);

export async function GET(request: NextRequest) {
  const city = citySlugSchema.safeParse(request.nextUrl.searchParams.get("citySlug") ?? "srinagar");
  if (!city.success) return NextResponse.json({ error: "Invalid city" }, { status: 400 });
  const citySlug = city.data;
  const simulate = request.nextUrl.searchParams.get("simulateTraffic") === "true";

  const bundle = await getCityIntelligenceBundle({
    citySlug,
    simulateTraffic: simulate,
  });

  const w = bundle.weather;
  const tempLine = Number.isFinite(w.current.temperatureC)
    ? `${w.current.temperatureC}°C (${w.current.conditionLabel}), wind ${w.current.windSpeedKmh} km/h`
    : w.current.conditionLabel;

  const topDestinations = bundle.destinations.slice(0, 3).map((d) => d.name);

  return NextResponse.json({
    headline: `${bundle.city.name} overview`,
    city: bundle.city.name,
    summaryBullets: [
      {
        label: "Weather",
        value: tempLine,
        source: w.provider,
        freshness: w.freshness,
      },
      {
        label: "Traffic",
        value:
          bundle.traffic.coverageStatus === "unavailable"
            ? `${bundle.traffic.corridors.length} mapped corridors with unavailable live speeds`
            : bundle.traffic.explanation,
        source: bundle.traffic.provider,
        freshness: bundle.traffic.freshness,
      },
      {
        label: "Nearby Discovery",
        value: topDestinations.join(", ") || "Global GeoExplorer",
        source: "GeoVista Popularity & Spatial Engine",
        freshness: "cached",
      },
      {
        label: "Verified Events & Advisories",
        value: `${bundle.events.length} active events · ${bundle.advisories.length} public notices`,
        source: "Verified Local Registry",
        freshness: "cached",
      },
    ],
    generatedAt: bundle.generatedAt,
  });
}
