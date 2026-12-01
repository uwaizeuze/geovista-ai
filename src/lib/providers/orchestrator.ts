import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/database";
import { pgRecordTrafficObservations, pgRecordWeatherObservation } from "@/lib/db/postgres";
import { fetchOverpassNearbyPOIs, reverseGeocodeArea } from "@/lib/providers/geocoding";
import { getTrafficIntelligence } from "@/lib/providers/traffic";
import { getLiveWeather } from "@/lib/providers/weather";
import type {
  DataSourceHealth,
  DestinationRecord,
  HierarchyNode,
  LiveWeatherIntelligence,
  LocalEventRecord,
  OsmPoiRecord,
  PublicAdvisoryRecord,
  TrafficIntelligenceBundle,
} from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";

export interface CityIntelligenceBundle {
  city: HierarchyNode;
  hierarchyPath: HierarchyNode[];
  areaContext?: {
    name: string;
    displayName: string;
    isCustomArea: boolean;
    center: [number, number];
  };
  areaPois?: OsmPoiRecord[];
  weather: LiveWeatherIntelligence;
  traffic: TrafficIntelligenceBundle;
  destinations: DestinationRecord[];
  events: LocalEventRecord[];
  advisories: PublicAdvisoryRecord[];
  providerHealth: DataSourceHealth[];
  generatedAt: string;
}

