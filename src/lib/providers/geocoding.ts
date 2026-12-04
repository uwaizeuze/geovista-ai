import { cacheManager } from "@/lib/cache/cache-manager";
import { destinationAliases } from "@/lib/destination-names";
import { getDb } from "@/lib/db/database";
import type {
  DestinationRecord,
  HierarchyNode,
  OsmPoiRecord,
  RoadCorridorFeature,
} from "@/lib/types/geo";
import { matchesNearbyCategory, matchesOsmCategory, type NearbyCategory, type NearbyDiscoveryResult } from "@/lib/nearby-discovery";
import { deduplicateFacilities, isExcludedEmergencyFeature } from "@/lib/safety/classification";
import { haversineDistanceKm } from "@/lib/utils";

export type SearchCategoryFilter =
  | "all"
  | "places"
  | "restaurants"
  | "hotels"
  | "roads"
  | "landmarks"
  | "areas";

export interface GlobalSearchResult {
  localNodes: HierarchyNode[];
  localDestinations: DestinationRecord[];
  localRoads: Array<{
    id: string;
    name: string;
    roadClass: RoadCorridorFeature["roadClass"];
    lengthKm: number;
    lat: number;
    lng: number;
    notes: string;
  }>;
  globalPlaces: Array<{
    id: string;
    name: string;
    displayName: string;
    lat: number;
    lng: number;
    category: string;
    countryCode?: string;
    source: string;
  }>;
  source: string;
}

export async function searchGlobalPlaces(
  query: string,
  citySlug?: string,
  category: SearchCategoryFilter = "all"
): Promise<GlobalSearchResult> {
  const db = getDb();
  const trimmed = query.trim();
  const qLower = trimmed.toLowerCase();

  const rawDestinations = trimmed
    ? [...new Map([
        ...db.getAllDestinations().filter((place) => destinationAliases(place.id).some((alias) => alias.toLowerCase().includes(qLower))),
        ...db.searchDestinations(trimmed, citySlug),
        ...db.searchDestinations(trimmed),
      ].map((place) => [place.id, place])).values()].slice(0, 25)
    : db.getDestinationsByCity(citySlug || "srinagar").slice(0, 12);

  const localDestinations = rawDestinations.filter((d) => {
    if (category === "all" || category === "places") return true;
    if (category === "restaurants") {
      return d.category === "restaurant" || d.tags.some((t) => /food|cafe|kahwa|wazwan/i.test(t));
    }
    if (category === "hotels") return matchesNearbyCategory(d, "hotels");
    if (category === "landmarks") {
      return ["landmark", "heritage", "shrine", "garden", "lake", "river", "mountain", "viewpoint"].includes(
        d.category
      );
    }
    if (category === "roads") return d.category === "road" || d.category === "bridge";
    if (category === "areas") return d.category === "neighbourhood" || d.category === "market" || d.category === "park";
    return true;
  });

  const allNodes = db.getHierarchyNodes();
  const localNodes =
    category === "all" || category === "areas" || category === "places"
      ? trimmed
        ? allNodes.filter(
            (n) =>
              n.name.toLowerCase().includes(qLower) ||
              n.slug.toLowerCase().includes(qLower) ||
              n.summary.toLowerCase().includes(qLower)
          )
        : allNodes.filter((n) => n.level === "district" && n.parentId === `city-${citySlug || "srinagar"}`)
      : [];

  const allRoads = db.getRoadsByCity(citySlug || "srinagar");
  const localRoads =
    category === "all" || category === "roads"
      ? allRoads
          .filter(
            (r) =>
              !trimmed ||
              r.name.toLowerCase().includes(qLower) ||
              r.roadClass.toLowerCase().includes(qLower) ||
              r.notes.toLowerCase().includes(qLower)
          )
          .slice(0, 8)
          .flatMap((r) => {
            const mid = r.coordinates[Math.floor(r.coordinates.length / 2)];
            if (!mid) return [];
            return [{
              id: r.id,
              name: r.name,
              roadClass: r.roadClass,
              lengthKm: r.lengthKm,
              lng: mid[0],
              lat: mid[1],
              notes: r.notes,
            }];
          })
      : [];

  let globalPlaces: GlobalSearchResult["globalPlaces"] = [];
  if (trimmed.length >= 2) {
    try {
      const res = await cacheManager.getOrFetch({
        key: `photon-search-v1:${category}:${qLower}`,
        providerId: "osm-photon",
        ttlSeconds: 3600,
        fetcher: async () => {
          const params = new URLSearchParams({ q: trimmed, limit: "8" });
          if (category === "roads") params.append("osm_tag", "highway");
          if (category === "restaurants") {
            params.append("osm_tag", "amenity:restaurant");
            params.append("osm_tag", "amenity:cafe");
          }
          if (category === "hotels") {
            for (const tag of ["hotel", "guest_house", "resort", "apartment", "hostel"]) {
              params.append("osm_tag", `tourism:${tag}`);
            }
          }
          return (await fetchPhoton(params)).flatMap((feature) => {
            const coords = feature.geometry?.coordinates;
            const props = feature.properties;
            if (!coords || !props || !finitePosition(coords[1], coords[0])) return [];
            const name = props.name || props.street || props.locality || props.city;
            if (!name) return [];
            return [{
              id: `photon-${props.osm_type ?? "place"}-${props.osm_id ?? coords.join(",")}`,
              name,
              displayName: [...new Set([name, props.district, props.city, props.state, props.country].filter(Boolean))].join(", "),
              lat: coords[1],
              lng: coords[0],
              category: props.osm_value ?? "place",
              countryCode: props.countrycode?.toUpperCase(),
              source: "OpenStreetMap via Photon",
            }];
          });
        },
      });
      globalPlaces = res.data;
    } catch {
      // Local records remain searchable if Photon is unavailable.
    }
  }

  return {
    localNodes,
    localDestinations,
    localRoads,
    globalPlaces,
    source: globalPlaces.length > 0 ? "GeoVista Spatial DB + OpenStreetMap via Photon" : "GeoVista Spatial DB",
  };
}

