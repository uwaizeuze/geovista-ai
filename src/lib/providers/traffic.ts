import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/database";
import {
  classifySpeedRatio,
  distinctRoadSegments,
  geometryLengthKm,
  isRoadPoint,
  parseTomTomIncidents,
  type RoadBounds,
} from "@/lib/providers/traffic-observations";
import type { DataFreshnessStatus, RoadCorridorFeature, RoadIncidentRecord, TrafficIntelligenceBundle, TrafficLevel } from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";

type HereLocation = {
  description?: string;
  length?: number;
  functionalClass?: number;
  shape?: { links?: { points?: { lat: number; lng: number }[] }[] };
};

const HERE_FLOW = "HERE Traffic Flow v7";
const TOMTOM_FLOW = "TomTom Traffic Flow v4";
const TOMTOM_INCIDENTS = "TomTom Traffic Incidents";
const HERE_INCIDENTS = "HERE Traffic Incidents v7";

function herePoints(location?: HereLocation): [number, number][] {
  return (location?.shape?.links ?? [])
    .flatMap(({ points }) => points ?? [])
    .map(({ lng, lat }) => [lng, lat])
    .filter(isRoadPoint);
}

function roadClass(frc?: number): RoadCorridorFeature["roadClass"] {
  return frc != null && frc <= 1 ? "highway" : frc != null && frc <= 3 ? "arterial" : "local";
}

async function hereRequest(endpoint: "flow" | "incidents", bbox: RoadBounds, apiKey: string) {
  const url = new URL(`https://data.traffic.hereapi.com/v7/${endpoint}`);
  url.search = new URLSearchParams({
    in: `bbox:${bbox.join(",")}`,
    locationReferencing: "shape",
    apiKey,
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(5500) });
  if (!response.ok) throw new Error(`HERE ${endpoint} HTTP ${response.status}`);
  return response;
}

async function queryHereFlow(citySlug: string, bbox: RoadBounds, apiKey: string): Promise<RoadCorridorFeature[]> {
  const response = await hereRequest("flow", bbox, apiKey);
  const data = await response.json() as {
    sourceUpdated?: string;
    results?: {
      location?: HereLocation;
      currentFlow?: { speed?: number; freeFlow?: number; confidence?: number; traversability?: string };
    }[];
  };
  const now = new Date().toISOString();
  const providerAge = Date.parse(now) - Date.parse(data.sourceUpdated ?? "");
  const freshness = providerAge > 300_000 ? "delayed" : "live";
  const segments: RoadCorridorFeature[] = [];
  for (const { location, currentFlow: flow } of data.results ?? []) {
    const coordinates = herePoints(location);
    if (coordinates.length < 2 || !flow || flow.traversability === "reversibleNotRoutable") continue;
    const closed = flow.traversability === "closed";
    // HERE distinguishes real-time speed from historical estimate by confidence.
    if (!closed && (flow.confidence == null || flow.confidence <= 0.7 || flow.speed == null || !(flow.freeFlow && flow.freeFlow > 0))) continue;
    const current = flow.speed == null ? null : flow.speed * 3.6;
    const free = flow.freeFlow == null ? null : flow.freeFlow * 3.6;
    const lengthKm = (location?.length ?? geometryLengthKm(coordinates) * 1000) / 1000;
    segments.push({
      id: `here-road-${segments.length}`,
      citySlug,
      name: location?.description?.trim() || "Road name unavailable",
      roadClass: roadClass(location?.functionalClass),
      coordinates,
      lengthKm,
      currentSpeedKmh: current == null ? null : Math.round(current),
      freeFlowSpeedKmh: free == null ? null : Math.round(free),
      delayMinutes: !closed && current != null && current > 0 && free != null && free > current
        ? Math.max(0, Math.round((lengthKm / current - lengthKm / free) * 60)) : null,
      trafficLevel: closed ? "closed" : classifySpeedRatio(current ?? 0, free ?? 0),
      freshness,
      isSimulated: false,
      source: HERE_FLOW,
      observedAt: now,
      providerUpdatedAt: data.sourceUpdated,
      confidence: flow.confidence,
      isClosed: closed,
      notes: "Provider-reported road shape and current flow.",
    });
    if (segments.length >= 160) break;
  }
  return distinctRoadSegments(segments);
}

