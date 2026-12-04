import { contactsFor } from "@/lib/emergency";
import { procureLiveEmergencyContacts } from "@/lib/providers/emergency-live";
import { enrichFacilityContacts, searchOSMContactTags } from "@/lib/providers/emergency-enrichment";
import {
  discoverAccommodations,
  discoverActivitiesAndTransport,
  discoverIconicPlaces,
  discoverRestaurants,
  generateTravelItinerary,
  prepareHotelBookingSummary,
} from "@/lib/travel/discovery";
import {
  discoverAnimalRescueServices,
  triageAnimalRescueIncident,
} from "@/lib/safety/animal-rescue";
import { z } from "zod";
import { getDb } from "@/lib/db/database";
import { pgFindNearbyDestinations } from "@/lib/db/postgres";
import {
  fetchOverpassNearbyPOIs,
  reverseGeocodeArea,
  searchGlobalPlaces,
  type OverpassCategory,
} from "@/lib/providers/geocoding";
import { computeRoute } from "@/lib/providers/routing";
import { getTrafficIntelligence } from "@/lib/providers/traffic";
import { getLiveWeather } from "@/lib/providers/weather";
import type {
  AgentToolExecution,
  DataFreshnessStatus,
  DestinationRecord,
  MapUIAction,
  OsmPoiRecord,
  RouteResult,
} from "@/lib/types/geo";
import { destinationAliases } from "@/lib/destination-names";
import { haversineDistanceKm } from "@/lib/utils";

import type { AgentProgress } from "@/lib/ai/chat-stream";

export interface ToolRuntimeContext {
  signal?: AbortSignal;
  onProgress?: (event: AgentProgress) => void;
  layerChange?: { layer: string; enabled: boolean };
  citySlug: string;
  viewportName?: string;
  userPosition?: { lat: number; lng: number };
  tripDestination?: { name: string; lat: number; lng: number };
  viewportCoords?: { lat: number; lng: number };
  simulateTraffic: boolean;
  collectedDestinations: DestinationRecord[];
  collectedActions: MapUIAction[];
  activeRoute: RouteResult | null;
  resolvedPlaceHint?: { name: string; slug?: string; lat: number; lng: number };
}

export interface ToolDefinition {
  name: string;
  description: string;
  jsonSchema: {
    type: "object";
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required: string[];
  };
  inputSchema: z.ZodTypeAny;
  execute: (
    rawArgs: unknown,
    ctx: ToolRuntimeContext
  ) => Promise<{
    data: unknown;
    summary: string;
    source: string;
    freshness: DataFreshnessStatus;
  }>;
}

function resolvePlaceCoords(nameOrSlug: string, fallbackCitySlug: string): {
  name: string;
  lat: number;
  lng: number;
  dest?: DestinationRecord;
} | null {
  const db = getDb();
  const exact = db.getDestinationBySlugOrId(nameOrSlug);
  if (exact) {
    return { name: exact.name, lat: exact.lat, lng: exact.lng, dest: exact };
  }
  const matches = db.searchDestinations(nameOrSlug, fallbackCitySlug);
  if (matches[0]) {
    return { name: matches[0].name, lat: matches[0].lat, lng: matches[0].lng, dest: matches[0] };
  }
  const globalMatches = db.searchDestinations(nameOrSlug);
  if (globalMatches[0]) {
    return {
      name: globalMatches[0].name,
      lat: globalMatches[0].lat,
      lng: globalMatches[0].lng,
      dest: globalMatches[0],
    };
  }
  const city = db.getHierarchyNodeBySlug(nameOrSlug);
  if (city) {
    return { name: city.name, lat: city.center[1], lng: city.center[0] };
  }
  return null;
}

async function resolveAnyPlaceCoords(
  nameOrSlug: string | undefined,
  ctx: ToolRuntimeContext,
  allowViewportFallback = true
): Promise<{
  name: string;
  lat: number;
  lng: number;
  dest?: DestinationRecord;
} | null> {
  const cleaned = nameOrSlug?.trim();
  if (!cleaned || /^(this area|current area|here|current location)$/i.test(cleaned)) {
    if (ctx.viewportCoords) {
      return {
        name: ctx.viewportName || ctx.citySlug,
        lat: ctx.viewportCoords.lat,
        lng: ctx.viewportCoords.lng,
      };
    }
  }

  if (cleaned) {
    const localHit = resolvePlaceCoords(cleaned, ctx.citySlug);
    if (localHit) return localHit;

    const search = await searchGlobalPlaces(cleaned).catch(() => null);
    const globalHit = search?.globalPlaces[0];
    if (globalHit) {
      return {
        name: globalHit.name,
        lat: globalHit.lat,
        lng: globalHit.lng,
      };
    }
  }

  if (allowViewportFallback && ctx.viewportCoords) {
    return {
      name: ctx.viewportName || ctx.citySlug,
      lat: ctx.viewportCoords.lat,
      lng: ctx.viewportCoords.lng,
    };
  }

  return allowViewportFallback ? resolvePlaceCoords(ctx.citySlug, ctx.citySlug) : null;
}

const COPILOT_LAYERS = ["traffic", "trafficIncidents", "terrain3d", "buildings3d", "landmarks3d", "showRestaurants", "showHotels", "showAttractions", "showMarkets"] as const;
const locationSchema = z.object({ locationName: z.string().trim().min(1).max(160).optional() });
const locationParameters = {
  type: "object" as const,
  properties: { locationName: { type: "string", description: "Place name or slug. Omit for the current map area." } },
  required: [],
};