export interface ReverseGeocodedArea {
  name: string;
  displayName: string;
  countryCode?: string;
  neighbourhood?: string;
  district?: string;
  city?: string;
  state?: string;
  country?: string;
  street?: string;
  source: string;
}

export async function reverseGeocodeArea(lat: number, lng: number): Promise<ReverseGeocodedArea | null> {
  const key = `photon-reverse-v1:${lat.toFixed(3)}:${lng.toFixed(3)}`;
  try {
    const res = await cacheManager.getOrFetch({
      key,
      providerId: "osm-photon",
      ttlSeconds: 7200,
      fetcher: async () => {
        const features = await fetchPhoton(new URLSearchParams({ lat: String(lat), lon: String(lng), limit: "5" }), "reverse");
        const address = features.find((feature) => feature.properties)?.properties;
        if (!address) return null;
        const neighbourhood = address.locality || (/^(suburb|neighbourhood|quarter)$/.test(address.osm_value ?? "") ? address.name : undefined);
        const name = neighbourhood || address.district || address.city || address.name || address.county || address.state;
        if (!name) return null;
        return {
          name,
          displayName: [...new Set([name, address.district, address.city, address.county, address.state, address.country].filter(Boolean))].join(", "),
          countryCode: address.countrycode?.toUpperCase(),
          neighbourhood,
          district: address.district || address.county,
          city: address.city,
          state: address.state,
          country: address.country,
          street: address.street,
          source: "OpenStreetMap via Photon",
        };
      },
    });
    return res.data;
  } catch {
    return null;
  }
}

export interface BrowserAreaOption {
  id: string;
  name: string;
  displayName: string;
  lat: number;
  lng: number;
  distanceKm: number;
  countryCode?: string;
}

