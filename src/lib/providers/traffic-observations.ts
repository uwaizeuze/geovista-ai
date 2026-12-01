import type { RoadCorridorFeature, RoadIncidentRecord, TrafficLevel } from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";

export type RoadBounds = [number, number, number, number];
type Point = [number, number];

export function classifySpeedRatio(current: number, freeFlow: number): TrafficLevel {
  if (current < 0 || freeFlow <= 0) return "unknown";
  const ratio = current / freeFlow;
  if (ratio >= 0.78) return "smooth";
  if (ratio >= 0.48) return "moderate";
  if (ratio >= 0.28) return "congested";
  if (ratio >= 0.13) return "severe";
  return "very_slow";
}

export function geometryLengthKm(points: Point[]): number {
  return points.slice(1).reduce((total, [lng, lat], index) => {
    const [prevLng, prevLat] = points[index];
    return total + haversineDistanceKm(prevLat, prevLng, lat, lng);
  }, 0);
}

export function isRoadPoint(point: unknown): point is Point {
  if (!Array.isArray(point) || point.length < 2) return false;
  return typeof point[0] === "number" && typeof point[1] === "number"
    && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
}

function timestamp(value?: string): string | undefined {
  return value && Number.isFinite(Date.parse(value)) ? value : undefined;
}

type TomTomIncident = {
  geometry?: { coordinates?: unknown };
  properties?: {
    id?: string;
    iconCategory?: number;
    magnitudeOfDelay?: number;
    events?: Array<{ description?: string }>;
    from?: string;
    to?: string;
    startTime?: string;
    endTime?: string;
    lastReportTime?: string;
    timeValidity?: string;
  };
};

export function parseTomTomIncidents(incidents: TomTomIncident[], citySlug: string, now: string): RoadIncidentRecord[] {
  return incidents.flatMap((incident): RoadIncidentRecord[] => {
    const properties = incident.properties;
    const geometry = incident.geometry?.coordinates;
    const point = isRoadPoint(geometry) ? geometry : Array.isArray(geometry) ? geometry.find(isRoadPoint) : undefined;
    const start = timestamp(properties?.startTime);
    const end = timestamp(properties?.endTime);
    if (!properties?.id || !point || (properties.timeValidity && properties.timeValidity !== "present")
      || (start && Date.parse(start) > Date.parse(now)) || (end && Date.parse(end) <= Date.parse(now))) {
      return [];
    }
    const category = properties.iconCategory;
    const type: RoadIncidentRecord["type"] = category === 1 ? "accident"
      : category === 8 ? "closure"
        : category === 9 ? "construction"
          : category != null && [2, 3, 4, 5, 10, 11].includes(category) ? "weather_hazard" : "restriction";
    const description = properties.events?.map(({ description }) => description).filter(Boolean).join(". ") || "Reported traffic disruption";
    const [lng, lat] = point;
    const severity = type === "closure" || (properties.magnitudeOfDelay ?? 0) >= 3 ? "high"
      : properties.magnitudeOfDelay === 2 ? "medium" : "low";
    return [{
      id: properties.id,
      citySlug,
      title: properties.events?.[0]?.description || description,
      type,
      severity,
      roadName: [properties.from, properties.to].filter(Boolean).join(" → ") || "Road name unavailable",
      lat,
      lng,
      source: "TomTom Traffic Incidents",
      status: "active",
      freshness: "live",
      isSimulated: false,
      reportedAt: timestamp(properties.lastReportTime) ?? null,
      validFrom: start,
      fetchedAt: now,
      validUntil: end ?? null,
      description,
    }];
  }).slice(0, 40);
}

export function distinctRoadSegments(corridors: RoadCorridorFeature[]): RoadCorridorFeature[] {
  const seen = new Set<string>();
  return corridors.filter(({ coordinates }) => {
    const tip = (point: Point) => point.map((coordinate) => coordinate.toFixed(5)).join(",");
    const fingerprint = [tip(coordinates[0]), tip(coordinates.at(-1)!), tip(coordinates[Math.floor(coordinates.length / 2)])].sort().join(":");
    if (seen.has(fingerprint)) return false;
    seen.add(fingerprint);
    return true;
  });
}