async function queryTomTomFlow(citySlug: string, point: [number, number], index: number, apiKey: string): Promise<RoadCorridorFeature | null> {
  const [lng, lat] = point;
  const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/14/json?point=${lat},${lng}&key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5500) });
  if (!response.ok) throw new Error(`TomTom flow HTTP ${response.status}`);
  const { flowSegmentData: segment } = await response.json() as {
    flowSegmentData?: {
      currentSpeed?: number;
      freeFlowSpeed?: number;
      currentTravelTime?: number;
      freeFlowTravelTime?: number;
      confidence?: number;
      roadClosure?: boolean;
      frc?: string;
      coordinates?: { coordinate?: { latitude: number; longitude: number }[] };
    };
  };
  if (!segment || (segment.confidence != null && segment.confidence < 0.25)) return null;
  const coordinates = (segment.coordinates?.coordinate ?? [])
    .map(({ longitude, latitude }) => [longitude, latitude])
    .filter(isRoadPoint);
  if (coordinates.length < 2) return null;
  const { currentSpeed, freeFlowSpeed, currentTravelTime, freeFlowTravelTime, roadClosure } = segment;
  if (!roadClosure && (currentSpeed == null || freeFlowSpeed == null || freeFlowSpeed <= 0)) return null;
  return {
    id: `tt-road-${index}`,
    citySlug,
    name: "Road name unavailable",
    roadClass: roadClass(segment.frc ? Number(segment.frc.slice(3)) : undefined),
    coordinates,
    lengthKm: geometryLengthKm(coordinates),
    currentSpeedKmh: currentSpeed ?? null,
    freeFlowSpeedKmh: freeFlowSpeed ?? null,
    delayMinutes: currentTravelTime != null && freeFlowTravelTime != null
      ? Math.max(0, Math.round((currentTravelTime - freeFlowTravelTime) / 60)) : null,
    trafficLevel: roadClosure ? "closed" : classifySpeedRatio(currentSpeed ?? 0, freeFlowSpeed ?? 0),
    freshness: "live",
    isSimulated: false,
    source: TOMTOM_FLOW,
    observedAt: new Date().toISOString(),
    confidence: segment.confidence,
    isClosed: roadClosure,
    notes: "Provider-reported flow segment nearest the sample point.",
  };
}

async function queryTomTomIncidents(citySlug: string, bbox: RoadBounds, apiKey: string) {
  const url = new URL("https://api.tomtom.com/traffic/services/5/incidentDetails");
  url.search = new URLSearchParams({
    bbox: bbox.join(","),
    timeValidityFilter: "present",
    fields: "{incidents{geometry{coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,startTime,endTime,lastReportTime,timeValidity}}}",
    key: apiKey,
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(5500) });
  if (!response.ok) throw new Error(`TomTom incidents HTTP ${response.status}`);
  const data = await response.json() as { incidents?: Parameters<typeof parseTomTomIncidents>[0] };
  return parseTomTomIncidents(data.incidents ?? [], citySlug, new Date().toISOString());
}

async function queryHereIncidents(citySlug: string, bbox: RoadBounds, apiKey: string) {
  const response = await hereRequest("incidents", bbox, apiKey);
  const data = await response.json() as {
    sourceUpdated?: string;
    results?: { location?: HereLocation; incidentDetails?: {
      id?: string; originalId?: string; type?: string; roadClosed?: boolean; criticality?: string;
      startTime?: string; endTime?: string; entryTime?: string;
      description?: { value?: string }; summary?: { value?: string };
    } }[];
  };
  const now = new Date();
  return (data.results ?? []).flatMap(({ location, incidentDetails: info }): RoadIncidentRecord[] => {
    const point = herePoints(location)[0];
    if (!info?.id || !point || (info.startTime && Date.parse(info.startTime) > now.getTime())
      || (info.endTime && Date.parse(info.endTime) <= now.getTime())) return [];
    const [lng, lat] = point;
    const type: RoadIncidentRecord["type"] = info.roadClosed || info.type === "roadClosure" ? "closure"
      : info.type === "accident" || info.type === "construction" ? info.type
        : info.type === "weather" ? "weather_hazard" : "restriction";
    const severity = type === "closure" || info.criticality === "major" || info.criticality === "critical" ? "high"
      : info.criticality === "minor" ? "medium" : "low";
    const title = info.summary?.value || info.description?.value || "Reported traffic disruption";
    return [{
      id: info.originalId ?? info.id,
      citySlug,
      lat,
      lng,
      type,
      severity,
      title,
      description: info.description?.value || title,
      status: "active",
      roadName: location?.description ?? "Road name unavailable",
      isSimulated: false,
      freshness: "live",
      source: HERE_INCIDENTS,
      reportedAt: info.entryTime ?? null,
      validFrom: info.startTime,
      updatedAt: data.sourceUpdated,
      fetchedAt: now.toISOString(),
      validUntil: info.endTime ?? null,
    }];
  }).slice(0, 40);
}

