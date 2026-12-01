import type { RouteResult, RouteWaypoint } from "@/lib/types/geo";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// HERE Flexible Polyline v1 transmits delta-encoded latitude, longitude and an optional height.
export function decodeFlexiblePolyline(encoded: string): [number, number][] {
  let offset = 0;
  function next() {
    let result = 0;
    for (let shift = 0; shift <= 45 && offset < encoded.length; shift += 5) {
      const char = alphabet.indexOf(encoded[offset++]);
      if (char < 0) break;
      result += (char & 31) * 2 ** shift;
      if (char < 32) return result;
    }
    throw new Error("Invalid HERE route geometry");
  }
  if (next() !== 1) throw new Error("Unsupported HERE route geometry version");
  const header = next();
  const divisor = 10 ** (header & 15);
  const hasElevation = ((header >> 4) & 7) !== 0;
  const coordinates: [number, number][] = [];
  const signed = () => {
    const value = next();
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
  };
  let lat = 0;
  let lng = 0;
  while (offset < encoded.length) {
    lat += signed();
    lng += signed();
    if (hasElevation) next();
    coordinates.push([lng / divisor, lat / divisor]);
  }
  return coordinates;
}

type TransitSection = {
  type: string;
  polyline?: string;
  departure?: { time?: string; place?: { name?: string } };
  arrival?: { time?: string; place?: { name?: string } };
  transport?: { name?: string; mode?: string };
  travelSummary?: { length?: number; duration?: number };
  actions?: { instruction?: string; length?: number; duration?: number }[];
};

export async function fetchHereTransitRoute(params: {
  origin: RouteWaypoint;
  destination: RouteWaypoint;
  apiKey: string;
}): Promise<RouteResult> {
  const { origin, destination, apiKey } = params;
  const url = new URL("https://transit.router.hereapi.com/v8/routes");
  url.search = new URLSearchParams({
    origin: `${origin.lat},${origin.lng}`,
    destination: `${destination.lat},${destination.lng}`,
    return: "polyline,travelSummary,actions",
    alternatives: "2",
    apiKey,
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(6500) });
  if (!response.ok) throw new Error(`HERE transit HTTP ${response.status}`);
  const data = await response.json() as { routes?: { sections?: TransitSection[] }[] };
  const fetchedAt = new Date().toISOString();
  const routes = (data.routes ?? []).flatMap(({ sections = [] }): RouteResult[] => {
    if (!sections.some((section) => section.type === "transit")) return [];
    if (sections.some((section) => !section.polyline || section.travelSummary?.length == null)) return [];
    const depart = Date.parse(sections[0]?.departure?.time ?? "");
    const arrive = Date.parse(sections.at(-1)?.arrival?.time ?? "");
    if (!(arrive >= depart)) return [];
    const geometry = sections.flatMap(({ polyline }) => decodeFlexiblePolyline(polyline!));
    if (geometry.length < 2) return [];
    return [{
      origin,
      destination,
      mode: "transit",
      fetchedAt,
      distanceKm: Math.round(sections.reduce((km, section) => km + (section.travelSummary?.length ?? 0), 0) / 10) / 100,
      durationMinutes: Math.max(1, Math.ceil((arrive - depart) / 60_000)),
      trafficAdjustedMinutes: null,
      trafficStatus: "unknown",
      geometry,
      steps: sections.flatMap((section) => section.type === "transit" ? [{
        instruction: [
          `Take ${section.transport?.name ?? section.transport?.mode ?? "transit"}`,
          section.departure?.place?.name && `from ${section.departure.place.name}`,
          section.arrival?.place?.name && `to ${section.arrival.place.name}`,
        ].filter(Boolean).join(" "),
        distanceMeters: section.travelSummary?.length ?? 0,
        durationSeconds: section.travelSummary?.duration ?? 0,
      }] : (section.actions ?? []).filter((action) => action.instruction).map((action) => ({
        instruction: action.instruction!,
        distanceMeters: action.length ?? 0,
        durationSeconds: action.duration ?? 0,
      }))),
      source: "HERE Public Transit",
      freshness: "live",
      note: "Scheduled travel time includes provider-reported transfers and wait times.",
    }];
  });
  routes.sort((a, b) => a.durationMinutes - b.durationMinutes);
  const [best, ...alternatives] = routes;
  if (!best) throw new Error("Public transit itinerary unavailable");
  return { ...best, alternatives };
}
