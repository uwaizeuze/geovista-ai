import crypto from "node:crypto";
import { getDb, type BookingRequestRecord } from "@/lib/db/database";
import { fetchOverpassNearbyPOIs, reverseGeocodeArea, searchGlobalPlaces } from "@/lib/providers/geocoding";
import { computeRoute } from "@/lib/providers/routing";
import { getLiveWeather } from "@/lib/providers/weather";
import type { DataFreshnessStatus, DestinationRecord, OsmPoiRecord } from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";

export interface IconicPlaceResult {
  id: string;
  slug?: string;
  name: string;
  localName?: string;
  category: string;
  themeMatch: string[];
  lat: number;
  lng: number;
  distanceKm: number | null;
  elevationMeters: number | null;
  description: string;
  visitingHours: string | null;
  entryFee: string | null;
  bestSeason: string | null;
  accessibility: string | null;
  officialWebsite: string | null;
  ratingScore: number | null;
  ratingSource: string | null;
  source: string;
  sourceUrl: string;
  freshness: DataFreshnessStatus;
  verifiedAt: string;
}

export type AccommodationCategory =
  | "all"
  | "hotel"
  | "resort"
  | "houseboat"
  | "homestay"
  | "guesthouse"
  | "hostel";

export interface AccommodationCandidate {
  id: string;
  name: string;
  category: AccommodationCategory;
  lat: number;
  lng: number;
  distanceKm: number | null;
  address: string | null;
  stars: string | null;
  phone: string | null;
  officialWebsite: string | null;
  amenities: string[];
  matchedAmenities: string[];
  bookingMode: "referral_fallback" | "direct_api";
  availabilityStatus: "inquiry_or_referral_only" | "unavailable";
  livePriceInr: number | null;
  estimatedNightlyRangeInr: { min: number; max: number } | null;
  priceDisclaimer: string;
  referralBookingUrl: string;
  bookingProvider: string;
  source: string;
  freshness: DataFreshnessStatus;
  verifiedAt: string;
}

export interface RestaurantCandidate {
  id: string;
  name: string;
  cuisine: string | null;
  category: string;
  lat: number;
  lng: number;
  distanceKm: number | null;
  address: string | null;
  openingHours: string | null;
  phone: string | null;
  officialWebsite: string | null;
  dietaryTags: string[];
  reservationSupported: boolean;
  source: string;
  freshness: DataFreshnessStatus;
  verifiedAt: string;
}

export interface ActivityAndTransportOption {
  id: string;
  name: string;
  kind: "sightseeing" | "shikara" | "cable_car" | "trekking" | "cultural" | "museum" | "transit" | "taxi_transfer";
  description: string;
  lat: number;
  lng: number;
  distanceKm: number | null;
  weatherSuitability: "suitable" | "caution" | "check_local";
  weatherNote: string;
  safetyNote: string;
  verifiedPriceNote: string;
  officialUrl: string | null;
  source: string;
}

export interface TravelItineraryDay {
  day: number;
  theme: string;
  morning: string[];
  afternoon: string[];
  evening: string[];
  diningNotes: string[];
  estimatedDailyCostInr: number;
}

export interface TravelItineraryBundle {
  destination: string;
  citySlug: string;
  days: number;
  adults: number;
  children: number;
  targetBudgetInr: number;
  weatherSummary: string;
  recommendedStays: AccommodationCandidate[];
  iconicStops: IconicPlaceResult[];
  restaurants: RestaurantCandidate[];
  activities: ActivityAndTransportOption[];
  itineraryDays: TravelItineraryDay[];
  estimatedExpenseBreakdown: {
    accommodationInr: number;
    foodAndDiningInr: number;
    localTransportInr: number;
    activitiesAndEntryInr: number;
    estimatedTotalInr: number;
    withinBudget: boolean;
    disclaimer: string;
  };
  alternatives: Array<{
    label: string;
    summary: string;
  }>;
  sources: string[];
  generatedAt: string;
}