type TrafficRequest = {
  citySlug: string;
  lat?: number;
  lng?: number;
  placeName?: string;
  simulate?: boolean;
  forceRefresh?: boolean;
};
type IncidentSnapshot = { incidents: RoadIncidentRecord[]; incidentCoverage: NonNullable<TrafficIntelligenceBundle["incidentCoverage"]>; incidentSource?: string; incidentFetchedAt?: string };

async function incidentSnapshot(citySlug: string, bbox: RoadBounds, forceRefresh: boolean): Promise<IncidentSnapshot> {
  const env = getServerEnv();
  const providers = [
    { key: env.tomtomApiKey, id: "tomtom", source: TOMTOM_INCIDENTS, query: queryTomTomIncidents },
    { key: env.hereApiKey, id: "here", source: HERE_INCIDENTS, query: queryHereIncidents },
  ];
  let emptySnapshot: IncidentSnapshot | undefined;
  for (const { key, id, source, query } of providers) {
    if (!key) continue;
    try {
      const result = await cacheManager.getOrFetch({
        key: `incidents-v2:${id}:${citySlug}:${bbox.join(",")}`,
        providerId: id,
        ttlSeconds: 120,
        staleGraceSeconds: 0,
        forceRefresh,
        fetcher: () => query(citySlug, bbox, key),
      });
      const freshness = observationFreshness(result);
      const incidents = result.data.filter((incident) => !incident.validUntil || Date.parse(incident.validUntil) > Date.now());
      const snapshot: IncidentSnapshot = {
        incidents: incidents.map((incident) => ({ ...incident, freshness })),
        incidentCoverage: incidents.length ? "reported" : "empty_response",
        incidentSource: source,
        incidentFetchedAt: result.fetchedAt,
      };
      if (incidents.length) return snapshot;
      emptySnapshot ??= snapshot;
    } catch {
      // Try the next configured incident feed independently of flow coverage.
    }
  }
  return emptySnapshot ?? { incidents: [], incidentCoverage: "unavailable" };
}

function observationFreshness(value: { freshness: DataFreshnessStatus; cacheHit: boolean }): DataFreshnessStatus {
  return value.cacheHit ? "cached" : value.freshness;
}

async function flowSnapshot(citySlug: string, bbox: RoadBounds, probes: [number, number][], forceRefresh: boolean) {
  const env = getServerEnv();
  const providers = [
    { key: env.hereApiKey, id: "here", source: HERE_FLOW, query: (key: string) => queryHereFlow(citySlug, bbox, key) },
    { key: env.tomtomApiKey, id: "tomtom", source: TOMTOM_FLOW, query: async (key: string) => {
      const rows = await Promise.allSettled(probes.map((point, index) => queryTomTomFlow(citySlug, point, index, key)));
      const candidates = rows.flatMap((row) => row.status === "fulfilled" && row.value ? [row.value] : []);
      if (!candidates.length && rows.every((row) => row.status === "rejected")) throw new Error("TomTom flow samples unavailable");
      return distinctRoadSegments(candidates);
    } },
  ];
  for (const { key, id, source, query } of providers) {
    if (!key) continue;
    try {
      const result = await cacheManager.getOrFetch({
        key: `traffic-flow-v3:${id}:${citySlug}:${bbox.join(",")}`,
        providerId: id,
        ttlSeconds: 120,
        staleGraceSeconds: 120,
        forceRefresh,
        fetcher: () => query(key),
      });
      const freshness = result.data.every((road) => road.freshness === "delayed") ? "delayed" : observationFreshness(result);
      if (result.data.length) {
        return {
          corridors: result.data.map((road) => ({ ...road, freshness: road.freshness === "delayed" ? "delayed" : freshness })),
          freshness,
          fetchedAt: result.fetchedAt,
          provider: source,
        };
      }
    } catch {
      // Fall through to the next provider, then to the neutral road network.
    }
  }
  return null;
}