export function buildHierarchyPath(nodeIdOrSlug: string): HierarchyNode[] {
  const db = getDb();
  const all = db.getHierarchyNodes();
  const byId = new Map(all.map((n) => [n.id, n]));
  const current = all.find((n) => n.slug === nodeIdOrSlug || n.id === nodeIdOrSlug);
  if (!current) return [];

  const path: HierarchyNode[] = [];
  let cursor: HierarchyNode | undefined = current;
  let guard = 0;
  while (cursor && guard < 10) {
    path.unshift(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    guard += 1;
  }
  return path;
}

export function getProviderHealthList(): DataSourceHealth[] {
  const configs = getDb().getProviderConfigs();
  const stats = cacheManager.getProviderStats();
  const env = getServerEnv();

  const keyPresent: Record<string, boolean> = {
    "open-meteo": true,
    openweather: Boolean(env.openweatherApiKey),
    weatherapi: Boolean(env.weatherapiKey),
    "osm-nominatim": true,
    "osm-overpass": true,
    osrm: true,
    tomtom: Boolean(env.tomtomApiKey),
    here: Boolean(env.hereApiKey),
    gemini: Boolean(env.geminiApiKey),
    openai: Boolean(env.openaiApiKey),
  };

  return configs.map((cfg) => {
    const st = stats[cfg.id];
    const configured = keyPresent[cfg.id] ?? false;
    let status: DataSourceHealth["status"] = "unconfigured";
    if (configured) {
      if (st?.lastError && !st?.lastSuccessAt) status = "error";
      else if (st?.lastError && st?.lastSuccessAt) status = "degraded";
      else status = "healthy";
    }
    return {
      id: cfg.id,
      name: cfg.name,
      category: cfg.category as DataSourceHealth["category"],
      configured,
      status,
      lastSuccessAt: st?.lastSuccessAt ?? null,
      lastError: st?.lastError ?? null,
      refreshIntervalSec: cfg.refreshIntervalSec,
      requestsCount: st?.requests ?? 0,
      cacheHitsCount: st?.hits ?? 0,
    };
  });
}

export async function getCityIntelligenceBundle(params: {
  citySlug: string;
  lat?: number;
  lng?: number;
  placeName?: string;
  includeAreaPois?: boolean;
  simulateTraffic?: boolean;
  forceRefresh?: boolean;
}): Promise<CityIntelligenceBundle> {
  const db = getDb();
  const baseCity = db.getHierarchyNodeBySlug(params.citySlug);
  const fallbackCity = baseCity ??
    db.getHierarchyNodeBySlug("srinagar") ?? {
      id: "city-custom",
      slug: params.citySlug,
      name: params.placeName || params.citySlug,
      level: "city" as const,
      parentId: "world",
      countryCode: "GL",
      timezone: "UTC",
      center: [params.lng ?? 74.848, params.lat ?? 34.094] as [number, number],
      defaultZoom: 12.8,
      defaultPitch: 60,
      defaultBearing: 0,
      elevationMeters: 0,
      summary: "Dynamic global location",
      provenance: "real_geographical" as const,
    };

  const lat = params.lat ?? fallbackCity.center[1];
  const lng = params.lng ?? fallbackCity.center[0];
  const distFromBase = baseCity
    ? haversineDistanceKm(baseCity.center[1], baseCity.center[0], lat, lng)
    : 999;

  const isCustomArea =
    Boolean(params.placeName && params.placeName.toLowerCase() !== fallbackCity.name.toLowerCase()) ||
    !baseCity ||
    distFromBase > 14;

  const areaSlug = isCustomArea
    ? `area-${lat.toFixed(2)}-${lng.toFixed(2)}`
    : fallbackCity.slug;

  const [weather, traffic, revArea, areaPois] = await Promise.all([
    getLiveWeather({
      lat,
      lng,
      citySlug: areaSlug,
      forceRefresh: params.forceRefresh,
    }),
    getTrafficIntelligence({
      citySlug: isCustomArea && distFromBase > 14 ? areaSlug : fallbackCity.slug,
      lat,
      lng,
      placeName: params.placeName ?? (isCustomArea ? undefined : fallbackCity.name),
      simulate: params.simulateTraffic,
      forceRefresh: params.forceRefresh,
    }),
    isCustomArea && !params.placeName
      ? reverseGeocodeArea(lat, lng).catch(() => null)
      : Promise.resolve(null),
    isCustomArea || params.includeAreaPois
      ? Promise.all([
          fetchOverpassNearbyPOIs({ lat, lng, radiusMeters: 3000, category: "hotels" }),
          fetchOverpassNearbyPOIs({ lat, lng, radiusMeters: 2500, category: "daily_essentials" }),
          fetchOverpassNearbyPOIs({ lat, lng, radiusMeters: 2500, category: "amenity" }),
        ])
          .then(([hotels, daily, dining]) => {
            const seen = new Set<string>();
            return [...hotels, ...daily, ...dining].filter((p) => {
              if (seen.has(p.id)) return false;
              seen.add(p.id);
              return true;
            });
          })
          .catch(() => [] as OsmPoiRecord[])
      : Promise.resolve(undefined),
  ]);

  const resolvedName =
    params.placeName?.trim() ||
    revArea?.name ||
    (isCustomArea ? [lat.toFixed(4), lng.toFixed(4)].join(", ") : fallbackCity.name);

  const effectiveCity: HierarchyNode = isCustomArea
    ? {
        ...fallbackCity,
        id: `area-${lat.toFixed(3)}-${lng.toFixed(3)}`,
        slug: areaSlug,
        name: resolvedName,
        countryCode: revArea?.countryCode ?? fallbackCity.countryCode,
        timezone: weather.timezone || fallbackCity.timezone,
        center: [lng, lat],
        elevationMeters: weather.elevationMeters || fallbackCity.elevationMeters,
        summary: revArea?.displayName || `Live geospatial intelligence around ${resolvedName}`,
      }
    : fallbackCity;

  // Persist fresh telemetry observations asynchronously to Neon PostgreSQL + PostGIS
  if (!weather.freshness.includes("unavailable")) {
    void pgRecordWeatherObservation(weather);
  }
  if (!traffic.isSimulated && traffic.coverageStatus !== "unavailable") {
    void pgRecordTrafficObservations(traffic.corridors);
  }

  const destinations = isCustomArea
    ? db.findNearbyDestinations(lat, lng, 22, 16)
    : db.getDestinationsByCity(fallbackCity.slug);
  const events = distFromBase <= 25 ? db.getActiveEvents(fallbackCity.slug) : [];
  const advisories = distFromBase <= 25 ? db.getActiveAdvisories(fallbackCity.slug) : [];
  const hierarchyPath = isCustomArea ? [] : buildHierarchyPath(fallbackCity.slug);

  return {
    city: effectiveCity,
    hierarchyPath,
    areaContext: {
      name: resolvedName,
      displayName: revArea?.displayName || effectiveCity.summary,
      isCustomArea,
      center: [lng, lat],
    },
    areaPois,
    weather,
    traffic,
    destinations,
    events,
    advisories,
    providerHealth: getProviderHealthList(),
    generatedAt: new Date().toISOString(),
  };
}