export async function resolveDiscoveryCenter(params: {
  destination?: string;
  citySlug?: string;
  lat?: number;
  lng?: number;
}): Promise<{ name: string; citySlug: string; lat: number; lng: number }> {
  const db = getDb();
  const citySlug = params.citySlug || "srinagar";
  const cityNode = db.getHierarchyNodeBySlug(citySlug);

  if (typeof params.lat === "number" && typeof params.lng === "number") {
    const area = await reverseGeocodeArea(params.lat, params.lng).catch(() => null);
    return {
      name: params.destination || area?.name || cityNode?.name || citySlug,
      citySlug,
      lat: params.lat,
      lng: params.lng,
    };
  }

  if (params.destination) {
    const localDest = db.searchDestinations(params.destination, citySlug)[0] ?? db.searchDestinations(params.destination)[0];
    if (localDest) {
      return { name: localDest.name, citySlug: localDest.citySlug, lat: localDest.lat, lng: localDest.lng };
    }
    const global = await searchGlobalPlaces(params.destination, citySlug).catch(() => null);
    const hit = global?.globalPlaces[0];
    if (hit) {
      return { name: hit.name, citySlug, lat: hit.lat, lng: hit.lng };
    }
  }

  if (cityNode) {
    return { name: cityNode.name, citySlug: cityNode.slug, lat: cityNode.center[1], lng: cityNode.center[0] };
  }
  return { name: "Srinagar", citySlug: "srinagar", lat: 34.0837, lng: 74.7973 };
}

function osmAddress(tags: Record<string, string>): string | null {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const joined = [tags["addr:full"] || street, tags["addr:suburb"], tags["addr:city"]].filter(Boolean).join(", ");
  return joined || null;
}

function safeExternalUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export async function discoverIconicPlaces(params: {
  destination?: string;
  citySlug?: string;
  lat?: number;
  lng?: number;
  theme?: string;
  radiusKm?: number;
}): Promise<{ anchor: { name: string; lat: number; lng: number; citySlug: string }; places: IconicPlaceResult[] }> {
  const anchor = await resolveDiscoveryCenter(params);
  const radiusKm = Math.min(25, Math.max(1, params.radiusKm ?? 8));
  const db = getDb();
  const nowIso = new Date().toISOString();

  const localMatches = db.findNearbyDestinations(anchor.lat, anchor.lng, radiusKm, 14);
  const osmPlaces = await fetchOverpassNearbyPOIs({
    lat: anchor.lat,
    lng: anchor.lng,
    radiusMeters: Math.min(5000, Math.round(radiusKm * 1000)),
    category: "tourism",
  }).catch(() => [] as OsmPoiRecord[]);

  const themeLower = params.theme?.toLowerCase() ?? "";

  const fromLocal: IconicPlaceResult[] = localMatches
    .filter((d) => !["road", "bridge"].includes(d.category))
    .map((d: DestinationRecord & { distanceKm: number }) => ({
      id: d.id,
      slug: d.slug,
      name: d.name,
      category: d.category,
      themeMatch: d.tags,
      lat: d.lat,
      lng: d.lng,
      distanceKm: d.distanceKm,
      elevationMeters: d.elevationMeters || null,
      description: d.summary,
      visitingHours: d.visitingHours || null,
      entryFee: null, // Never fabricate unverified entry fees
      bestSeason: d.bestSeason || null,
      accessibility: null,
      officialWebsite: null,
      ratingScore: d.popularity.ratingScore,
      ratingSource: d.popularity.ratingSource,
      source: d.coordinateSource || "GeoVista Curated Digital Twin",
      sourceUrl: `https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lng}#map=16/${d.lat}/${d.lng}`,
      freshness: "cached",
      verifiedAt: nowIso,
    }));

  const seenNames = new Set(fromLocal.map((p) => p.name.toLowerCase()));
  const fromOsm: IconicPlaceResult[] = osmPlaces
    .filter((poi) => !seenNames.has(poi.name.toLowerCase()))
    .map((poi) => {
      seenNames.add(poi.name.toLowerCase());
      const dist = Math.round(haversineDistanceKm(anchor.lat, anchor.lng, poi.lat, poi.lng) * 100) / 100;
      const tags = poi.tags;
      return {
        id: poi.id,
        name: poi.name,
        localName: tags["name:ks"] ?? tags["name:ur"] ?? tags["name:hi"] ?? undefined,
        category: poi.category,
        themeMatch: [tags.tourism, tags.historic, tags.leisure].filter(Boolean) as string[],
        lat: poi.lat,
        lng: poi.lng,
        distanceKm: dist,
        elevationMeters: null,
        description: `${poi.category} documented in OpenStreetMap near ${anchor.name}.`,
        visitingHours: tags.opening_hours ?? null,
        entryFee: tags.charge ?? (tags.fee === "no" ? "No fee listed in OSM" : tags.fee === "yes" ? "Fee applies (verify onsite)" : null),
        bestSeason: null,
        accessibility: tags.wheelchair ? `Wheelchair: ${tags.wheelchair}` : null,
        officialWebsite: safeExternalUrl(tags.website ?? tags["contact:website"]),
        ratingScore: null,
        ratingSource: null,
        source: poi.source,
        sourceUrl: `https://www.openstreetmap.org/?mlat=${poi.lat}&mlon=${poi.lng}#map=16/${poi.lat}/${poi.lng}`,
        freshness: "live",
        verifiedAt: nowIso,
      };
    });

  let merged = [...fromLocal, ...fromOsm];
  if (themeLower) {
    const themed = merged.filter(
      (p) =>
        p.category.toLowerCase().includes(themeLower) ||
        p.description.toLowerCase().includes(themeLower) ||
        p.themeMatch.some((t) => t.toLowerCase().includes(themeLower))
    );
    if (themed.length > 0) {
      merged = themed;
    }
  }

  return { anchor, places: merged.slice(0, 14) };
}