function boundsAround(lng: number, lat: number): RoadBounds {
  const width = 0.045;
  return [
    Math.max(-180, lng - width),
    Math.max(-90, lat - width),
    Math.min(180, lng + width),
    Math.min(90, lat + width),
  ].map((value) => Number(value.toFixed(3))) as RoadBounds;
}

async function loadSimulationRoads(
  citySlug: string,
  lat: number,
  lng: number
): Promise<RoadCorridorFeature[]> {
  try {
    const result = await cacheManager.getOrFetch({
      key: `simulation-roads:${citySlug}:${lat.toFixed(3)}:${lng.toFixed(3)}`,
      providerId: "osm-overpass",
      ttlSeconds: 1800,
      fetcher: async () => {
        const query = `[out:json][timeout:5];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential)$"](around:1800,${lat},${lng});out geom 60;`;
        const res = await fetch(
          `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`,
          { signal: AbortSignal.timeout(7000) }
        );
        if (!res.ok) throw new Error(`Overpass roads HTTP ${res.status}`);
        const data = (await res.json()) as {
          elements?: { id: number; tags?: { name?: string }; geometry?: { lat: number; lon: number }[] }[];
        };
        return (data.elements ?? []).flatMap<RoadCorridorFeature>((way) => {
          const coordinates = (way.geometry ?? []).map(({ lon, lat }): [number, number] => [lon, lat]);
          if (coordinates.length < 2) return [];
          return [{
            id: `osm-way-${way.id}`,
            citySlug,
            name: way.tags?.name || "Unnamed road",
            roadClass: "local",
            coordinates,
            lengthKm: coordinates.slice(1).reduce((total, [lng, lat], i) => {
              const [prevLng, prevLat] = coordinates[i];
              return total + haversineDistanceKm(prevLat, prevLng, lat, lng);
            }, 0),
            freeFlowSpeedKmh: null,
            currentSpeedKmh: null,
            delayMinutes: null,
            trafficLevel: "unknown",
            freshness: "unavailable",
            isSimulated: false,
            source: "OpenStreetMap",
            observedAt: null,
            notes: "OpenStreetMap road geometry",
          }];
        });
      },
    });
    return result.data;
  } catch {
    return [];
  }
}