export async function findNearbyLocalities(params: {
  lat: number;
  lng: number;
}): Promise<{
  currentArea: BrowserAreaOption;
  nearbyAreas: BrowserAreaOption[];
}> {
  const { lat, lng } = params;
  const cacheKey = `browser-areas:${lat.toFixed(2)}:${lng.toFixed(2)}`;
  try {
    const res = await cacheManager.getOrFetch({
      key: cacheKey,
      providerId: "osm-photon",
      ttlSeconds: 3600,
      fetcher: async () => {
        const rev = await reverseGeocodeArea(lat, lng).catch(() => null);
        const currentArea: BrowserAreaOption = {
          id: `area-${lat.toFixed(3)}-${lng.toFixed(3)}`,
          name: rev?.name || "My Area",
          displayName: rev?.displayName || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat,
          lng,
          distanceKm: 0,
          countryCode: rev?.countryCode,
        };

        const dLat = 0.08;
        const dLng = 0.09;
        const bbox = `${(lng - dLng).toFixed(4)},${(lat - dLat).toFixed(4)},${(lng + dLng).toFixed(4)},${(lat + dLat).toFixed(4)}`;

        type PhotonRev = {
          features?: Array<{
            geometry?: { coordinates?: [number, number] };
            properties?: {
              osm_id?: number;
              name?: string;
              locality?: string;
              osm_key?: string;
              osm_value?: string;
              city?: string;
              district?: string;
              state?: string;
              countrycode?: string;
            };
          }>;
        };

        const [revList, localityList] = await Promise.all([
          fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=10`, {
            signal: AbortSignal.timeout(4000),
            headers: { "User-Agent": "GeoVista-AI-Digital-Twin/1.0" },
          })
            .then((r) => (r.ok ? (r.json() as Promise<PhotonRev>) : null))
            .catch(() => null),
          fetch(
            `https://photon.komoot.io/api/?q=${encodeURIComponent(
              rev?.name || "market"
            )}&lat=${lat}&lon=${lng}&bbox=${bbox}&limit=10`,
            {
              signal: AbortSignal.timeout(4000),
              headers: { "User-Agent": "GeoVista-AI-Digital-Twin/1.0" },
            }
          )
            .then((r) => (r.ok ? (r.json() as Promise<PhotonRev>) : null))
            .catch(() => null),
        ]);

        const seen = new Set<string>([currentArea.name.toLowerCase()]);
        const nearbyAreas: BrowserAreaOption[] = [];

        for (const f of [...(revList?.features ?? []), ...(localityList?.features ?? [])]) {
          const props = f.properties ?? {};
          const coords = f.geometry?.coordinates;
          if (!coords || coords.length < 2) continue;
          const label = (props.locality || (/^(suburb|neighbourhood|quarter)$/.test(props.osm_value ?? "") ? props.name : undefined) || props.district || props.city || "").trim();
          if (!label || seen.has(label.toLowerCase())) continue;
          seen.add(label.toLowerCase());

          const distKm = haversineDistanceKm(lat, lng, coords[1], coords[0]);
          nearbyAreas.push({
            id: `near-${props.osm_id ?? Math.round(coords[1] * 1e4)}-${nearbyAreas.length}`,
            name: label,
            displayName: [label, props.city, props.state].filter(Boolean).join(", "),
            lat: coords[1],
            lng: coords[0],
            distanceKm: Math.round(distKm * 10) / 10,
            countryCode: props.countrycode?.toUpperCase(),
          });
        }

        nearbyAreas.sort((a, b) => a.distanceKm - b.distanceKm);
        return { currentArea, nearbyAreas: nearbyAreas.slice(0, 7) };
      },
    });
    return {
      currentArea: { ...res.data.currentArea, lat, lng },
      nearbyAreas: res.data.nearbyAreas.map((area) => ({ ...area, distanceKm: Math.round(haversineDistanceKm(lat, lng, area.lat, area.lng) * 10) / 10 })),
    };
  } catch {
    return {
      currentArea: {
        id: `area-${lat.toFixed(3)}-${lng.toFixed(3)}`,
        name: "My Location",
        displayName: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
        distanceKm: 0,
      },
      nearbyAreas: [],
    };
  }
}

function classifyOsmPoiGroup(tags: {
  tourism?: string;
  amenity?: string;
  shop?: string;
  public_transport?: string;
  railway?: string;
  highway?: string;
  historic?: string;
  landuse?: string;
}): OsmPoiRecord["group"] {
  if (/^(hotel|guest_house|hostel|resort|motel|apartment|chalet)$/i.test(tags.tourism ?? "")) {
    return "hotel";
  }
  if (/^(restaurant|cafe|fast_food|food_court|ice_cream)$/i.test(tags.amenity ?? "")) {
    return "restaurant";
  }
  if (
    /hospital|clinic|pharmacy|veterinary/i.test(tags.amenity ?? "") ||
    /chemist/i.test(tags.shop ?? "") ||
    /hospital/i.test(tags.landuse ?? "")
  ) {
    return "emergency";
  }
  if (
    Boolean(tags.public_transport) ||
    Boolean(tags.railway) ||
    tags.highway === "bus_stop" ||
    /fuel|bus_station|parking/i.test(tags.amenity ?? "")
  ) {
    return "transport";
  }
  if (/marketplace|bank|atm/i.test(tags.amenity ?? "") || Boolean(tags.shop) || tags.landuse === "retail") {
    return "market";
  }
  if (Boolean(tags.historic) || /place_of_worship/i.test(tags.amenity ?? "")) {
    return "cultural";
  }
  return "attraction";
}


export type OverpassCategory = NearbyCategory;

const osmTags: Record<Exclude<NearbyCategory, "all">, string[]> = {
  tourism: ['["tourism"~"^(attraction|museum|gallery|viewpoint|zoo|theme_park)$"]', '["historic"]', '["leisure"~"^(park|garden)$"]'],
  amenity: ['["amenity"~"^(restaurant|cafe|fast_food|food_court|ice_cream)$"]'],
  hotels: ['["tourism"~"^(hotel|guest_house|hostel|resort|motel|apartment|chalet)$"]'],
  markets: ['["amenity"="marketplace"]', '["shop"]'],
  daily_essentials: ['["amenity"~"^(hospital|clinic|pharmacy|fuel|bank|atm|bus_station|marketplace)$"]', '["public_transport"="station"]', '["railway"~"^(station|halt)$"]'],
  cultural: ['["historic"]', '["amenity"="place_of_worship"]'],
  parks: ['["leisure"~"^(park|garden)$"]'],
  safety: ['["amenity"~"^(police|fire_station|shelter)$"]', '["emergency"="ambulance_station"]', '["shop"~"^(car_repair|towing)$"]', '["tourism"="information"]'],
  health: ['["amenity"~"^(hospital|clinic|pharmacy)$"]', '["shop"="chemist"]'],
  hospital: ['["amenity"="hospital"]', '["healthcare"="hospital"]'],
  police: ['["amenity"="police"]'],
  ambulance: ['["emergency"="ambulance_station"]'],
  fire_rescue: ['["amenity"="fire_station"]', '["emergency"="mountain_rescue"]'],
  roadside: ['["shop"~"^(car_repair|towing)$"]', '["emergency"="towing"]'],
  tourist_assistance: ['["tourism"="information"]["information"="office"]'],
  veterinary: ['["amenity"="veterinary"]', '["healthcare"="veterinary"]'],
  animal_rescue: ['["amenity"="animal_shelter"]', '["amenity"="veterinary"]'],
  wildlife_rescue: ['["amenity"="animal_shelter"]', '["office"="forestry"]', '["amenity"="veterinary"]'],
  transit: ['["highway"="bus_stop"]', '["amenity"="bus_station"]', '["public_transport"="station"]', '["railway"~"^(station|halt|tram_stop)$"]'],
  services: ['["amenity"~"^(fuel|bank|atm)$"]'],
};

const fallbackQueries: Record<NearbyCategory, string[]> = {
  all: ["hotel", "restaurant", "park", "hospital"],
  tourism: ["museum", "park", "attraction"],
  amenity: ["restaurant", "cafe"],
  hotels: ["hotel", "guest house"],
  markets: ["market"],
  daily_essentials: ["station", "hospital", "market"],
  cultural: ["museum", "mosque", "temple"],
  parks: ["park", "garden"],
  safety: ["police", "fire station", "car repair"],
  health: ["hospital", "pharmacy"],
  hospital: ["hospital"],
  police: ["police station", "police"],
  ambulance: ["ambulance station"],
  fire_rescue: ["fire station", "mountain rescue"],
  roadside: ["car repair", "towing"],
  tourist_assistance: ["tourist information"],
  veterinary: ["veterinary", "animal clinic"],
  animal_rescue: ["animal shelter", "veterinary"],
  wildlife_rescue: ["forest department", "veterinary"],
  transit: ["bus station", "train station"],
  services: ["bank", "fuel"],
};

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: "N" | "W" | "R";
    osm_key?: string;
    osm_value?: string;
    name?: string;
    city?: string;
    district?: string;
    locality?: string;
    county?: string;
    state?: string;
    country?: string;
    countrycode?: string;
    street?: string;
  };
};

async function fetchPhoton(params: URLSearchParams, endpoint = "api"): Promise<PhotonFeature[]> {
  const response = await fetch(`https://photon.komoot.io/${endpoint}/?${params}`, {
    signal: AbortSignal.timeout(3500),
    headers: { "User-Agent": "GeoVista-AI-Digital-Twin/1.0 (https://geovista.ai)", Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Photon HTTP ${response.status}`);
  const payload = (await response.json()) as { features?: PhotonFeature[] };
  if (!Array.isArray(payload.features)) throw new Error("Invalid Photon response");
  return payload.features;
}

function finitePosition(lat: unknown, lng: unknown): lat is number {
  return typeof lat === "number" && typeof lng === "number" &&
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

async function fetchPhotonBoundedPOIs(lat: number, lng: number, radiusMeters: number, category: NearbyCategory): Promise<OsmPoiRecord[]> {
  const dLat = radiusMeters / 110_500;
  const dLng = radiusMeters / (110_500 * Math.max(0.01, Math.cos(lat * Math.PI / 180)));
  const bbox = [Math.max(-180, lng - dLng), Math.max(-90, lat - dLat), Math.min(180, lng + dLng), Math.min(90, lat + dLat)].join(",");
  const results = await Promise.allSettled(fallbackQueries[category].map((q) =>
    fetchPhoton(new URLSearchParams({ q, lat: String(lat), lon: String(lng), bbox, limit: "12" }))
  ));
  if (!results.some((result) => result.status === "fulfilled")) throw new Error("Nearby sources unavailable");
  return results.flatMap((result) => result.status === "fulfilled" ? result.value : []).flatMap((feature) => {
    const p = feature.properties;
    const coords = feature.geometry?.coordinates;
    if (!p?.name || !p.osm_key || !p.osm_value || !coords || !finitePosition(coords[1], coords[0])) return [];
    if (p.osm_key === "highway" && p.osm_value !== "bus_stop") return [];
    if (!["amenity", "emergency", "healthcare", "historic", "highway", "leisure", "public_transport", "railway", "shop", "tourism"].includes(p.osm_key)) return [];
    const tags: Record<string, string> = { [p.osm_key]: p.osm_value };
    if (p.street) tags["addr:street"] = p.street;
    if (p.city) tags["addr:city"] = p.city;
    if (p.district) tags["addr:district"] = p.district;
    if (p.state) tags["addr:state"] = p.state;
    if (p.countrycode) tags["addr:countrycode"] = p.countrycode.toUpperCase();
    return [{
      id: `osm-${p.osm_type ?? "index"}-${p.osm_id ?? coords.join(",")}`,
      name: p.name,
      category: p.osm_value.replaceAll("_", " "),
      group: classifyOsmPoiGroup(tags),
      lat: coords[1],
      lng: coords[0],
      tags,
      source: "OpenStreetMap via Photon",
    }];
  });
}

type NearbyPoiBundle = { records: OsmPoiRecord[]; coverage: NearbyDiscoveryResult["coverage"] };

export async function fetchNearbyPoiBundle(params: {
  lat: number;
  lng: number;
  radiusMeters?: number;
  category?: NearbyCategory;
}): Promise<NearbyPoiBundle> {
  const { lat, lng, category = "all" } = params;
  const radiusMeters = Math.min(25_000, Math.max(500, params.radiusMeters ?? 2500));
  const key = `overpass-v4:${lat.toFixed(4)}:${lng.toFixed(4)}:${radiusMeters}:${category}`;
  type OverpassElement = {
    id: number;
    type: "node" | "way" | "relation";
    lat?: number;
    lon?: number;
    center?: { lat: number; lon: number };
    tags?: Record<string, string>;
  };
  try {
    const result = await cacheManager.getOrFetch({
      key,
      providerId: "osm-overpass",
      ttlSeconds: 1800,
      fetcher: async () => {
        const categoryTags = category === "all"
          ? [...osmTags.tourism, ...osmTags.amenity, ...osmTags.hotels, ...osmTags.daily_essentials]
          : osmTags[category];
        const isEmergencyCat = ["hospital", "police", "ambulance", "fire_rescue", "safety"].includes(category);
        const query = `[out:json][timeout:${isEmergencyCat ? 8 : 5}];(${categoryTags.map((tag) =>
          isEmergencyCat
            ? `nwr${tag}(around:${radiusMeters},${lat},${lng});`
            : `nwr["name"]${tag}(around:${radiusMeters},${lat},${lng});`
        ).join("")});out center qt 180;`;
        let records: OsmPoiRecord[];
        let source: string;
        try {
          const mirrors = [
            { url: "https://overpass-api.de/api/interpreter", timeoutMs: isEmergencyCat ? 6000 : 4800 },
            { url: "https://overpass.kumi.systems/api/interpreter", timeoutMs: 4500 },
          ];
          let payload: { elements?: OverpassElement[]; remark?: string } | null = null;
          for (const mirror of mirrors) {
            try {
              const response = await fetch(mirror.url, {
                method: "POST",
                body: new URLSearchParams({ data: query }),
                signal: AbortSignal.timeout(mirror.timeoutMs),
                headers: { "User-Agent": "GeoVista-AI-Digital-Twin/1.0 (https://geovista.ai)" },
              });
              if (!response.ok) continue;
              const json = (await response.json()) as { elements?: OverpassElement[]; remark?: string };
              if (Array.isArray(json.elements) && !json.remark) {
                payload = json;
                break;
              }
            } catch {
              // Try next mirror
            }
          }
          if (!payload?.elements) throw new Error("Incomplete Overpass response");
          records = payload.elements.flatMap((element) => {
            const tags = element.tags ?? {};
            const name = tags.name?.trim() || tags["name:en"]?.trim() || tags.official_name?.trim() ||
              (isEmergencyCat ? (tags.amenity === "police" ? "Police Station" : tags.amenity === "hospital" ? "Hospital" : tags.amenity === "fire_station" ? "Fire Station" : undefined) : undefined);
            const elLat = element.lat ?? element.center?.lat;
            const elLng = element.lon ?? element.center?.lon;
            if (!name || elLat === undefined || elLng === undefined || !finitePosition(elLat, elLng)) return [];
            const rawCategory = tags.public_transport || tags.railway || tags.highway || tags.tourism ||
              tags.amenity || tags.emergency || tags.healthcare || tags.historic || tags.leisure || tags.shop || "place";
            return [{
              id: `osm-${element.type}-${element.id}`,
              name,
              category: rawCategory.replaceAll("_", " "),
              group: classifyOsmPoiGroup(tags),
              lat: elLat,
              lng: elLng,
              tags,
              source: "OpenStreetMap via Overpass",
            }];
          });
          source = "OpenStreetMap via Overpass";
        } catch {
          records = await fetchPhotonBoundedPOIs(lat, lng, radiusMeters, category);
          source = "OpenStreetMap via Photon";
        }
        const filtered = records
          .filter((place) => matchesOsmCategory(place, category))
          .filter((place) => !isEmergencyCat || !isExcludedEmergencyFeature(place.name, place.tags));
        const deduped = isEmergencyCat ? deduplicateFacilities(filtered) : filtered;
        return {
          source,
          records: deduped
            .map((place) => ({ place, distance: haversineDistanceKm(lat, lng, place.lat, place.lng) }))
            .filter(({ distance }) => distance * 1000 <= radiusMeters)
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 40)
            .map(({ place }) => place),
        };
      },
    });
    return {
      records: result.data.records,
      coverage: {
        state: "available",
        source: result.data.source,
        fetchedAt: result.fetchedAt,
        freshness: result.cacheHit ? "cached" : result.freshness === "live" ? "recent" : result.freshness,
      },
    };
  } catch {
    return { records: [], coverage: { state: "unavailable", source: "OpenStreetMap", fetchedAt: null, freshness: "unavailable" } };
  }
}

export async function fetchOverpassNearbyPOIs(params: Parameters<typeof fetchNearbyPoiBundle>[0]): Promise<OsmPoiRecord[]> {
  return (await fetchNearbyPoiBundle(params)).records;
}