function classifyAccommodation(poi: OsmPoiRecord | DestinationRecord): AccommodationCategory {
  const tags = "tags" in poi && !Array.isArray(poi.tags) ? poi.tags : {};
  const raw = [
    poi.name,
    poi.category,
    Array.isArray(poi.tags) ? poi.tags.join(" ") : tags.tourism ?? "",
  ]
    .join(" ")
    .toLowerCase();
  if (raw.includes("houseboat") || raw.includes("boat")) return "houseboat";
  if (raw.includes("resort")) return "resort";
  if (raw.includes("homestay") || raw.includes("home stay")) return "homestay";
  if (raw.includes("guest_house") || raw.includes("guesthouse") || raw.includes("guest house")) return "guesthouse";
  if (raw.includes("hostel")) return "hostel";
  return "hotel";
}

function buildBookingReferralUrl(params: {
  propertyName: string;
  destination: string;
  checkIn?: string;
  checkOut?: string;
  adults?: number;
  officialWebsite?: string | null;
}): { url: string; provider: string } {
  if (params.officialWebsite) {
    return { url: params.officialWebsite, provider: "Official Property Website" };
  }
  const q = new URL("https://www.booking.com/searchresults.html");
  q.searchParams.set("ss", `${params.propertyName}, ${params.destination}`);
  if (params.checkIn) q.searchParams.set("checkin", params.checkIn);
  if (params.checkOut) q.searchParams.set("checkout", params.checkOut);
  if (params.adults) q.searchParams.set("group_adults", String(params.adults));
  return { url: q.toString(), provider: "Booking.com Search Referral (External)" };
}