function buildSimulatedTraffic(
  citySlug: string,
  corridors: RoadCorridorFeature[]
): TrafficIntelligenceBundle {
  const now = new Date().toISOString();
  const simulatedCorridors: RoadCorridorFeature[] = corridors.map((c, index) => {
    const freeFlow = c.freeFlowSpeedKmh ?? 40;
    const presets: Array<{ ratio: number; level: TrafficLevel; delay: number }> = [
      { ratio: 0.86, level: "smooth", delay: 0 },
      { ratio: 0.21, level: "severe", delay: 14 },
      { ratio: 0.88, level: "smooth", delay: 0 },
      { ratio: 0.36, level: "congested", delay: 9 },
      { ratio: 0.62, level: "moderate", delay: 5 },
      { ratio: 0.11, level: "very_slow", delay: 21 },
      { ratio: 0.32, level: "congested", delay: 10 },
      { ratio: 0.82, level: "smooth", delay: 1 },
    ];
    const preset = presets[index % presets.length];
    return {
      ...c,
      currentSpeedKmh: Math.round(freeFlow * preset.ratio),
      freeFlowSpeedKmh: freeFlow,
      delayMinutes: preset.delay,
      trafficLevel: preset.level,
      freshness: "simulated",
      isSimulated: true,
      source: "DEV SIMULATION MODE (Sample Scenario — Not Live Traffic)",
      observedAt: now,
    };
  });

  const simulatedIncidents: RoadIncidentRecord[] =
    citySlug === "srinagar"
      ? [
          {
            id: "sim-inc-lal-chowk",
            citySlug,
            title: "[SIMULATED] Peak Market Slowdown near Residency Road / Lal Chowk",
            type: "restriction",
            severity: "medium",
            roadName: "Residency Road & MA Road",
            lat: 34.0724,
            lng: 74.8142,
            source: "DEV SIMULATION (Not Real-World Observation)",
            status: "active",
            freshness: "simulated",
            isSimulated: true,
            reportedAt: now,
            validUntil: null,
            description:
              "Sample congestion demonstration for UI/routing visualization when live commercial traffic APIs are unconfigured.",
          },
          {
            id: "sim-inc-dalgate",
            citySlug,
            title: "[SIMULATED] Utility Maintenance Lane Narrowing near Dalgate",
            type: "construction",
            severity: "low",
            roadName: "Dalgate – Boulevard Junction",
            lat: 34.0752,
            lng: 74.8342,
            source: "DEV SIMULATION (Not Real-World Observation)",
            status: "scheduled",
            freshness: "simulated",
            isSimulated: true,
            reportedAt: now,
            validUntil: null,
            description:
              "Sample roadwork marker for development preview. Toggle Simulation Mode off to view strict live/unknown status.",
          },
        ]
      : [];

  return {
    citySlug,
    provider: "GeoVista Development Traffic Simulator",
    coverageStatus: simulatedCorridors.length ? "simulated" : "unavailable",
    freshness: simulatedCorridors.length ? "simulated" : "unavailable",
    isSimulated: true,
    fetchedAt: now,
    explanation: simulatedCorridors.length
      ? "Simulated traffic uses illustrative speeds and incidents on mapped roads."
      : "Traffic simulation could not load road geometry for this area.",
    corridors: simulatedCorridors,
    incidents: simulatedIncidents,
    incidentCoverage: "simulated",
  };
}


export async function getTrafficIntelligence(params: TrafficRequest): Promise<TrafficIntelligenceBundle> {
  const { citySlug, simulate = false, forceRefresh = false } = params;
  const db = getDb();
  const city = db.getHierarchyNodeBySlug(citySlug);
  const lat = params.lat ?? city?.center[1];
  const lng = params.lng ?? city?.center[0];
  const isLocal = city && lat != null && lng != null
    && haversineDistanceKm(city.center[1], city.center[0], lat, lng) < 4;
  const seeded = isLocal ? db.getRoadsByCity(citySlug) : [];
  if (simulate) {
    const roads = seeded.length || lat == null || lng == null ? seeded : await loadSimulationRoads(citySlug, lat, lng);
    return buildSimulatedTraffic(citySlug, roads);
  }
  const bbox = isLocal && city?.bbox ? city.bbox : lat != null && lng != null ? boundsAround(lng, lat) : undefined;
  const probes: [number, number][] = seeded.length ? seeded
    .flatMap((corridor) => {
      const point = corridor.coordinates[Math.floor(corridor.coordinates.length / 2)];
      return point ? [point] : [];
    }).slice(0, 8) : lat != null && lng != null ? [
    [lng, lat],
    [lng, Math.min(90, lat + 0.009)],
    [Math.min(180, lng + 0.009), lat],
    [lng, Math.max(-90, lat - 0.009)],
  ] : [];
  const [flow, incident] = bbox
    ? await Promise.all([flowSnapshot(citySlug, bbox, probes, forceRefresh), incidentSnapshot(citySlug, bbox, forceRefresh)])
    : [null, { incidents: [], incidentCoverage: "unavailable" } satisfies IncidentSnapshot];
  return {
    citySlug,
    provider: flow?.provider ?? (seeded.length ? "OpenStreetMap road geometry" : "Traffic source unavailable"),
    coverageStatus: flow ? "partial" : "unavailable",
    freshness: flow?.freshness ?? "unavailable",
    isSimulated: false,
    fetchedAt: flow?.fetchedAt ?? new Date().toISOString(),
    explanation: flow
      ? `${flow.provider} reported conditions on ${flow.corridors.length} monitored segments in this area. Other roads may have no coverage.`
      : "No verified flow observations are available for this area. Roads without observations have unknown traffic conditions.",
    corridors: flow?.corridors ?? seeded,
    ...incident,
  };
}
