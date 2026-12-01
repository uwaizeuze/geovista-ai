import { Suspense } from "react";
import { getDb } from "@/lib/db/database";
import { buildHierarchyPath, getProviderHealthList } from "@/lib/providers/orchestrator";
import type { CityIntelligenceBundle } from "@/lib/providers/orchestrator";
import { GeoVistaPlatform } from "@/components/GeoVistaPlatform";

function buildInitialSrinagarSnapshot(): {
  cities: ReturnType<ReturnType<typeof getDb>["getCities"]>;
  bundle: CityIntelligenceBundle;
} {
  const db = getDb();
  const cities = db.getCities();
  const srinagar = db.getHierarchyNodeBySlug("srinagar") ?? cities[0];
  const destinations = db.getDestinationsByCity(srinagar.slug);
  const roads = db.getRoadsByCity(srinagar.slug);
  const epochIso = "2026-11-29T14:30:00.000Z";
  const snapshotDate = new Date(epochIso);
  const events = db.getActiveEvents(srinagar.slug, snapshotDate);
  const advisories = db.getActiveAdvisories(srinagar.slug, snapshotDate);

  const bundle: CityIntelligenceBundle = {
    city: srinagar,
    hierarchyPath: buildHierarchyPath(srinagar.slug),
    weather: {
      citySlug: srinagar.slug,
      coordinates: { lat: srinagar.center[1], lng: srinagar.center[0] },
      elevationMeters: srinagar.elevationMeters,
      timezone: srinagar.timezone,
      provider: "Open-Meteo Meteorological API (Syncing live...)",
      freshness: "cached",
      observedAt: epochIso,
      fetchedAt: epochIso,
      cacheTtlSeconds: 300,
      current: {
        temperatureC: null,
        feelsLikeC: null,
        humidityPercent: null,
        windSpeedKmh: 0,
        windDirectionDeg: 0,
        cloudCoverPercent: 0,
        visibilityMeters: null,
        precipitationMm: 0,
        rainMm: 0,
        snowfallCm: 0,
        snowDepthMeters: null,
        weatherCode: 0,
        conditionLabel: "Connecting to live Open-Meteo...",
        isDay: true,
      },
      sunrise: null,
      sunset: null,
      hourly: [],
      daily: [],
      alerts: [],
      atmosphereCue: {
        effect: "none",
        intensity: 0,
        note: "Awaiting live weather sync.",
      },
    },
    traffic: {
      citySlug: srinagar.slug,
      provider: "OpenStreetMap Road Network (No live traffic key configured)",
      coverageStatus: "unavailable",
      freshness: "unavailable",
      isSimulated: false,
      fetchedAt: epochIso,
      explanation:
        "Road corridors reflect real OpenStreetMap alignments. Live congestion speed requires TOMTOM_API_KEY or HERE_API_KEY.",
      corridors: roads,
      incidents: [],
    },
    destinations,
    events,
    advisories,
    providerHealth: getProviderHealthList(),
    generatedAt: epochIso,
  };

  return { cities, bundle };
}

export default function HomePage() {
  const { cities, bundle } = buildInitialSrinagarSnapshot();

  return (
    <Suspense
      fallback={
        <div className="flex h-dvh w-screen flex-col items-center justify-center gap-3 bg-[#080C14] text-slate-200">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/10 border-t-[#22D3EE]" />
          <div className="font-mono text-[11px] tracking-widest text-cyan-300 uppercase">
            Initializing GeoVista 3D Digital Twin
          </div>
        </div>
      }
    >
      <GeoVistaPlatform initialCities={cities} initialBundle={bundle} />
    </Suspense>
  );
}