export async function discoverAccommodations(params: {
  destination?: string;
  citySlug?: string;
  lat?: number;
  lng?: number;
  category?: AccommodationCategory;
  maxBudgetInr?: number | null;
  adults?: number;
  checkIn?: string;
  checkOut?: string;
  amenities?: string[];
  radiusKm?: number;
}): Promise<{
  anchor: { name: string; lat: number; lng: number; citySlug: string };
  hotels: AccommodationCandidate[];
  directApiAvailable: boolean;
  apiNote: string;
}> {
  const anchor = await resolveDiscoveryCenter(params);
  const radiusKm = Math.min(20, Math.max(1, params.radiusKm ?? 6));
  const nowIso = new Date().toISOString();
  const requestedAmenities = (params.amenities ?? []).map((a) => a.toLowerCase());

  const localHotels = getDb()
    .findNearbyDestinations(anchor.lat, anchor.lng, radiusKm, 12)
    .filter((d) => d.category === "hotel" || d.tags.some((t) => /hotel|houseboat|resort|homestay|lodging/i.test(t)));

  const osmHotels = await fetchOverpassNearbyPOIs({
    lat: anchor.lat,
    lng: anchor.lng,
    radiusMeters: Math.min(5000, Math.round(radiusKm * 1000)),
    category: "hotels",
  }).catch(() => [] as OsmPoiRecord[]);

  const candidates: AccommodationCandidate[] = [];
  const seen = new Set<string>();

  for (const h of localHotels) {
    const key = h.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const cat = classifyAccommodation(h);
    if (params.category && params.category !== "all" && cat !== params.category) continue;
    const amenities = [...new Set(["Location verified", ...h.tags])];
    const matchedAmenities = requestedAmenities.filter((req) =>
      amenities.some((a) => a.toLowerCase().includes(req)) || h.summary.toLowerCase().includes(req)
    );
    const ref = buildBookingReferralUrl({
      propertyName: h.name,
      destination: anchor.name,
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      adults: params.adults,
    });
    candidates.push({
      id: h.id,
      name: h.name,
      category: cat,
      lat: h.lat,
      lng: h.lng,
      distanceKm: h.distanceKm,
      address: `${h.districtName}, ${anchor.citySlug}`,
      stars: null,
      phone: null,
      officialWebsite: null,
      amenities,
      matchedAmenities,
      bookingMode: "referral_fallback",
      availabilityStatus: "inquiry_or_referral_only",
      livePriceInr: null,
      estimatedNightlyRangeInr: cat === "hostel" ? { min: 700, max: 1600 } : cat === "houseboat" ? { min: 2200, max: 6500 } : { min: 1800, max: 5200 },
      priceDisclaimer: "Estimated regional band only — verify live tariff and room availability on the official booking page.",
      referralBookingUrl: ref.url,
      bookingProvider: ref.provider,
      source: h.coordinateSource || "GeoVista Digital Twin",
      freshness: "cached",
      verifiedAt: nowIso,
    });
  }

  for (const poi of osmHotels) {
    const key = poi.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const cat = classifyAccommodation(poi);
    if (params.category && params.category !== "all" && cat !== params.category) continue;
    const tags = poi.tags;
    const amenities: string[] = [];
    if (tags.internet_access && tags.internet_access !== "no") amenities.push("Wi-Fi listed");
    if (tags.parking && tags.parking !== "no") amenities.push("Parking listed");
    if (tags.wheelchair === "yes") amenities.push("Wheelchair accessible");
    if (tags.air_conditioning === "yes") amenities.push("A/C");
    if (tags.stars) amenities.push(`${tags.stars}-star`);
    const matchedAmenities = requestedAmenities.filter((req) =>
      amenities.some((a) => a.toLowerCase().includes(req)) || JSON.stringify(tags).toLowerCase().includes(req)
    );
    const officialWebsite = safeExternalUrl(tags.website ?? tags["contact:website"]);
    const ref = buildBookingReferralUrl({
      propertyName: poi.name,
      destination: anchor.name,
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      adults: params.adults,
      officialWebsite,
    });
    const dist = Math.round(haversineDistanceKm(anchor.lat, anchor.lng, poi.lat, poi.lng) * 100) / 100;
    const range =
      cat === "hostel" || cat === "guesthouse"
        ? { min: 900, max: 2400 }
        : cat === "resort"
          ? { min: 3500, max: 9500 }
          : { min: 2000, max: 5500 };
    if (params.maxBudgetInr && range.min > params.maxBudgetInr) continue;

    candidates.push({
      id: poi.id,
      name: poi.name,
      category: cat,
      lat: poi.lat,
      lng: poi.lng,
      distanceKm: dist,
      address: osmAddress(tags),
      stars: tags.stars ?? null,
      phone: tags["contact:phone"] ?? tags.phone ?? null,
      officialWebsite,
      amenities,
      matchedAmenities,
      bookingMode: "referral_fallback",
      availabilityStatus: "inquiry_or_referral_only",
      livePriceInr: null,
      estimatedNightlyRangeInr: range,
      priceDisclaimer: "Live room inventory & pricing require commercial hotel API keys. Use verified referral link to confirm tariff.",
      referralBookingUrl: ref.url,
      bookingProvider: ref.provider,
      source: poi.source,
      freshness: "live",
      verifiedAt: nowIso,
    });
  }

  candidates.sort((a, b) => (b.matchedAmenities.length - a.matchedAmenities.length) || ((a.distanceKm ?? 99) - (b.distanceKm ?? 99)));

  return {
    anchor,
    hotels: candidates.slice(0, 12),
    directApiAvailable: false,
    apiNote:
      "Commercial instant-booking APIs (Booking.com Demand API / Amadeus Hotel Booking / Expedia Rapid) require commercial partner credentials. GeoVista provides Mode B verified official/partner booking redirects with transparent estimates and never fabricates live prices or confirmation codes.",
  };
}

