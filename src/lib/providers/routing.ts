import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/database";
import { fetchHereTransitRoute } from "@/lib/providers/transit";
import type { RouteMode, RouteResult, RouteWaypoint } from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";

async function fetchOsrmRoute(params: {
  origin: RouteWaypoint;
  destination: RouteWaypoint;
  waypoints: RouteWaypoint[];
}): Promise<RouteResult> {
  const { origin, destination, waypoints } = params;
  const coordinates = [origin, ...waypoints, destination].map(({ lng, lat }) => `${lng},${lat}`).join(";");
  const endpoints = [
    `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true&alternatives=2`,
    `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true&alternatives=2`,
  ];

  let res: Response | null = null;
  for (const url of endpoints) {
    try {
      const candidate = await fetch(url, {
        signal: AbortSignal.timeout(5500),
        headers: { Accept: "application/json" },
      });
      if (candidate.ok) {
        res = candidate;
        break;
      }
    } catch {
      // Try secondary OSRM mirror
    }
  }

  if (!res) {
    throw new Error("OSRM mirrors unavailable");
  }

  const json = (await res.json()) as {
    code?: string;
    routes?: Array<{
      distance: number;
      duration: number;
      geometry: { coordinates: [number, number][] };
      legs: Array<{
        steps: Array<{
          name: string;
          distance: number;
          duration: number;
          maneuver: { type: string; modifier?: string };
        }>;
      }>;
    }>;
  };

  const [route, ...alternatives] = json.routes ?? [];
  if (!route) {
    throw new Error("OSRM returned no drivable route");
  }

  return { ...toResult(route), alternatives: alternatives.slice(0, 2).map(toResult) };

  function toResult(route: NonNullable<typeof json.routes>[number]): RouteResult {
    const steps = route.legs.flatMap((leg) => leg.steps).map((s) => ({
    instruction: [s.maneuver.type, s.maneuver.modifier, s.name ? `onto ${s.name}` : ""]
      .filter(Boolean)
      .join(" "),
    distanceMeters: Math.round(s.distance),
    durationSeconds: Math.round(s.duration),
    }));

    return {
      origin,
      destination,
      mode: "driving",
      waypoints,
      distanceKm: Math.round((route.distance / 1000) * 100) / 100,
      durationMinutes: Math.max(1, Math.round(route.duration / 60)),
      trafficAdjustedMinutes: null,
      trafficStatus: "baseline_free_flow",
      geometry: route.geometry.coordinates,
      steps,
      source: "OSRM · OpenStreetMap",
      freshness: "live",
      note: "Road-network estimate without live traffic or incident avoidance.",
    };
  }
}