export const AI_TOOLS: Record<string, ToolDefinition> = {
  getVerifiedEmergencyContacts: {
    name: "getVerifiedEmergencyContacts",
    description: "Look up published emergency contacts for the selected map point from live public/government registries and verified directory records. Never invent a contact or imply dispatch.",
    jsonSchema: {type:"object",properties:{},required:[]},
    inputSchema:z.object({}).strict(),
    execute:async(raw,ctx)=>{
      AI_TOOLS.getVerifiedEmergencyContacts.inputSchema.parse(raw);
      const cityCenter = getDb().getHierarchyNodeBySlug(ctx.citySlug)?.center;
      const point = ctx.resolvedPlaceHint ?? ctx.viewportCoords ?? (cityCenter ? { lat: cityCenter[1], lng: cityCenter[0] } : null);
      const area=point ? await reverseGeocodeArea(point.lat,point.lng) : null;
      const live=area ? await procureLiveEmergencyContacts(area) : null;
      const contacts=live?.contacts.length ? live.contacts : area ? contactsFor(area) : [];
      return {data:{area:area?.displayName,contacts,sources:live?.sources ?? []},summary:contacts.length+" verified contacts",source:live?.sources.join(", ") || "GeoVista official-source directory",freshness:live?.freshness ?? (contacts.length?"cached":"unavailable")};
    }
  },
  resolveJurisdiction: {
    name: "resolveJurisdiction",
    description: "Resolve coordinates into Country -> State -> District -> City -> Local jurisdiction for emergency contact discovery.",
    jsonSchema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
      },
      required: ["lat", "lng"],
    },
    inputSchema: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
    execute: async (raw) => {
      const { lat, lng } = AI_TOOLS.resolveJurisdiction.inputSchema.parse(raw) as { lat: number; lng: number };
      const area = await reverseGeocodeArea(lat, lng);
      return {
        data: area ? {
          countryCode: area.countryCode,
          state: area.state,
          district: area.district,
          city: area.city,
          local: area.name,
          displayName: area.displayName,
        } : null,
        summary: area ? `Jurisdiction: ${area.displayName} (${area.countryCode ?? "unknown"})` : "Jurisdiction unavailable.",
        source: area?.source ?? "OpenStreetMap Nominatim",
        freshness: area ? "live" : "unavailable",
      };
    },
  },
  searchOSMContactTags: {
    name: "searchOSMContactTags",
    description: "Retrieve full OpenStreetMap tags (phone, contact:phone, website, opening_hours, operator, emergency) via Overpass API for a facility.",
    jsonSchema: {
      type: "object",
      properties: {
        facilityId: { type: "string", description: "OSM identifier (e.g. osm-N-12345)" },
        name: { type: "string", description: "Facility name" },
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
      },
      required: ["facilityId", "name", "lat", "lng"],
    },
    inputSchema: z.object({
      facilityId: z.string().trim().min(1).max(160),
      name: z.string().trim().min(1).max(200),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    }),
    execute: async (raw) => {
      const args = AI_TOOLS.searchOSMContactTags.inputSchema.parse(raw) as { facilityId: string; name: string; lat: number; lng: number };
      const res = await searchOSMContactTags(args);
      return {
        data: res,
        summary: Object.keys(res.tags).length ? `Retrieved ${Object.keys(res.tags).length} OSM tags (${res.matchedBy}).` : "No OSM contact tags found.",
        source: "OpenStreetMap Overpass API",
        freshness: Object.keys(res.tags).length ? "live" : "unavailable",
      };
    },
  },
  enrichFacilityContacts: {
    name: "enrichFacilityContacts",
    description: "Run multi-provider contact enrichment (Overpass OSM, Official Govt Portals, Google Places New when configured, Facility Website) for a specific hospital, police station, or emergency facility. Never fabricates numbers.",
    jsonSchema: {
      type: "object",
      properties: {
        facilityId: { type: "string", description: "Facility ID" },
        name: { type: "string", description: "Facility name" },
        lat: { type: "number", description: "Latitude" },
        lng: { type: "number", description: "Longitude" },
      },
      required: ["facilityId", "name", "lat", "lng"],
    },
    inputSchema: z.object({
      facilityId: z.string().trim().min(1).max(160),
      name: z.string().trim().min(1).max(200),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    }),
    execute: async (raw) => {
      const args = AI_TOOLS.enrichFacilityContacts.inputSchema.parse(raw) as { facilityId: string; name: string; lat: number; lng: number };
      const enriched = await enrichFacilityContacts(args);
      return {
        data: enriched,
        summary: enriched.primaryContact
          ? `${enriched.facilityName}: ${enriched.primaryContact.phoneNumber} (${enriched.primaryContact.verificationStatus}, ${enriched.primaryContact.sourceProvider})`
          : `${enriched.facilityName}: Direct telephone number unavailable across checked providers.`,
        source: enriched.providersChecked.join(", "),
        freshness: enriched.freshness,
      };
    },
  },
  reverse_geocode: {
    name: "reverse_geocode",
    description: "Resolve the current viewport or coordinates into a sourced neighbourhood, city, state, and country.",
    jsonSchema: {
      type: "object",
      properties: {
        lat: { type: "number", description: "Latitude in degrees, optional for the active viewport" },
        lng: { type: "number", description: "Longitude in degrees, optional for the active viewport" },
      },
      required: [],
    },
    inputSchema: z.object({ lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() })
      .refine(({ lat, lng }) => (lat === undefined) === (lng === undefined)),
    execute: async (raw, ctx) => {
      const { lat, lng } = AI_TOOLS.reverse_geocode.inputSchema.parse(raw) as { lat?: number; lng?: number };
      const point = lat !== undefined && lng !== undefined ? { lat, lng } : ctx.viewportCoords;
      const area = point && await reverseGeocodeArea(point.lat, point.lng);
      return {
        data: area ?? null,
        summary: area ? `Mapped area: ${area.displayName}.` : "No geocoder result for the current map area.",
        source: area?.source ?? "OpenStreetMap geocoder",
        freshness: area ? "cached" : "unavailable",
      };
    },
  },
  get_local_names: {
    name: "get_local_names",
    description: "Look up documented local names for a named landmark or the current area. Never infer undocumented aliases.",
    jsonSchema: locationParameters,
    inputSchema: locationSchema,
    execute: async (raw, ctx) => {
      const { locationName } = locationSchema.parse(raw);
      const place = await resolveAnyPlaceCoords(locationName, ctx, !locationName);
      if (place?.dest) {
        const alias = destinationAliases(place.dest.id)[0] ?? null;
        const name = place.dest.name.split(" (")[0];
        const label = alias ? `${name} (${alias})` : place.dest.name;
        return {
          data: { label, alias },
          summary: alias ? `${name} is also documented as ${alias}.` : `The records identify this place as ${label}. No separate local alias is documented.`,
          source: "GeoVista curated place records",
          freshness: "cached",
        };
      }
      const area = place && await reverseGeocodeArea(place.lat, place.lng);
      return {
        data: area ? { name: area.name, address: area.displayName } : null,
        summary: area ? `OpenStreetMap records this area as ${area.displayName}. No separate local alias is available.` : "A sourced local name is unavailable for this place.",
        source: area?.source ?? "OpenStreetMap geocoder",
        freshness: area ? "cached" : "unavailable",
      };
    },
  },
  fly_to_location: {
    name: "fly_to_location",
    description: "Move the map to a named location and synchronize the active area.",
    jsonSchema: { ...locationParameters, required: ["locationName"] },
    inputSchema: locationSchema.required(),
    execute: async (raw, ctx) => {
      const { locationName } = locationSchema.required().parse(raw);
      const place = await resolveAnyPlaceCoords(locationName, ctx, false);
      if (place) {
        ctx.collectedActions.push({
          type: "flyTo",
          payload: { lat: place.lat, lng: place.lng, name: place.name, zoom: 15, pitch: 60, syncIntelligence: true },
        });
        if (place.dest) ctx.collectedDestinations.push(place.dest);
      }
      return {
        data: place,
        summary: place ? `Moving the map to ${place.name}.` : "The named location could not be found.",
        source: "GeoVista geocoding",
        freshness: place ? "cached" : "unavailable",
      };
    },
  },
  highlight_place: {
    name: "highlight_place",
    description: "Highlight a curated landmark marker by its known name.",
    jsonSchema: { ...locationParameters, required: ["locationName"] },
    inputSchema: locationSchema.required(),
    execute: async (raw, ctx) => {
      const { locationName } = locationSchema.required().parse(raw);
      const destination = resolvePlaceCoords(locationName, ctx.citySlug)?.dest;
      if (destination) {
        ctx.collectedDestinations.push(destination);
        ctx.collectedActions.push({ type: "highlightMarkers", payload: { ids: [destination.id] } });
      }
      return {
        data: destination ?? null,
        summary: destination ? `Highlighted ${destination.name}.` : "There is no matching curated marker to highlight.",
        source: "GeoVista Spatial DB",
        freshness: destination ? "cached" : "unavailable",
      };
    },
  },
  toggle_map_layer: {
    name: "toggle_map_layer",
    description: "Set the visibility of an allowed map layer. Requires explicit user intent to switch it on or off.",
    jsonSchema: {
      type: "object", required: ["layer", "enabled"],
      properties: {
        layer: { type: "string", description: "Supported layer ID", enum: [...COPILOT_LAYERS] },
        enabled: { type: "boolean", description: "Whether to show the layer" },
      },
    },
    inputSchema: z.object({ layer: z.enum(COPILOT_LAYERS), enabled: z.boolean() }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.toggle_map_layer.inputSchema.parse(raw) as { layer: string; enabled: boolean };
      if (ctx.layerChange?.layer !== args.layer || ctx.layerChange.enabled !== args.enabled) {
        return { data: null, summary: "No matching layer change was requested.", source: "GeoVista map settings", freshness: "unavailable" };
      }
      ctx.collectedActions.push({ type: "toggleLayer", payload: { layer: args.layer, value: args.enabled } });
      return { data: args, summary: `Map layer ${args.layer} ${args.enabled ? "enabled" : "disabled"}.`, source: "GeoVista map settings", freshness: "live" };
    },
  },
  compare_routes: {
    name: "compare_routes",
    description: "Calculate and compare available route alternatives with provider-sourced duration and distance.",
    jsonSchema: {
      type: "object", required: ["origin", "destination"],
      properties: {
        origin: { type: "string", description: "Named start or my location" },
        destination: { type: "string", description: "Named destination" },
      },
    },
    inputSchema: z.object({ origin: z.string().trim().min(1).max(160), destination: z.string().trim().min(1).max(160) }),
    execute: async (raw, ctx) => AI_TOOLS.get_route.execute(AI_TOOLS.compare_routes.inputSchema.parse(raw), ctx),
  },
  get_official_advisories: {
    name: "get_official_advisories",
    description: "Get stored official advisories with cited issuers and dates. A missing result does not establish current safety.",
    jsonSchema: {
      type: "object",
      properties: { citySlug: { type: "string", description: "Optional city slug. Defaults to the active map city." } },
      required: [],
    },
    inputSchema: z.object({ citySlug: z.string().min(1).max(80).optional() }),
    execute: async (raw, ctx) => {
      const { citySlug } = AI_TOOLS.get_official_advisories.inputSchema.parse(raw) as { citySlug?: string };
      const records = getDb().getActiveAdvisories(citySlug ?? ctx.citySlug).slice(0, 6);
      return {
        data: records,
        summary: records.length
          ? records.map((record) => `${record.title}. ${record.summary} [${record.source}](${record.sourceUrl}) issued ${record.issuedAt.slice(0, 10)}.`).join("\n")
          : "No current advisory is available from the configured records. Consult official local sources for updates.",
        source: "GeoVista stored public advisories",
        freshness: records.length ? "cached" : "unavailable",
      };
    },
  },
  search_destinations: {
    name: "search_destinations",
    description:
      "Search real geographical destinations, landmarks, lakes, gardens, or global cities matching a query.",
    jsonSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Place name, keyword, or landmark query" },
        citySlug: { type: "string", description: "Optional city slug filter (e.g. srinagar)" },
      },
      required: ["query"],
    },
    inputSchema: z.object({
      query: z.string().min(1),
      citySlug: z.string().optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.search_destinations.inputSchema.parse(raw) as {
        query: string;
        citySlug?: string;
      };
      const res = await searchGlobalPlaces(args.query, args.citySlug);
      ctx.collectedDestinations.push(...res.localDestinations.slice(0, 5));
      if (res.localDestinations[0]) {
        const top = res.localDestinations[0];
        ctx.collectedActions.push({
          type: "flyTo",
          payload: { lng: top.lng, lat: top.lat, zoom: 14.5, pitch: 62, name: top.name },
        });
      } else if (res.globalPlaces[0]) {
        const g = res.globalPlaces[0];
        ctx.collectedActions.push({
          type: "flyTo",
          payload: { lng: g.lng, lat: g.lat, zoom: 13.0, pitch: 55, name: g.name },
        });
      }
      return {
        data: res,
        summary: `Found ${res.localDestinations.length} curated digital-twin destinations and ${res.globalPlaces.length} global OSM places.`,
        source: res.source,
        freshness: "live",
      };
    },
  },

  find_nearby_places: {
    name: "find_nearby_places",
    description:
      "Find nearby hotels, daily-life commuter & essential places (transit stations, hospitals, pharmacies, fuel, ATMs, supermarkets), restaurants, markets, or attractions around ANY location globally.",
    jsonSchema: {
      type: "object",
      properties: {
        locationName: { type: "string", description: "Any location name globally (city, district, landmark, or 'this area')" },
        radiusKm: { type: "number", description: "Search radius in km (default 4)" },
        category: {
          type: "string",
          description: "Filter: all, hotels, daily_essentials (transit/medical/fuel/ATM/supermarket), amenity (restaurants/cafes), markets, or tourism",
          enum: ["all", "hotels", "daily_essentials", "amenity", "markets", "tourism"],
        },
      },
      required: ["locationName"],
    },
    inputSchema: z.object({
      locationName: z.string().min(1),
      radiusKm: z.number().min(0.5).max(50).default(4),
      category: z
        .enum(["all", "hotels", "daily_essentials", "amenity", "markets", "tourism"])
        .default("all"),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.find_nearby_places.inputSchema.parse(raw) as {
        locationName: string;
        radiusKm: number;
        category: OverpassCategory;
      };
      const anchor = await resolveAnyPlaceCoords(args.locationName, ctx);
      if (!anchor) {
        return {
          data: { location: args.locationName, places: [] },
          summary: `Could not resolve "${args.locationName}" to a map location. Try a clearer place name.`,
          source: "geocoding",
          freshness: "unavailable" as const,
        };
      }
      ctx.resolvedPlaceHint = { name: anchor.name, lat: anchor.lat, lng: anchor.lng };

      const localNearby =
        (await pgFindNearbyDestinations(anchor.lat, anchor.lng, args.radiusKm, 8)) ??
        getDb().findNearbyDestinations(anchor.lat, anchor.lng, args.radiusKm, 8);
      const osmNearby = await fetchOverpassNearbyPOIs({
        lat: anchor.lat,
        lng: anchor.lng,
        radiusMeters: Math.min(4500, Math.round(args.radiusKm * 1000)),
        category: args.category,
      });
      ctx.collectedDestinations.push(...localNearby.slice(0, 5));
      ctx.collectedActions.push({
        type: "highlightMarkers",
        payload: { ids: localNearby.slice(0, 5).map((d) => d.id) },
      });
      if (args.category === "amenity") {
        ctx.collectedActions.push({
          type: "toggleLayer",
          payload: { layer: "showRestaurants", value: true },
        });
      }
      if (args.category === "hotels") {
        ctx.collectedActions.push({
          type: "toggleLayer",
          payload: { layer: "showHotels", value: true },
        });
      }
      ctx.collectedActions.push({
        type: "flyTo",
        payload: { lng: anchor.lng, lat: anchor.lat, zoom: 14.0, pitch: 58, name: anchor.name },
      });
      return {
        data: { anchor, localNearby, osmNearby },
        summary: `Located ${localNearby.length} digital-twin landmarks and ${osmNearby.length} live OpenStreetMap POIs (${args.category}) within ${args.radiusKm} km of ${anchor.name}.`,
        source: osmNearby.length > 0 ? "GeoVista Spatial DB + OSM Overpass" : "GeoVista Spatial DB",
        freshness: osmNearby.length > 0 ? "live" : "cached",
      };
    },
  },

  get_location_details: {
    name: "get_location_details",
    description:
      "Retrieve rich geospatial, historical, seasonal, elevation, and provenance details for a specific destination.",
    jsonSchema: {
      type: "object",
      properties: {
        locationName: { type: "string", description: "Destination name or slug" },
      },
      required: ["locationName"],
    },
    inputSchema: z.object({ locationName: z.string().min(1) }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_location_details.inputSchema.parse(raw) as { locationName: string };
      const resolved = resolvePlaceCoords(args.locationName, ctx.citySlug);
      if (!resolved?.dest) {
        return {
          data: { found: false, query: args.locationName },
          summary: `No curated digital-twin destination record found for '${args.locationName}'.`,
          source: "GeoVista Spatial DB",
          freshness: "unavailable",
        };
      }
      ctx.collectedDestinations.push(resolved.dest);
      ctx.collectedActions.push({
        type: "openPopup",
        payload: { destinationId: resolved.dest.id },
      });
      ctx.collectedActions.push({
        type: "flyTo",
        payload: {
          lng: resolved.dest.lng,
          lat: resolved.dest.lat,
          zoom: 15,
          pitch: 64,
          name: resolved.dest.name,
        },
      });
      return {
        data: resolved.dest,
        summary: `Retrieved verified details for ${resolved.dest.name} (${resolved.dest.elevationMeters} m ASL).`,
        source: resolved.dest.coordinateSource,
        freshness: "cached",
      };
    },
  },

  get_live_weather: {
    name: "get_live_weather",
    description:
      "Retrieve real-time current weather, temperature, wind, rainfall, snowfall, visibility, sunrise/sunset, and 5-day forecast.",
    jsonSchema: {
      type: "object",
      properties: {
        locationName: {
          type: "string",
          description: "Location or city name (e.g. Srinagar, Dal Lake, Gulmarg, Manali, Tokyo)",
        },
      },
      required: ["locationName"],
    },
    inputSchema: z.object({ locationName: z.string().min(1) }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_live_weather.inputSchema.parse(raw) as { locationName: string };
      const resolved = resolvePlaceCoords(args.locationName, ctx.citySlug);
      let lat = resolved?.lat;
      let lng = resolved?.lng;
      let label = resolved?.name ?? args.locationName;

      if (lat === undefined || lng === undefined) {
        const search = await searchGlobalPlaces(args.locationName);
        if (search.globalPlaces[0]) {
          lat = search.globalPlaces[0].lat;
          lng = search.globalPlaces[0].lng;
          label = search.globalPlaces[0].name;
        } else {
          const regionalCoords: Record<string, { name: string; lat: number; lng: number }> = {
            pahalgam: { name: "Pahalgam", lat: 34.0161, lng: 75.315 },
            sonamarg: { name: "Sonamarg", lat: 34.3033, lng: 75.2932 },
            gulmarg: { name: "Gulmarg", lat: 34.0484, lng: 74.3805 },
            leh: { name: "Leh", lat: 34.1526, lng: 77.5771 },
          };
          const qKey = args.locationName.trim().toLowerCase();
          const hit = Object.entries(regionalCoords).find(([k]) => qKey.includes(k))?.[1];
          if (hit) {
            lat = hit.lat;
            lng = hit.lng;
            label = hit.name;
          }
        }
      }

      if (lat === undefined || lng === undefined) {
        return {
          data: { location: args.locationName, weather: null },
          summary: `Could not resolve "${args.locationName}" for weather. Provide a clearer place or coordinates.`,
          source: "geocoding",
          freshness: "unavailable" as const,
        };
      }

      const weather = await getLiveWeather({
        lat,
        lng,
        citySlug: resolved?.dest?.citySlug ?? ctx.citySlug,
      });

      return {
        data: { location: label, weather },
        summary:
          weather.freshness === "unavailable"
            ? `Weather feed temporarily unavailable for ${label}.`
            : `${label}: ${weather.current.temperatureC}°C (${weather.current.conditionLabel}), wind ${weather.current.windSpeedKmh} km/h, rain ${weather.current.rainMm} mm, snow ${weather.current.snowfallCm} cm.`,
        source: weather.provider,
        freshness: weather.freshness,
      };
    },
  },

  get_traffic_conditions: {
    name: "get_traffic_conditions",
    description:
      "Check live road traffic speeds, congestion corridors, and delays around ANY city or named area globally, clearly distinguishing live HERE/TomTom probes from unavailable status.",
    jsonSchema: {
      type: "object",
      properties: {
        citySlug: { type: "string", description: "City slug such as srinagar" },
        locationName: { type: "string", description: "Optional city, neighborhood, or landmark name globally (e.g. Connaught Place New Delhi, Gulmarg, Lal Chowk)" },
      },
      required: [],
    },
    inputSchema: z.object({
      citySlug: z.string().optional(),
      locationName: z.string().optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_traffic_conditions.inputSchema.parse(raw) as {
        citySlug?: string;
        locationName?: string;
      };
      const anchor = args.locationName
        ? await resolveAnyPlaceCoords(args.locationName, ctx)
        : ctx.viewportCoords
          ? { name: ctx.viewportName || ctx.citySlug, lat: ctx.viewportCoords.lat, lng: ctx.viewportCoords.lng }
          : null;
      if (anchor && !ctx.resolvedPlaceHint) {
        ctx.resolvedPlaceHint = { name: anchor.name, lat: anchor.lat, lng: anchor.lng };
      }

      const traffic = await getTrafficIntelligence({
        citySlug: args.citySlug ?? ctx.citySlug,
        lat: anchor?.lat,
        lng: anchor?.lng,
        placeName: anchor?.name,
        simulate: ctx.simulateTraffic,
      });
      return {
        data: traffic,
        summary: `Traffic coverage for ${anchor?.name ?? ctx.citySlug}: ${traffic.coverageStatus} across ${traffic.corridors.length} corridors (${traffic.provider}).`,
        source: traffic.provider,
        freshness: traffic.freshness,
      };
    },
  },

  get_road_incidents: {
    name: "get_road_incidents",
    description: "Check verified road incidents, closures, or construction notices around any city or named location.",
    jsonSchema: {
      type: "object",
      properties: {
        citySlug: { type: "string", description: "City slug" },
        locationName: { type: "string", description: "Optional area or location name globally" },
      },
      required: [],
    },
    inputSchema: z.object({
      citySlug: z.string().optional(),
      locationName: z.string().optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_road_incidents.inputSchema.parse(raw) as {
        citySlug?: string;
        locationName?: string;
      };
      const slug = args.citySlug ?? ctx.citySlug;
      const anchor = args.locationName
        ? await resolveAnyPlaceCoords(args.locationName, ctx)
        : ctx.viewportCoords
          ? { name: ctx.viewportName || ctx.citySlug, lat: ctx.viewportCoords.lat, lng: ctx.viewportCoords.lng }
          : null;
      const traffic = await getTrafficIntelligence({
        citySlug: slug,
        lat: anchor?.lat,
        lng: anchor?.lng,
        placeName: anchor?.name,
        simulate: ctx.simulateTraffic,
      });
      const advisories = anchor ? [] : getDb().getActiveAdvisories(slug);
      return {
        data: { incidents: traffic.incidents, advisories, coverageStatus: traffic.coverageStatus },
        summary: `${traffic.incidents.length} road incidents (${traffic.coverageStatus}) and ${advisories.length} verified public advisories.`,
        source: traffic.provider,
        freshness: traffic.freshness,
      };
    },
  },

  analyze_area_intelligence: {
    name: "analyze_area_intelligence",
    description:
      "Run a full senior geospatial area briefing for ANY location on Earth: resolves coordinates, live weather, live road traffic & incidents, nearby hotels & stays, and high-frequency daily commuter/public places (transit stations, hospitals/pharmacies, fuel, ATMs, markets, popular eateries), and updates the 3D map viewport.",
    jsonSchema: {
      type: "object",
      properties: {
        locationName: {
          type: "string",
          description: "Target neighborhood, landmark, or city globally (or 'this area' for active viewport)",
        },
        radiusKm: {
          type: "number",
          description: "Radius in km (default 3.5)",
        },
      },
      required: ["locationName"],
    },
    inputSchema: z.object({
      locationName: z.string().min(1),
      radiusKm: z.number().min(0.5).max(25).default(3.5),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.analyze_area_intelligence.inputSchema.parse(raw) as {
        locationName: string;
        radiusKm: number;
      };
      const anchor = await resolveAnyPlaceCoords(args.locationName, ctx);
      if (!anchor) {
        return {
          data: { location: args.locationName },
          summary: `Could not resolve "${args.locationName}" for area intelligence. Try a clearer place name.`,
          source: "geocoding",
          freshness: "unavailable" as const,
        };
      }
      ctx.resolvedPlaceHint = {
        name: anchor.name,
        slug: anchor.dest?.slug,
        lat: anchor.lat,
        lng: anchor.lng,
      };
      if (anchor.dest) {
        ctx.collectedDestinations.push(anchor.dest);
      }

      const areaSlug = `area-${anchor.lat.toFixed(2)}-${anchor.lng.toFixed(2)}`;
      const radiusMeters = Math.min(4500, Math.round(args.radiusKm * 1000));

      const [weather, traffic, hotels, dailyEssentials, dining, localNearby] = await Promise.all([
        getLiveWeather({ lat: anchor.lat, lng: anchor.lng, citySlug: areaSlug }),
        getTrafficIntelligence({
          citySlug: anchor.dest?.citySlug ?? areaSlug,
          lat: anchor.lat,
          lng: anchor.lng,
          placeName: anchor.name,
          simulate: ctx.simulateTraffic,
        }),
        fetchOverpassNearbyPOIs({
          lat: anchor.lat,
          lng: anchor.lng,
          radiusMeters,
          category: "hotels",
        }),
        fetchOverpassNearbyPOIs({
          lat: anchor.lat,
          lng: anchor.lng,
          radiusMeters,
          category: "daily_essentials",
        }),
        fetchOverpassNearbyPOIs({
          lat: anchor.lat,
          lng: anchor.lng,
          radiusMeters: Math.min(2500, radiusMeters),
          category: "amenity",
        }),
        Promise.resolve(getDb().findNearbyDestinations(anchor.lat, anchor.lng, 10, 6)),
      ]);

      ctx.collectedDestinations.push(...localNearby.slice(0, 4));
      ctx.collectedActions.push(
        {
          type: "flyTo",
          payload: {
            lng: anchor.lng,
            lat: anchor.lat,
            zoom: 14.1,
            pitch: 60,
            name: anchor.name,
            syncIntelligence: true,
          },
        },
        { type: "toggleLayer", payload: { layer: "traffic", value: true } },
        { type: "toggleLayer", payload: { layer: "showHotels", value: true } },
        { type: "toggleLayer", payload: { layer: "showMarkets", value: true } }
      );

      const transitSpots = dailyEssentials.filter((p) => p.group === "transport");
      const medicalSpots = dailyEssentials.filter((p) => p.group === "emergency");
      const retailFinanceSpots = dailyEssentials.filter((p) => p.group === "market");

      return {
        data: {
          location: anchor,
          weather: {
            temperatureC: weather.current.temperatureC,
            condition: weather.current.conditionLabel,
            windSpeedKmh: weather.current.windSpeedKmh,
            rainMm: weather.current.rainMm,
            provider: weather.provider,
            freshness: weather.freshness,
            observedAt: weather.observedAt,
          },
          traffic: {
            provider: traffic.provider,
            coverageStatus: traffic.coverageStatus,
            freshness: traffic.freshness,
            explanation: traffic.explanation,
            corridors: traffic.corridors.slice(0, 8),
            incidents: traffic.incidents.slice(0, 5),
          },
          hotels: hotels.slice(0, 8).map((h: OsmPoiRecord) => ({
            name: h.name,
            category: h.category,
            lat: h.lat,
            lng: h.lng,
          })),
          dailyCommuterAndPublicHubs: {
            transitAndFuel: transitSpots.slice(0, 6).map((p) => ({ name: p.name, category: p.category })),
            medicalAndPharmacy: medicalSpots.slice(0, 5).map((p) => ({ name: p.name, category: p.category })),
            marketsAtmsSupermarkets: retailFinanceSpots.slice(0, 6).map((p) => ({ name: p.name, category: p.category })),
            popularCafesAndEateries: dining.slice(0, 6).map((p) => ({ name: p.name, category: p.category })),
          },
          curatedNearby: localNearby.slice(0, 4).map((d) => ({
            name: d.name,
            category: d.category,
            elevationMeters: d.elevationMeters,
          })),
        },
        summary: `Area intelligence for ${anchor.name}: traffic=${traffic.coverageStatus} (${traffic.corridors.length} corridors), ${hotels.length} hotels, ${dailyEssentials.length} daily essentials, ${dining.length} eateries.`,
        source: `${traffic.provider} + OpenStreetMap Overpass + ${weather.provider}`,
        freshness: traffic.freshness === "live" || hotels.length > 0 ? "live" : weather.freshness,
      };
    },
  },

  get_road_status: {
    name: "get_road_status",
    description: "Inspect status of a specific named road or bridge corridor (e.g. Boulevard Road, Residency Road, Abdullah Bridge).",
    jsonSchema: {
      type: "object",
      properties: {
        roadName: { type: "string", description: "Road or bridge name" },
      },
      required: ["roadName"],
    },
    inputSchema: z.object({ roadName: z.string().min(1) }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_road_status.inputSchema.parse(raw) as { roadName: string };
      const traffic = await getTrafficIntelligence({
        citySlug: ctx.citySlug,
        simulate: ctx.simulateTraffic,
      });
      const q = args.roadName.toLowerCase();
      const matched = traffic.corridors.filter((c) => c.name.toLowerCase().includes(q));
      return {
        data: {
          query: args.roadName,
          matched,
          coverageStatus: traffic.coverageStatus,
          explanation: traffic.explanation,
        },
        summary:
          matched.length > 0
            ? `${matched[0].name}: status=${matched[0].trafficLevel} (${matched[0].source}).`
            : `No monitored corridor named '${args.roadName}' found in current dataset.`,
        source: traffic.provider,
        freshness: traffic.freshness,
      };
    },
  },

  get_route: {
    name: "get_route",
    description:
      "Calculate driving time, traffic incidents, and available alternate routes between two places. Use my location for GPS or selected destination for the current map selection.",
    jsonSchema: {
      type: "object",
      properties: {
        origin: { type: "string", description: "Origin place name (e.g. Lal Chowk)" },
        destination: { type: "string", description: "Destination place name (e.g. Nishat Bagh)" },
      },
      required: ["origin", "destination"],
    },
    inputSchema: z.object({
      origin: z.string().min(1),
      destination: z.string().min(1),
      preferAlternative: z.boolean().optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_route.inputSchema.parse(raw) as {
        origin: string;
        destination: string;
        preferAlternative?: boolean;
      };
      const orig = /^(?:here|my location|current location)$/i.test(args.origin)
        ? ctx.userPosition && { name: "My location", ...ctx.userPosition, dest: undefined }
        : await resolveAnyPlaceCoords(args.origin, ctx, false);
      const dest = args.destination === "selected destination"
        ? ctx.tripDestination && { ...ctx.tripDestination, dest: undefined }
        : await resolveAnyPlaceCoords(args.destination, ctx, false);
      if (!orig || !dest) {
        return {
          data: null,
          summary: !orig && /^(?:here|my location|current location)$/i.test(args.origin)
            ? "Allow browser location access or tell me your starting place."
            : `I couldn't find ${!orig ? args.origin : args.destination}. Please include the city or select a place on the map.`,
          source: "GeoVista place resolution",
          freshness: "unavailable",
        };
      }

      const primary = await computeRoute({
        forceRefresh: true,
        originLat: orig.lat,
        originLng: orig.lng,
        originName: orig.name,
        destLat: dest.lat,
        destLng: dest.lng,
        destName: dest.name,
      });

      const { alternatives = [], ...fastest } = primary;
      const [alternate, ...remaining] = alternatives;
      const route = args.preferAlternative && alternate
        ? { ...alternate, alternatives: [fastest, ...remaining] }
        : primary;

      ctx.activeRoute = route;
      if (orig.dest) ctx.collectedDestinations.push(orig.dest);
      if (dest.dest) ctx.collectedDestinations.push(dest.dest);

      ctx.collectedActions.push({
        type: "showRoute",
        payload: { route },
      });

      return {
        data: route,
        summary: `Route ${orig.name} → ${dest.name}: ${route.distanceKm} km. ${route.note}`,
        source: route.source,
        freshness: route.freshness,
      };
    },
  },

  get_distance: {
    name: "get_distance",
    description: "Calculate straight-line geodesic distance and elevation delta between two destinations.",
    jsonSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Starting place name" },
        to: { type: "string", description: "Ending place name" },
      },
      required: ["from", "to"],
    },
    inputSchema: z.object({ from: z.string().min(1), to: z.string().min(1) }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_distance.inputSchema.parse(raw) as { from: string; to: string };
      const a = await resolveAnyPlaceCoords(args.from, ctx);
      const b = await resolveAnyPlaceCoords(args.to, ctx);
      if (!a || !b) {
        return {
          data: { error: "Could not resolve one or both places" },
          summary: `Unable to resolve coordinates for distance check (${args.from} to ${args.to}).`,
          source: "GeoVista Spatial DB",
          freshness: "unavailable",
        };
      }
      const km = haversineDistanceKm(a.lat, a.lng, b.lat, b.lng);
      return {
        data: { from: a, to: b, geodesicKm: km },
        summary: `Geodesic distance between ${a.name} and ${b.name} is ${km} km.`,
        source: "WGS84 Haversine Geometry",
        freshness: "live",
      };
    },
  },

  get_local_events: {
    name: "get_local_events",
    description: "Retrieve verified ongoing or upcoming local events and active public advisories (excluding expired events).",
    jsonSchema: {
      type: "object",
      properties: {
        citySlug: { type: "string", description: "City slug (default current city)" },
      },
      required: [],
    },
    inputSchema: z.object({ citySlug: z.string().optional() }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_local_events.inputSchema.parse(raw) as { citySlug?: string };
      const slug = args.citySlug ?? ctx.citySlug;
      const db = getDb();
      const events = db.getActiveEvents(slug);
      const advisories = db.getActiveAdvisories(slug);
      return {
        data: { events, advisories },
        summary: `Found ${events.length} active verified events and ${advisories.length} public advisories in ${slug}.`,
        source: "GeoVista Verified Events & Official Advisory Registry",
        freshness: "live",
      };
    },
  },

  get_popular_places: {
    name: "get_popular_places",
    description:
      "Retrieve top attractions separated honestly by platform search frequency, interactions, community ratings, and AI score (never conflating ratings with visitor counts).",
    jsonSchema: {
      type: "object",
      properties: {
        citySlug: { type: "string", description: "City slug" },
        limit: { type: "number", description: "Max items to return (default 5)" },
      },
      required: [],
    },
    inputSchema: z.object({
      citySlug: z.string().optional(),
      limit: z.number().int().min(1).max(15).default(5),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_popular_places.inputSchema.parse(raw) as {
        citySlug?: string;
        limit: number;
      };
      const slug = args.citySlug ?? ctx.citySlug;
      const items = getDb().getDestinationsByCity(slug).slice(0, args.limit);
      ctx.collectedDestinations.push(...items);
      ctx.collectedActions.push({
        type: "highlightMarkers",
        payload: { ids: items.map((d) => d.id) },
      });
      return {
        data: items.map((d) => ({
          name: d.name,
          category: d.category,
          district: d.districtName,
          popularity: d.popularity,
        })),
        summary: `Top ${items.length} places in ${slug} ranked by transparent search/interaction/AI signals.`,
        source: "GeoVista Popularity & Discovery Engine",
        freshness: "live",
      };
    },
  },

  get_travel_recommendations: {
    name: "get_travel_recommendations",
    description:
      "Recommend destinations based on live weather, season, user interest (winter, gardens, food, heritage, lake), and elevation.",
    jsonSchema: {
      type: "object",
      properties: {
        citySlug: { type: "string", description: "City slug" },
        interest: { type: "string", description: "Topic such as winter, food, heritage, lake, panoramic" },
      },
      required: [],
    },
    inputSchema: z.object({
      citySlug: z.string().optional(),
      interest: z.string().optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.get_travel_recommendations.inputSchema.parse(raw) as {
        citySlug?: string;
        interest?: string;
      };
      const slug = args.citySlug ?? ctx.citySlug;
      const db = getDb();
      const city = db.getHierarchyNodeBySlug(slug);
      const weather = await getLiveWeather({
        lat: city?.center[1] ?? 34.094,
        lng: city?.center[0] ?? 74.848,
        citySlug: slug,
      });
      const all = db.getDestinationsByCity(slug);
      const interest = (args.interest || "").toLowerCase();

      const scored = all
        .filter((d) => !d.slug.includes("tulip-garden") || new Date().getMonth() === 3) // Honest seasonal awareness
        .map((d) => {
          let bonus = 0;
          if (interest && (d.tags.some((t) => t.includes(interest)) || d.summary.toLowerCase().includes(interest))) {
            bonus += 0.25;
          }
          if (interest.includes("winter") && ["shrine", "landmark", "heritage", "restaurant", "viewpoint"].includes(d.category)) {
            bonus += 0.15;
          }
          return { dest: d, score: d.popularity.aiRecommendationScore + bonus };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((x) => x.dest);

      ctx.collectedDestinations.push(...scored);
      ctx.collectedActions.push({
        type: "highlightMarkers",
        payload: { ids: scored.map((d) => d.id) },
      });

      return {
        data: {
          weatherContext: `${weather.current.temperatureC}°C, ${weather.current.conditionLabel}`,
          recommendations: scored,
        },
        summary: `Generated ${scored.length} weather-aware recommendations for ${slug} (${weather.current.conditionLabel}).`,
        source: `GeoVista Recommender + ${weather.provider}`,
        freshness: weather.freshness,
      };
    },
  },

  create_itinerary: {
    name: "create_itinerary",
    description:
      "Generate a multi-day structured travel itinerary for Srinagar / Kashmir or any supported city with distance-clustered stops.",
    jsonSchema: {
      type: "object",
      properties: {
        citySlug: { type: "string", description: "City slug (e.g. srinagar)" },
        days: { type: "number", description: "Number of days (1 to 7)" },
        focus: { type: "string", description: "Optional focus (winter, heritage, family, alpine)" },
      },
      required: ["days"],
    },
    inputSchema: z.object({
      citySlug: z.string().optional(),
      days: z.number().int().min(1).max(7).default(3),
      focus: z.string().optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.create_itinerary.inputSchema.parse(raw) as {
        citySlug?: string;
        days: number;
        focus?: string;
      };
      const slug = args.citySlug ?? ctx.citySlug;
      const db = getDb();
      const destinations = db.getDestinationsByCity(slug);

      const dayPlans =
        slug === "srinagar"
          ? [
              {
                day: 1,
                theme: "Dal Lake Basin, Boulevard & Zabarwan Viewpoints",
                stops: ["dal-lake", "nehru-park-dal-lake", "shankaracharya-hill", "pari-mahal"],
                notes: "Morning shikara along Boulevard Road; afternoon ascent to Shankaracharya & sunset at Pari Mahal.",
              },
              {
                day: 2,
                theme: "Mughal Gardens, Foreshore & Old City Heritage",
                stops: ["nishat-bagh", "shalimar-bagh", "hazratbal-shrine", "jamia-masjid-srinagar", "lal-chowk"],
                notes: "Foreshore Mughal terrace circuit followed by Shahar-e-Khaas timber heritage and Residency Road dinner.",
              },
              {
                day: 3,
                theme: "Alpine Excursion & Jhelum Waterfront",
                stops: ["gulmarg", "jhelum-river", "residency-road-kashmiri-cuisine"],
                notes: "Day excursion to Gulmarg meadows/gondola (weather permitting) returning along Jhelum Zero Bridge.",
              },
              {
                day: 4,
                theme: "Nigeen Quiet Basin, Hari Parbat & Chashme Shahi",
                stops: ["nigeen-lake", "hari-parbat-fort", "chashme-shahi", "char-chinar-island"],
                notes: "Explore Koh-e-Maran fort ramparts and quiet Nigeen houseboat channels.",
              },
            ].slice(0, args.days)
          : Array.from({ length: args.days }, (_, idx) => {
              const slice = destinations.slice(idx * 2, idx * 2 + 3);
              return {
                day: idx + 1,
                theme: `Explore ${slug} Sector ${idx + 1}`,
                stops: slice.map((s) => s.slug),
                notes: slice.map((s) => s.name).join(" → ") || "Free exploration",
              };
            });

      const resolvedStops = dayPlans.flatMap((dp) =>
        dp.stops
          .map((s) => db.getDestinationBySlugOrId(s))
          .filter((d): d is DestinationRecord => Boolean(d))
      );
      ctx.collectedDestinations.push(...resolvedStops.slice(0, 6));
      ctx.collectedActions.push({
        type: "highlightMarkers",
        payload: { ids: resolvedStops.map((d) => d.id) },
      });

      return {
        data: {
          title: `${args.days}-Day ${slug.toUpperCase()} Digital Twin Itinerary`,
          days: dayPlans,
          focus: args.focus ?? "Balanced geospatial loop",
        },
        summary: `Built a ${args.days}-day geospatial itinerary across ${resolvedStops.length} verified stops in ${slug}.`,
        source: "GeoVista Autonomous Itinerary Planner",
        freshness: "live",
      };
    },
  },

  discover_iconic_places: {
    name: "discover_iconic_places",
    description:
      "Discover iconic landmarks, gardens, museums, viewpoints, religious sites, hidden gems, and seasonal attractions with verified metadata.",
    jsonSchema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Place or city name (e.g. Dal Lake, Srinagar)" },
        theme: { type: "string", description: "Optional filter (garden, heritage, mountain, lake, family, adventure, museum)" },
        radiusKm: { type: "number", description: "Search radius in km (default 8)" },
      },
      required: [],
    },
    inputSchema: z.object({
      destination: z.string().max(120).optional(),
      theme: z.string().max(80).optional(),
      radiusKm: z.number().min(1).max(25).optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.discover_iconic_places.inputSchema.parse(raw) as {
        destination?: string;
        theme?: string;
        radiusKm?: number;
      };
      const res = await discoverIconicPlaces({
        destination: args.destination,
        citySlug: ctx.citySlug,
        theme: args.theme,
        radiusKm: args.radiusKm,
      });
      ctx.collectedActions.push({
        type: "flyTo",
        payload: { lng: res.anchor.lng, lat: res.anchor.lat, zoom: 13.5, pitch: 58, name: res.anchor.name, syncIntelligence: false },
      });
      return {
        data: res,
        summary: `Discovered ${res.places.length} iconic places near ${res.anchor.name}.`,
        source: "GeoVista Digital Twin + OpenStreetMap",
        freshness: "live",
      };
    },
  },

  discover_accommodations: {
    name: "discover_accommodations",
    description:
      "Search verified local hotels, houseboats, resorts, homestays, and guesthouses with transparent Mode B referral links and honest tariff disclaimers (never fabricates live pricing).",
    jsonSchema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Area or landmark (e.g. Dal Lake)" },
        category: { type: "string", description: "Stay category filter", enum: ["all", "hotel", "resort", "houseboat", "homestay", "guesthouse", "hostel"] },
        maxBudgetInr: { type: "number", description: "Maximum nightly budget in INR" },
        adults: { type: "number", description: "Number of adults" },
        checkIn: { type: "string", description: "Check-in YYYY-MM-DD" },
        checkOut: { type: "string", description: "Check-out YYYY-MM-DD" },
        amenities: { type: "string", description: "Comma-separated preferred amenities (e.g. parking, heating, wifi)" },
      },
      required: [],
    },
    inputSchema: z.object({
      destination: z.string().max(120).optional(),
      category: z.enum(["all", "hotel", "resort", "houseboat", "homestay", "guesthouse", "hostel"]).optional(),
      maxBudgetInr: z.number().min(300).max(200_000).optional(),
      adults: z.number().int().min(1).max(12).optional(),
      checkIn: z.string().max(32).optional(),
      checkOut: z.string().max(32).optional(),
      amenities: z.union([z.array(z.string().max(40)), z.string().max(200)]).optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.discover_accommodations.inputSchema.parse(raw) as {
        destination?: string;
        category?: "all" | "hotel" | "resort" | "houseboat" | "homestay" | "guesthouse" | "hostel";
        maxBudgetInr?: number;
        adults?: number;
        checkIn?: string;
        checkOut?: string;
        amenities?: string[] | string;
      };
      const normalizedAmenities = Array.isArray(args.amenities)
        ? args.amenities
        : typeof args.amenities === "string"
          ? args.amenities.split(",").map((s) => s.trim()).filter(Boolean)
          : undefined;
      const res = await discoverAccommodations({ ...args, amenities: normalizedAmenities, citySlug: ctx.citySlug });
      ctx.collectedActions.push({ type: "toggleLayer", payload: { layer: "showHotels", value: true } });
      return {
        data: res,
        summary: `Found ${res.hotels.length} accommodation listings near ${res.anchor.name} (Mode B official/partner referral fallback).`,
        source: "OpenStreetMap + GeoVista Hospitality Index",
        freshness: res.hotels.length > 0 ? "live" : "cached",
      };
    },
  },

  prepare_booking_summary: {
    name: "prepare_booking_summary",
    description:
      "Prepare an explicit human-approval hotel/stay booking summary with idempotency protection. Never submits payment or fabricates booking confirmation codes.",
    jsonSchema: {
      type: "object",
      properties: {
        propertyName: { type: "string", description: "Hotel or houseboat name" },
        roomCategory: { type: "string", description: "Requested room category" },
        checkIn: { type: "string", description: "Check-in date (YYYY-MM-DD)" },
        checkOut: { type: "string", description: "Check-out date (YYYY-MM-DD)" },
        adults: { type: "number", description: "Number of adults" },
        rooms: { type: "number", description: "Number of rooms" },
        estimatedNightlyInr: { type: "number", description: "Estimated nightly tariff in INR" },
      },
      required: ["propertyName"],
    },
    inputSchema: z.object({
      propertyName: z.string().min(2).max(160),
      roomCategory: z.string().max(120).optional(),
      checkIn: z.string().max(32).optional(),
      checkOut: z.string().max(32).optional(),
      adults: z.number().int().min(1).max(12).optional(),
      rooms: z.number().int().min(1).max(6).optional(),
      estimatedNightlyInr: z.number().min(0).max(200_000).optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.prepare_booking_summary.inputSchema.parse(raw) as {
        propertyName: string;
        roomCategory?: string;
        checkIn?: string;
        checkOut?: string;
        adults?: number;
        rooms?: number;
        estimatedNightlyInr?: number;
      };
      const today = new Date();
      const tomorrow = new Date(today.getTime() + 86_400_000);
      const twoDays = new Date(today.getTime() + 2 * 86_400_000);
      const outcome = prepareHotelBookingSummary({
        citySlug: ctx.citySlug,
        propertyName: args.propertyName,
        roomCategory: args.roomCategory,
        checkIn: args.checkIn ?? tomorrow.toISOString().slice(0, 10),
        checkOut: args.checkOut ?? twoDays.toISOString().slice(0, 10),
        adults: args.adults ?? 2,
        rooms: args.rooms ?? 1,
        estimatedNightlyInr: args.estimatedNightlyInr ?? null,
      });
      return {
        data: outcome,
        summary: outcome.summaryText,
        source: "GeoVista Booking Approval Ledger (Mode B Referral)",
        freshness: "live",
      };
    },
  },

  discover_restaurants: {
    name: "discover_restaurants",
    description:
      "Discover verified nearby restaurants, cafes, bakeries, street food, and regional Kashmiri culinary specialties (Wazwan, Kahwa, Noon Chai) without inventing table availability.",
    jsonSchema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Area name or city" },
        cuisineOrSpecialty: { type: "string", description: "Optional cuisine filter e.g. Wazwan, vegetarian, cafe" },
      },
      required: [],
    },
    inputSchema: z.object({
      destination: z.string().max(120).optional(),
      cuisineOrSpecialty: z.string().max(80).optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.discover_restaurants.inputSchema.parse(raw) as {
        destination?: string;
        cuisineOrSpecialty?: string;
      };
      const res = await discoverRestaurants({ ...args, citySlug: ctx.citySlug });
      ctx.collectedActions.push({ type: "toggleLayer", payload: { layer: "showRestaurants", value: true } });
      return {
        data: res,
        summary: `Discovered ${res.restaurants.length} food & dining venues near ${res.anchor.name}.`,
        source: "OpenStreetMap + Regional Culinary Registry",
        freshness: res.restaurants.length > 0 ? "live" : "cached",
      };
    },
  },

  discover_activities_transport: {
    name: "discover_activities_transport",
    description:
      "Discover local tours, Shikara ghats, Gulmarg Gondola, Mughal garden circuits, and public transport stands with weather suitability & safety advisories.",
    jsonSchema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Area or city name for tours and transport" },
      },
      required: [],
    },
    inputSchema: z.object({ destination: z.string().max(120).optional() }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.discover_activities_transport.inputSchema.parse(raw) as { destination?: string };
      const res = await discoverActivitiesAndTransport({ ...args, citySlug: ctx.citySlug });
      return {
        data: res,
        summary: `Retrieved ${res.options.length} activities & transit hubs for ${res.anchor.name}.`,
        source: "GeoVista Activity Registry + Open-Meteo + OpenStreetMap",
        freshness: "live",
      };
    },
  },

  plan_travel_itinerary: {
    name: "plan_travel_itinerary",
    description:
      "Build a complete multi-day budget travel plan integrating weather, iconic stops, stays, dining, routes, estimated expenses (not guaranteed prices), and rain/budget backups.",
    jsonSchema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "Destination city or region name" },
        days: { type: "number", description: "Number of itinerary days (1 to 7)" },
        adults: { type: "number", description: "Number of adults" },
        budgetInr: { type: "number", description: "Target total trip budget in INR" },
        preferences: { type: "string", description: "Travel preferences (gardens, houseboats, family, winter)" },
      },
      required: [],
    },
    inputSchema: z.object({
      destination: z.string().max(120).optional(),
      days: z.number().int().min(1).max(7).optional(),
      adults: z.number().int().min(1).max(12).optional(),
      budgetInr: z.number().min(1500).max(500_000).optional(),
      preferences: z.string().max(160).optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.plan_travel_itinerary.inputSchema.parse(raw) as {
        destination?: string;
        days?: number;
        adults?: number;
        budgetInr?: number;
        preferences?: string;
      };
      const plan = await generateTravelItinerary({
        ...args,
        citySlug: ctx.citySlug,
      });
      return {
        data: plan,
        summary: `Planned ${plan.days}-day ${plan.destination} trip (~₹${plan.estimatedExpenseBreakdown.estimatedTotalInr.toLocaleString("en-IN")} estimated budget).`,
        source: plan.sources.join(" + "),
        freshness: "live",
      };
    },
  },

  discover_animal_rescue: {
    name: "discover_animal_rescue",
    description:
      "Locate nearby veterinary hospitals/clinics, animal shelters, official veterinary helplines (1962), wildlife protection portals, and safety triage guidance without triggering automatic dispatch.",
    jsonSchema: {
      type: "object",
      properties: {
        category: { type: "string", description: "Animal incident category (injured_stray, road_accident, wildlife_rescue, bird_rescue, etc.)" },
        animalType: { type: "string", description: "Animal type e.g. stray dog, horse, leopard, eagle" },
        description: { type: "string", description: "Short incident description" },
      },
      required: [],
    },
    inputSchema: z.object({
      category: z.string().max(60).optional(),
      animalType: z.string().max(80).optional(),
      description: z.string().max(400).optional(),
    }),
    execute: async (raw, ctx) => {
      const args = AI_TOOLS.discover_animal_rescue.inputSchema.parse(raw) as {
        category?: string;
        animalType?: string;
        description?: string;
      };
      const cityCenter = getDb().getHierarchyNodeBySlug(ctx.citySlug)?.center;
      const point = ctx.resolvedPlaceHint ?? ctx.viewportCoords ?? (cityCenter ? { lat: cityCenter[1], lng: cityCenter[0] } : { lat: 34.0837, lng: 74.7973 });
      const [services, triage] = await Promise.all([
        discoverAnimalRescueServices({
          lat: point.lat,
          lng: point.lng,
          citySlug: ctx.citySlug,
          category: args.category,
        }),
        Promise.resolve(
          triageAnimalRescueIncident({
            category: args.category ?? "injured_stray",
            animalType: args.animalType ?? "animal",
            description: args.description ?? "Animal assistance inquiry",
          })
        ),
      ]);
      return {
        data: { ...services, triage },
        summary: `Identified ${services.organizations.length} veterinary/rescue resources (${triage.urgency} triage).`,
        source: "OpenStreetMap + Official Government Veterinary & Wildlife Directories",
        freshness: "live",
      };
    },
  },
};

export async function runTool(
  toolName: string,
  args: unknown,
  ctx: ToolRuntimeContext
): Promise<{
  execution: AgentToolExecution;
  data: unknown;
}> {
  const def = Object.hasOwn(AI_TOOLS, toolName) ? AI_TOOLS[toolName] : undefined;
  if (!def) {
    throw new Error(`Unknown AI tool: ${toolName}`);
  }
  ctx.signal?.throwIfAborted();
  ctx.onProgress?.({ type: "working", tool: toolName });
  const t0 = Date.now();
  const res = await def.execute(args, ctx);
  ctx.signal?.throwIfAborted();
  const execution: AgentToolExecution = {
      tool: toolName,
      input: (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>,
      summary: res.summary,
      source: res.source,
      freshness: res.freshness,
      durationMs: Date.now() - t0,
  };
  ctx.onProgress?.({ type: "tool", execution });
  return { data: res.data, execution };
}