export function prepareHotelBookingSummary(params: {
  idempotencyKey?: string;
  userId?: string | null;
  citySlug: string;
  propertyName: string;
  roomCategory?: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children?: number;
  rooms?: number;
  estimatedNightlyInr?: number | null;
  bookingUrl?: string | null;
  provider?: string;
}): {
  record: BookingRequestRecord;
  deduplicated: boolean;
  summaryText: string;
} {
  const nights = Math.max(
    1,
    Math.round((Date.parse(params.checkOut) - Date.parse(params.checkIn)) / (1000 * 60 * 60 * 24)) || 1
  );
  const rooms = Math.max(1, params.rooms ?? 1);
  const estSubtotal = params.estimatedNightlyInr ? params.estimatedNightlyInr * nights * rooms : null;
  const estTax = estSubtotal ? Math.round(estSubtotal * 0.12) : null;
  const estTotal = estSubtotal && estTax !== null ? estSubtotal + estTax : null;
  const validUrl =
    safeExternalUrl(params.bookingUrl) ??
    buildBookingReferralUrl({
      propertyName: params.propertyName,
      destination: params.citySlug,
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      adults: params.adults,
    }).url;

  const key =
    params.idempotencyKey ||
    `bkg-${crypto
      .createHash("sha256")
      .update(`${params.userId ?? "anon"}:${params.citySlug}:${params.propertyName}:${params.checkIn}:${params.checkOut}:${params.adults}:${rooms}`)
      .digest("hex")
      .slice(0, 16)}`;

  const { record, deduplicated } = getDb().createOrGetBookingRequest({
    idempotencyKey: key,
    userId: params.userId ?? null,
    citySlug: params.citySlug,
    kind: "hotel",
    provider: params.provider || "Verified Official / Partner Redirect (Mode B)",
    propertyName: params.propertyName,
    bookingUrl: validUrl,
    estimatedTotalInr: estTotal,
    status: "awaiting_approval",
    requiresApproval: true,
    summary: {
      propertyName: params.propertyName,
      roomCategory: params.roomCategory || "Standard Room (verify tier on provider page)",
      checkIn: params.checkIn,
      checkOut: params.checkOut,
      nights,
      adults: params.adults,
      children: params.children ?? 0,
      rooms,
      estimatedSubtotalInr: estSubtotal,
      estimatedTaxes12PctInr: estTax,
      estimatedTotalInr: estTotal,
      priceStatus: "estimated_referral_only",
      paymentRequirement: "Zero charges taken by GeoVista. Complete payment only on the verified property/partner checkout.",
      cancellationPolicy: "Verify free-cancellation cutoff directly on provider page before payment.",
      mode: "referral_fallback",
    },
  });

  const summaryText = `Prepared stay summary for ${params.propertyName} (${params.checkIn} to ${params.checkOut}, ${nights} night(s), ${params.adults} adult(s), ${rooms} room). ${estTotal ? `Estimated ~₹${estTotal.toLocaleString("en-IN")} incl. ~12% tax (not a guaranteed live quote).` : "Verify live tariff via booking link."} Explicit human approval required before opening external reservation checkout.`;

  return { record, deduplicated, summaryText };
}

export async function discoverRestaurants(params: {
  destination?: string;
  citySlug?: string;
  lat?: number;
  lng?: number;
  cuisineOrSpecialty?: string;
  radiusKm?: number;
}): Promise<{
  anchor: { name: string; lat: number; lng: number; citySlug: string };
  restaurants: RestaurantCandidate[];
  regionalHighlights: Array<{ dish: string; description: string }>;
}> {
  const anchor = await resolveDiscoveryCenter(params);
  const radiusKm = Math.min(15, Math.max(1, params.radiusKm ?? 5));
  const nowIso = new Date().toISOString();

  const localDining = getDb()
    .findNearbyDestinations(anchor.lat, anchor.lng, radiusKm, 10)
    .filter((d) => d.category === "restaurant" || d.tags.some((t) => /food|cafe|kahwa|wazwan|bakery/i.test(t)));

  const osmDining = await fetchOverpassNearbyPOIs({
    lat: anchor.lat,
    lng: anchor.lng,
    radiusMeters: Math.min(4500, Math.round(radiusKm * 1000)),
    category: "amenity",
  }).catch(() => [] as OsmPoiRecord[]);

  const seen = new Set<string>();
  const restaurants: RestaurantCandidate[] = [];

  for (const r of localDining) {
    seen.add(r.name.toLowerCase());
    restaurants.push({
      id: r.id,
      name: r.name,
      cuisine: r.tags.join(", ") || null,
      category: r.category,
      lat: r.lat,
      lng: r.lng,
      distanceKm: r.distanceKm,
      address: `${r.districtName}, ${anchor.citySlug}`,
      openingHours: r.visitingHours || null,
      phone: null,
      officialWebsite: null,
      dietaryTags: r.tags.filter((t) => /veg|halal|traditional|tea|kahwa/i.test(t)),
      reservationSupported: false,
      source: r.coordinateSource || "GeoVista Digital Twin",
      freshness: "cached",
      verifiedAt: nowIso,
    });
  }

  for (const poi of osmDining) {
    if (seen.has(poi.name.toLowerCase())) continue;
    seen.add(poi.name.toLowerCase());
    const tags = poi.tags;
    const dist = Math.round(haversineDistanceKm(anchor.lat, anchor.lng, poi.lat, poi.lng) * 100) / 100;
    const dietaryTags: string[] = [];
    if (tags["diet:vegetarian"] && tags["diet:vegetarian"] !== "no") dietaryTags.push(`Vegetarian: ${tags["diet:vegetarian"]}`);
    if (tags["diet:halal"] && tags["diet:halal"] !== "no") dietaryTags.push("Halal listed");
    restaurants.push({
      id: poi.id,
      name: poi.name,
      cuisine: tags.cuisine ?? null,
      category: poi.category,
      lat: poi.lat,
      lng: poi.lng,
      distanceKm: dist,
      address: osmAddress(tags),
      openingHours: tags.opening_hours ?? null,
      phone: tags["contact:phone"] ?? tags.phone ?? null,
      officialWebsite: safeExternalUrl(tags.website ?? tags["contact:website"]),
      dietaryTags,
      reservationSupported: false,
      source: poi.source,
      freshness: "live",
      verifiedAt: nowIso,
    });
  }

  const regionalHighlights =
    anchor.citySlug === "srinagar" || /kashmir|srinagar|dal|lal chowk/i.test(anchor.name)
      ? [
          {
            dish: "Kashmiri Wazwan",
            description: "Multi-course traditional banquet (e.g., Rista, Gushtaba, Rogan Josh, Yakhni, Tabak Maaz). Call venues ahead as full Wazwan courses often require advance preparation.",
          },
          {
            dish: "Kashmiri Kahwa & Noon Chai",
            description: "Saffron-almond green tea (Kahwa) and salted pink samovar tea (Noon Chai), commonly served at heritage tea houses and Dalgate/Old City bakeries.",
          },
          {
            dish: "Kandur Bakery Breads (Girda / Lavasa / Sheermal)",
            description: "Fresh morning clay-tandoor breads baked by local Kandur shops; inquire locally as morning batches sell out early.",
          },
        ]
      : [];

  return {
    anchor,
    restaurants: restaurants.slice(0, 14),
    regionalHighlights,
  };
}