async function fetchTomTomRoute(params: {
  origin: RouteWaypoint;
  destination: RouteWaypoint;
  waypoints: RouteWaypoint[];
  mode: Exclude<RouteMode, "transit">;
  apiKey: string;
}): Promise<RouteResult> {
  const { origin, destination, waypoints, mode, apiKey } = params;
  const routeType = { driving: "car", walking: "pedestrian", cycling: "bicycle" }[mode];
  const driving = mode === "driving";
  const points = [origin, ...waypoints, destination].map(({ lat, lng }) => `${lat},${lng}`).join(":");
  const query = new URLSearchParams({
    traffic: String(driving),
    travelMode: routeType,
    routeType: "fastest",
    maxAlternatives: waypoints.length ? "0" : "2",
    instructionsType: "text",
    key: apiKey,
  });
  if (driving) {
    query.set("sectionType", "traffic");
    query.set("computeTravelTimeFor", "all");
  }
  const url = `https://api.tomtom.com/routing/1/calculateRoute/${points}/json?${query}`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(7000),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`TomTom Routing HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    routes?: Array<{
      summary?: {
        lengthInMeters?: number;
        travelTimeInSeconds?: number;
        trafficDelayInSeconds?: number;
        noTrafficTravelTimeInSeconds?: number;
      };
      legs?: Array<{
        points?: Array<{ latitude: number; longitude: number }>;
      }>;
      sections?: { sectionType?: string; simpleCategory?: string }[];
      guidance?: {
        instructions?: Array<{
          message?: string;
          routeOffsetInMeters?: number;
          travelTimeInSeconds?: number;
        }>;
      };
    }>;
  };

  const candidates = (json.routes ?? []).flatMap((r) => {
    const points = r.legs?.flatMap((leg) => leg.points ?? []) ?? [];
    if (points.length < 2 || r.summary?.travelTimeInSeconds == null || r.summary.lengthInMeters == null) return [];
    return [{ seconds: r.summary.travelTimeInSeconds, route: toRoute(r, points) }];
  });
  candidates.sort((a, b) => a.seconds - b.seconds);
  const [fastest, ...alternatives] = candidates;
  if (!fastest) throw new Error("TomTom Routing returned empty route");
  return { ...fastest.route, alternatives: alternatives.map(({ route }) => route) };

  function toRoute(
    r: NonNullable<typeof json.routes>[number],
    points: { latitude: number; longitude: number }[]
  ): RouteResult {
    const totalSec = r.summary?.travelTimeInSeconds ?? 60;
    const delaySec = r.summary?.trafficDelayInSeconds ?? 0;
    const distKm = Math.round(((r.summary?.lengthInMeters ?? 0) / 1000) * 100) / 100;
    const baselineSec = driving ? (r.summary?.noTrafficTravelTimeInSeconds ?? totalSec - delaySec) : totalSec;
    const baselineMin = Math.max(1, Math.round(baselineSec / 60));
    const trafficMin = Math.max(1, Math.round(totalSec / 60));

    const instructions = r.guidance?.instructions ?? [];
    const steps = instructions.map((ins, i) => {
      const nextOffset = instructions[i + 1]?.routeOffsetInMeters ?? r.summary?.lengthInMeters ?? 0;
      const stepMeters = Math.max(0, nextOffset - (ins.routeOffsetInMeters ?? 0));
      return {
        instruction: ins.message || "Continue along corridor",
        distanceMeters: Math.round(stepMeters),
        durationSeconds: Math.round((ins.travelTimeInSeconds ?? 0)),
      };
    });

    return {
      origin,
      destination,
      mode,
      waypoints,
      distanceKm: distKm,
      durationMinutes: baselineMin,
      trafficAdjustedMinutes: driving ? trafficMin : null,
      trafficDelayMinutes: driving && r.summary?.trafficDelayInSeconds != null ? Math.round(delaySec / 60) : undefined,
      trafficStatus: driving ? (delaySec > 180 ? "moderate" : "smooth") : "baseline_free_flow",
      geometry: points.map((p) => [p.longitude, p.latitude]),
      incidents: [...new Set((r.sections ?? [])
        .filter((section) => section.sectionType === "TRAFFIC")
        .map((section) => section.simpleCategory?.toLowerCase().replaceAll("_", " ") ?? "traffic incident"))],
      steps,
      source: driving ? "TomTom traffic-aware routing" : "TomTom routing",
      freshness: "live",
      note: driving
        ? delaySec > 60
          ? `Includes +${Math.round(delaySec / 60)} min traffic delay.`
          : "Traffic-aware estimate from TomTom."
        : `${mode === "walking" ? "Walking" : "Cycling"} estimate from the mapped network.`,
    };
  }
}

export async function computeRoute(params: {
  originLat: number;
  originLng: number;
  originName: string;
  destLat: number;
  destLng: number;
  destName: string;
  forceRefresh?: boolean;
  mode?: RouteMode;
  waypoints?: RouteWaypoint[];
}): Promise<RouteResult> {
  const { originLat, originLng, originName, destLat, destLng, destName, mode = "driving", waypoints = [] } = params;
  const origin = { name: originName, lat: originLat, lng: originLng };
  const destination = { name: destName, lat: destLat, lng: destLng };
  if (
    waypoints.length === 0 &&
    Math.abs(originLat - destLat) < 0.0001 &&
    Math.abs(originLng - destLng) < 0.0001
  ) {
    return {
      origin,
      destination,
      waypoints,
      mode,
      distanceKm: 0,
      durationMinutes: 0,
      trafficAdjustedMinutes: mode === "driving" ? 0 : null,
      trafficStatus: "smooth",
      geometry: [
        [originLng, originLat],
        [destLng, destLat],
      ],
      steps: [],
      source: "GeoVista Spatial Check",
      freshness: "live",
      fetchedAt: new Date().toISOString(),
      note: "Origin and destination are at the same location.",
    };
  }
  const env = getServerEnv();
  const ttl = getDb().getProviderConfigs().find((p) => p.id === "osrm")?.refreshIntervalSec ?? 600;
  const key = `route-v3:${mode}:${[origin, ...waypoints, destination].map(({ lat, lng }) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(":")}`;
  const apiKey = env.tomtomApiKey;
  if (mode === "transit" && env.hereApiKey && waypoints.length === 0) {
    const transitKey = env.hereApiKey;
    try {
      return await fetchHereTransitRoute({ origin, destination, apiKey: transitKey });
    } catch {
      return unavailableRoute("HERE could not provide a public transit itinerary for these locations.");
    }
  }
  if (mode !== "transit" && apiKey) {
    try {
      const result = await cacheManager.getOrFetch({
        key: `traffic-v2:${key}`,
        providerId: "tomtom",
        ttlSeconds: 60,
        staleGraceSeconds: 0,
        forceRefresh: params.forceRefresh,
        fetcher: () => fetchTomTomRoute({ origin, destination, waypoints, mode, apiKey }),
      });
      return withRequestContext(result);
    } catch {
      // A baseline road route is still useful if traffic-aware routing fails.
    }
  }
  if (mode !== "driving") {
    return unavailableRoute(mode === "transit"
      ? "Public transit routing is unavailable for this request."
      : `No ${mode} route is available from the configured routing provider.`);
  }
  try {
    const result = await cacheManager.getOrFetch({
      key,
      providerId: "osrm",
      ttlSeconds: ttl,
      fetcher: () => fetchOsrmRoute({ origin, destination, waypoints }),
    });
    return withRequestContext(result);
  } catch {
    return unavailableRoute("Road routing is unavailable. Distance is straight line only.");
  }

  function withRequestContext(result: { data: RouteResult; freshness: RouteResult["freshness"]; fetchedAt: string; cacheHit: boolean }): RouteResult {
    const freshness = result.cacheHit ? "cached" : result.freshness;
    const rebind = (route: RouteResult): RouteResult => ({
      ...route, origin, destination, waypoints, fetchedAt: result.fetchedAt, freshness,
    });
    return { ...rebind(result.data), alternatives: result.data.alternatives?.map(rebind) };
  }

  function unavailableRoute(note: string): RouteResult {
    return {
      origin,
      destination,
      waypoints,
      mode,
      distanceKm: haversineDistanceKm(originLat, originLng, destLat, destLng),
      durationMinutes: 0,
      trafficAdjustedMinutes: null,
      trafficStatus: "unknown",
      geometry: [],
      steps: [],
      source: "Straight-line distance",
      freshness: "unavailable",
      fetchedAt: new Date().toISOString(),
      note,
    };
  }
}