export async function discoverActivitiesAndTransport(params: {
  destination?: string;
  citySlug?: string;
  lat?: number;
  lng?: number;
}): Promise<{
  anchor: { name: string; lat: number; lng: number; citySlug: string };
  options: ActivityAndTransportOption[];
}> {
  const anchor = await resolveDiscoveryCenter(params);
  const [weather, transit] = await Promise.all([
    getLiveWeather({ lat: anchor.lat, lng: anchor.lng, citySlug: anchor.citySlug }).catch(() => null),
    fetchOverpassNearbyPOIs({ lat: anchor.lat, lng: anchor.lng, radiusMeters: 4500, category: "transit" }).catch(() => []),
  ]);

  const precip = weather?.current.rainMm ?? 0;
  const wind = weather?.current.windSpeedKmh ?? 0;
  const tempC = weather?.current.temperatureC ?? null;
  const isWindyOrStorm = precip > 2 || wind > 30;

  const options: ActivityAndTransportOption[] = [];

  if (anchor.citySlug === "srinagar" || /srinagar|dal|gulmarg|kashmir/i.test(anchor.name)) {
    options.push(
      {
        id: "act-shikara-dal",
        name: "Dal Lake Shikara Cruise & Floating Heritage Viewpoints",
        kind: "shikara",
        description: "Traditional wooden boat rides departing authorized J&K Tourism registered ghats along Boulevard Road and Nigeen Lake.",
        lat: 34.1027,
        lng: 74.8439,
        distanceKm: Math.round(haversineDistanceKm(anchor.lat, anchor.lng, 34.1027, 74.8439) * 10) / 10,
        weatherSuitability: wind > 28 ? "caution" : "suitable",
        weatherNote: `Wind ${wind} km/h, rain ${precip} mm (${weather?.current.conditionLabel ?? "Check live"}).`,
        safetyNote: "Use officially registered ghats displaying Directorate of Tourism rate cards and confirm tariffs before boarding.",
        verifiedPriceNote: "Official ghat hourly tariff depends on zone; check J&K Directorate of Tourism rate board onsite.",
        officialUrl: "https://www.jktourism.jk.gov.in/",
        source: "GeoVista / J&K Tourism Advisory",
      },
      {
        id: "act-gondola-gulmarg",
        name: "Gulmarg Gondola Cable Car (Day Excursion ~52 km)",
        kind: "cable_car",
        description: "High-altitude two-phase cable car excursion (Gulmarg -> Kongdoori Phase 1 & Apharwat Phase 2) operated by J&K Cable Car Corporation.",
        lat: 34.0484,
        lng: 74.3805,
        distanceKm: Math.round(haversineDistanceKm(anchor.lat, anchor.lng, 34.0484, 74.3805) * 10) / 10,
        weatherSuitability: isWindyOrStorm ? "caution" : "check_local",
        weatherNote: `Srinagar base ${tempC ?? "--"}°C; alpine ridge winds suspend operations during high gusts.`,
        safetyNote: "Book exclusively on the official J&K Cable Car Corporation portal; carry insulated winter gear in Oct–Apr.",
        verifiedPriceNote: "Check live ticket slots & Phase 1/2 official tariffs on the official portal.",
        officialUrl: "https://www.jammukashmircablecar.com/",
        source: "J&K Cable Car Corporation Official Reference",
      },
      {
        id: "act-mughal-heritage",
        name: "Mughal Gardens Circuit (Nishat Bagh, Shalimar Bagh, Chashme Shahi)",
        kind: "sightseeing",
        description: "UNESCO-listed terraced Persian gardens overlooking Dal Lake connected along Foreshore / Boulevard corridors.",
        lat: 34.1246,
        lng: 74.8801,
        distanceKm: Math.round(haversineDistanceKm(anchor.lat, anchor.lng, 34.1246, 74.8801) * 10) / 10,
        weatherSuitability: precip > 4 ? "caution" : "suitable",
        weatherNote: weather ? `${weather.current.conditionLabel}, ${weather.current.temperatureC ?? "--"}°C` : "Outdoor garden circuit",
        safetyNote: "Clear pedestrian walkways; dress warmly after sunset near lakeside breeze.",
        verifiedPriceNote: "J&K Floriculture ticket counters operate onsite at garden gates.",
        officialUrl: "https://srinagar.nic.in/",
        source: "Srinagar District Tourism Directory",
      }
    );
  }

  for (const hub of transit.slice(0, 6)) {
    options.push({
      id: hub.id,
      name: hub.name,
      kind: "transit",
      description: `Verified OpenStreetMap transit node (${hub.category}) near ${anchor.name}.`,
      lat: hub.lat,
      lng: hub.lng,
      distanceKm: Math.round(haversineDistanceKm(anchor.lat, anchor.lng, hub.lat, hub.lng) * 10) / 10,
      weatherSuitability: "check_local",
      weatherNote: "Check local road traffic corridors before departure.",
      safetyNote: "Verify metered/official taxi rates at prepaid booths or authorized transit stands.",
      verifiedPriceNote: "Local carrier tariff",
      officialUrl: safeExternalUrl(hub.tags.website) ?? `https://www.openstreetmap.org/?mlat=${hub.lat}&mlon=${hub.lng}`,
      source: hub.source,
    });
  }

  return { anchor, options };
}

export async function generateTravelItinerary(params: {
  destination?: string;
  citySlug?: string;
  days?: number;
  adults?: number;
  children?: number;
  budgetInr?: number;
  preferences?: string;
  userId?: string | null;
  save?: boolean;
}): Promise<TravelItineraryBundle> {
  const days = Math.min(7, Math.max(1, params.days ?? 3));
  const adults = Math.max(1, params.adults ?? 2);
  const children = Math.max(0, params.children ?? 0);
  const budgetInr = Math.max(1500, params.budgetInr ?? 20_000);
  const anchor = await resolveDiscoveryCenter({ destination: params.destination, citySlug: params.citySlug });

  const [iconicRes, hotelsRes, diningRes, actRes, weather] = await Promise.all([
    discoverIconicPlaces({ ...anchor, theme: params.preferences }),
    discoverAccommodations({
      ...anchor,
      adults,
      maxBudgetInr: Math.round((budgetInr * 0.48) / Math.max(1, days - 1 || 1)),
    }),
    discoverRestaurants(anchor),
    discoverActivitiesAndTransport(anchor),
    getLiveWeather({ lat: anchor.lat, lng: anchor.lng, citySlug: anchor.citySlug }).catch(() => null),
  ]);

  const weatherSummary = weather
    ? `${weather.current.conditionLabel}, ${Number.isFinite(weather.current.temperatureC) ? `${weather.current.temperatureC}°C` : "temp N/A"}, wind ${weather.current.windSpeedKmh} km/h (${weather.provider} · ${weather.freshness})`
    : "Live forecast temporarily unavailable";

  // Check realistic drive route between top 2 stops when available
  const firstStop = iconicRes.places[0];
  const secondStop = iconicRes.places[1];
  const sampleRoute =
    firstStop && secondStop
      ? await computeRoute({
          originLat: firstStop.lat,
          originLng: firstStop.lng,
          originName: firstStop.name,
          destLat: secondStop.lat,
          destLng: secondStop.lng,
          destName: secondStop.name,
        }).catch(() => null)
      : null;

  const nightlyAvg = Math.min(
    Math.round((budgetInr * 0.42) / Math.max(1, days - 1 || 1)),
    hotelsRes.hotels[0]?.estimatedNightlyRangeInr
      ? Math.round((hotelsRes.hotels[0].estimatedNightlyRangeInr.min + hotelsRes.hotels[0].estimatedNightlyRangeInr.max) / 2)
      : 3200
  );
  const accommTotal = nightlyAvg * Math.max(1, days - 1 || 1);
  const foodDaily = Math.min(Math.round((budgetInr * 0.25) / days), 1400 * Math.max(1, Math.ceil(adults / 2)));
  const transportDaily = Math.min(Math.round((budgetInr * 0.18) / days), 1200);
  const actDaily = Math.max(300, Math.round((budgetInr - accommTotal - foodDaily * days - transportDaily * days) / days));
  const totalEst = accommTotal + foodDaily * days + transportDaily * days + actDaily * days;

  const itineraryDays: TravelItineraryDay[] = [];
  const placesPool = iconicRes.places;
  const foodPool = diningRes.restaurants;

  for (let d = 1; d <= days; d++) {
    const p1 = placesPool[(d - 1) * 2 % Math.max(1, placesPool.length)];
    const p2 = placesPool[((d - 1) * 2 + 1) % Math.max(1, placesPool.length)];
    const p3 = placesPool[((d - 1) * 2 + 2) % Math.max(1, placesPool.length)];
    const r1 = foodPool[(d - 1) % Math.max(1, foodPool.length)];
    const act = actRes.options[(d - 1) % Math.max(1, actRes.options.length)];

    const hopInfo =
      d === 1 && sampleRoute && sampleRoute.freshness !== "unavailable"
        ? ` (~${sampleRoute.distanceKm} km, ${sampleRoute.durationMinutes}m drive)`
        : "";

    itineraryDays.push({
      day: d,
      theme: d === 1 ? "Iconic Arrival & Orientation" : d === days ? "Heritage Markets & Departure Prep" : "Lakes, Gardens & Local Cuisine",
      morning: [
        p1 ? `${p1.name} (${p1.category}${p1.visitingHours ? ` · Hours: ${p1.visitingHours}` : ""})` : `Explore central ${anchor.name}`,
        act ? `${act.name} — ${act.weatherNote}` : "Check morning visibility & weather conditions",
      ],
      afternoon: [
        p2 && p2.id !== p1?.id ? `${p2.name}${hopInfo}` : `Guided heritage walk near ${anchor.name}`,
      ],
      evening: [
        p3 && p3.id !== p2?.id ? `Sunset / evening overlook at ${p3.name}` : `Evening lakeside / promenade stroll`,
      ],
      diningNotes: [
        r1
          ? `${r1.name}${r1.cuisine ? ` (${r1.cuisine})` : ""} — ${r1.source}`
          : diningRes.regionalHighlights[0]?.dish ?? `Local eateries around ${anchor.name}`,
      ],
      estimatedDailyCostInr: Math.round(totalEst / days),
    });
  }

  const bundle: TravelItineraryBundle = {
    destination: anchor.name,
    citySlug: anchor.citySlug,
    days,
    adults,
    children,
    targetBudgetInr: budgetInr,
    weatherSummary,
    recommendedStays: hotelsRes.hotels.slice(0, 4),
    iconicStops: iconicRes.places.slice(0, 6),
    restaurants: diningRes.restaurants.slice(0, 4),
    activities: actRes.options.slice(0, 5),
    itineraryDays,
    estimatedExpenseBreakdown: {
      accommodationInr: accommTotal,
      foodAndDiningInr: foodDaily * days,
      localTransportInr: transportDaily * days,
      activitiesAndEntryInr: actDaily * days,
      estimatedTotalInr: totalEst,
      withinBudget: totalEst <= budgetInr * 1.05,
      disclaimer:
        "Estimated planning budget only (₹ INR) — not guaranteed live prices or live room availability. Confirm actual hotel/ticket rates before booking.",
    },
    alternatives: [
      {
        label: "Rain / Low-Visibility Indoor Backup",
        summary: "Swap exposed high-elevation viewpoints and lake crossings for museums, covered craft emporiums, mosques/temples with sheltered courtyards, and Kahwa/Wazwan dining rooms.",
      },
      {
        label: "Budget-Optimized Option",
        summary: "Prioritize registered homestays/guesthouses away from peak promenade fronts and shared local transit nodes to stay comfortably under target budget.",
      },
    ],
    sources: [
      "GeoVista Spatial DB & Verified Landmarks",
      "OpenStreetMap Overpass & Photon",
      weather?.provider ?? "Open-Meteo",
      sampleRoute?.source ?? "OSRM Routing",
    ],
    generatedAt: new Date().toISOString(),
  };

  if (params.save) {
    getDb().saveTravelItinerary({
      userId: params.userId ?? null,
      citySlug: anchor.citySlug,
      title: `${days}-Day ${anchor.name} Itinerary (₹${budgetInr.toLocaleString("en-IN")})`,
      daysCount: days,
      plan: bundle as unknown as Record<string, unknown>,
    });
  }

  return bundle;
}
