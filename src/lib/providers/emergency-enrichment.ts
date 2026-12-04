import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv } from "@/lib/config/env";
import { canUsePaidProvider } from "@/lib/ai/zero-cost";
import { contactsFor } from "@/lib/emergency";
import { fetchSrinagarNicHelplines } from "@/lib/providers/emergency-live";
import { classifyFacilitySubcategory } from "@/lib/safety/classification";
import { normalizePhoneNumber } from "@/lib/safety/phone";
import type {
  ContactType,
  FacilityContactRecord,
  FacilityEnrichmentResult,
  JurisdictionInfo,
} from "@/lib/types/safety";
import { haversineDistanceKm } from "@/lib/utils";

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const inflightEnrichment = new Map<string, Promise<FacilityEnrichmentResult>>();

function parseOsmId(facilityId: string): { osmType: "node" | "way" | "relation"; osmId: number } | null {
  const m = /^osm-(N|W|R|node|way|relation)-(\d+)$/i.exec(facilityId.trim());
  if (!m) return null;
  const rawType = m[1].toUpperCase();
  const osmType = rawType === "N" || rawType === "NODE" ? "node" : rawType === "W" || rawType === "WAY" ? "way" : "relation";
  const osmId = Number(m[2]);
  return Number.isSafeInteger(osmId) && osmId > 0 ? { osmType, osmId } : null;
}

export async function searchOSMContactTags(params: {
  facilityId: string;
  name: string;
  lat: number;
  lng: number;
}): Promise<{
  tags: Record<string, string>;
  sourceUrl: string | null;
  matchedBy: "osm_id" | "spatial_query" | "none";
}> {
  const parsed = parseOsmId(params.facilityId);
  const query = parsed
    ? `[out:json][timeout:6];${parsed.osmType}(${parsed.osmId});out tags center;`
    : `[out:json][timeout:6];nwr["amenity"~"^(hospital|police|fire_station|clinic|pharmacy)$"](around:350,${params.lat},${params.lng});out tags center 10;`;

  for (const endpoint of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(5500),
        headers: { "User-Agent": "GeoVista-AI-Safety-Enrichment/1.0" },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        elements?: Array<{ id: number; type: string; tags?: Record<string, string> }>;
      };
      const el = parsed
        ? json.elements?.[0]
        : json.elements?.find((e) => {
            const n = e.tags?.name?.toLowerCase() ?? "";
            return n && (n.includes(params.name.toLowerCase().slice(0, 8)) || params.name.toLowerCase().includes(n.slice(0, 8)));
          }) ?? json.elements?.[0];
      if (el?.tags) {
        return {
          tags: el.tags,
          sourceUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
          matchedBy: parsed ? "osm_id" : "spatial_query",
        };
      }
    } catch {
      // Try next Overpass mirror
    }
  }

  return { tags: {}, sourceUrl: null, matchedBy: "none" };
}

export function matchFacilityIdentity(params: {
  targetName: string;
  targetLat: number;
  targetLng: number;
  candidateName: string;
  candidateLat?: number;
  candidateLng?: number;
}): { matched: boolean; reason: string } {
  if (params.candidateLat == null || params.candidateLng == null) {
    return { matched: false, reason: "Candidate missing coordinates" };
  }
  const distKm = haversineDistanceKm(
    params.targetLat,
    params.targetLng,
    params.candidateLat,
    params.candidateLng
  );
  if (distKm > 1.5) {
    return { matched: false, reason: `Distance ${distKm.toFixed(2)} km exceeds 1.5 km threshold` };
  }

  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 3 && !/^(hospital|police|station|clinic|center|centre|srinagar|road|gate)$/.test(t))
    );

  const a = tokenize(params.targetName);
  const b = tokenize(params.candidateName);
  if (a.size === 0 || b.size === 0) {
    const exactish =
      params.candidateName.toLowerCase().includes(params.targetName.toLowerCase()) ||
      params.targetName.toLowerCase().includes(params.candidateName.toLowerCase());
    return { matched: exactish && distKm <= 0.6, reason: exactish ? "Exact substring within 600m" : "Insufficient name tokens" };
  }

  let overlap = 0;
  for (const tok of a) {
    if (b.has(tok)) overlap += 1;
  }
  const ratio = overlap / Math.min(a.size, b.size);
  if (ratio >= 0.5) {
    return { matched: true, reason: `Matched ${overlap} tokens at ${distKm.toFixed(2)} km` };
  }
  return { matched: false, reason: `Low token overlap (${ratio.toFixed(2)})` };
}

interface GooglePlaceNewResult {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  location?: { latitude?: number; longitude?: number };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  businessStatus?: string;
  googleMapsUri?: string;
}

export async function searchGooglePlace(params: {
  name: string;
  lat: number;
  lng: number;
  city?: string;
}): Promise<GooglePlaceNewResult | null> {
  const apiKey = getServerEnv().googleMapsApiKey;
  if (!apiKey) return null;

  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    signal: AbortSignal.timeout(5500),
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": [
        "places.id",
        "places.displayName",
        "places.formattedAddress",
        "places.nationalPhoneNumber",
        "places.internationalPhoneNumber",
        "places.websiteUri",
        "places.location",
        "places.regularOpeningHours",
        "places.businessStatus",
        "places.googleMapsUri",
      ].join(","),
    },
    body: JSON.stringify({
      textQuery: `${params.name} ${params.city ?? ""}`.trim(),
      locationBias: {
        circle: {
          center: { latitude: params.lat, longitude: params.lng },
          radius: 1500.0,
        },
      },
      maxResultCount: 3,
    }),
  });

  if (!res.ok) return null;
  const json = (await res.json()) as { places?: GooglePlaceNewResult[] };
  for (const candidate of json.places ?? []) {
    const identity = matchFacilityIdentity({
      targetName: params.name,
      targetLat: params.lat,
      targetLng: params.lng,
      candidateName: candidate.displayName?.text ?? "",
      candidateLat: candidate.location?.latitude,
      candidateLng: candidate.location?.longitude,
    });
    if (identity.matched) return candidate;
  }
  return null;
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^(fc|fd)[0-9a-f]{2}:/i.test(host) ||
    /^fe80:/i.test(host)
  ) {
    return false;
  }
  return true;
}

export async function retrieveOfficialContactPage(url: string): Promise<{
  phones: string[];
  evidence: string;
} | null> {
  if (!isSafePublicHttpUrl(url)) return null;
  try {
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { "User-Agent": "GeoVista-AI-Safety-Enrichment/1.0" },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const phones = new Set<string>();
    for (const m of html.matchAll(/href=["']tel:([+\d\s().-]{6,22})["']/gi)) {
      if (m[1]) phones.add(m[1].trim());
    }
    if (phones.size === 0) {
      const stripped = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, " ");
      for (const m of stripped.matchAll(/(?:\+91[\s-]?)?(?:0?194[\s-]?\d{6,7}|1800[\s-]?\d{3}[\s-]?\d{3,4})/g)) {
        phones.add(m[0].trim());
      }
    }
    return {
      phones: [...phones].slice(0, 4),
      evidence: `Extracted from ${new URL(url).hostname}`,
    };
  } catch {
    return null;
  }
}

function buildRecord(params: {
  facilityId: string;
  facilityName: string;
  departmentName?: string;
  category: FacilityEnrichmentResult["category"];
  rawPhone: string;
  contactType: ContactType;
  contactPurpose: string;
  countryCode: string;
  jurisdiction: JurisdictionInfo;
  sourceProvider: string;
  sourceUrl: string | null;
  sourceEvidence?: string;
  verificationStatus: FacilityContactRecord["verificationStatus"];
  operatingHours?: string;
  nowIso: string;
}): FacilityContactRecord | null {
  const norm = normalizePhoneNumber(params.rawPhone, params.countryCode);
  if (!norm.valid) return null;
  return {
    facilityId: params.facilityId,
    facilityName: params.facilityName,
    departmentName: params.departmentName,
    category: params.category,
    phoneNumber: norm.raw,
    normalizedPhoneNumber: norm.normalized,
    internationalPhoneNumber: norm.international,
    contactType: params.contactType,
    contactPurpose: params.contactPurpose,
    countryCode: params.countryCode,
    jurisdiction: params.jurisdiction,
    sourceProvider: params.sourceProvider,
    sourceUrl: params.sourceUrl,
    sourceEvidence: params.sourceEvidence,
    verificationStatus: params.verificationStatus,
    retrievedAt: params.nowIso,
    verifiedAt: params.verificationStatus === "officially_verified" ? params.nowIso : undefined,
    operatingHours: params.operatingHours,
  };
}

export async function enrichFacilityContacts(params: {
  facilityId: string;
  name: string;
  lat: number;
  lng: number;
  tags?: Record<string, string>;
  jurisdiction?: JurisdictionInfo;
  forceRefresh?: boolean;
}): Promise<FacilityEnrichmentResult> {
  const cacheKey = `safety-enrich-v2:${params.facilityId}:${params.lat.toFixed(4)}:${params.lng.toFixed(4)}`;
  if (!params.forceRefresh && inflightEnrichment.has(cacheKey)) {
    return inflightEnrichment.get(cacheKey)!;
  }

  const run = async (): Promise<FacilityEnrichmentResult> => {
    const result = await cacheManager.getOrFetch({
      key: cacheKey,
      providerId: "osm-overpass",
      ttlSeconds: 3600,
      forceRefresh: params.forceRefresh,
      fetcher: () => computeFacilityEnrichment(params),
    });
    return {
      ...result.data,
      freshness: result.cacheHit ? "cached" : result.freshness,
    };
  };

  const promise = run().finally(() => inflightEnrichment.delete(cacheKey));
  inflightEnrichment.set(cacheKey, promise);
  return promise;
}

async function computeFacilityEnrichment(params: {
  facilityId: string;
  name: string;
  lat: number;
  lng: number;
  tags?: Record<string, string>;
  jurisdiction?: JurisdictionInfo;
}): Promise<FacilityEnrichmentResult> {
  const nowIso = new Date().toISOString();
  const jurisdiction: JurisdictionInfo = params.jurisdiction ?? {
    countryCode: params.tags?.["addr:countrycode"] || "IN",
    city: params.tags?.["addr:city"] || params.tags?.["addr:district"] || "Srinagar",
    state: params.tags?.["addr:state"],
  };
  const cc = jurisdiction.countryCode.toUpperCase();
  const providersChecked: string[] = [];
  const contacts: FacilityContactRecord[] = [];

  // 1. Overpass OSM Full Tag Enrichment
  providersChecked.push("OpenStreetMap Overpass");
  const osmLookup = await searchOSMContactTags({
    facilityId: params.facilityId,
    name: params.name,
    lat: params.lat,
    lng: params.lng,
  });
  const mergedTags: Record<string, string> = { ...(params.tags ?? {}), ...osmLookup.tags };
  const category = classifyFacilitySubcategory(params.name, mergedTags);
  const osmHours = mergedTags.opening_hours;
  const osmWebsite = mergedTags["contact:website"] || mergedTags.website || null;

  for (const [tagKey, contactType, purpose] of [
    ["emergency:phone", "hospital_emergency_department", "Emergency desk (OSM community tag)"],
    ["contact:phone", "general_reception", "Main reception (OSM community tag)"],
    ["phone", "general_reception", "General telephone (OSM community tag)"],
  ] as const) {
    const raw = mergedTags[tagKey];
    if (!raw) continue;
    const rec = buildRecord({
      facilityId: params.facilityId,
      facilityName: params.name,
      category,
      rawPhone: raw,
      contactType,
      contactPurpose: purpose,
      countryCode: cc,
      jurisdiction,
      sourceProvider: "OpenStreetMap",
      sourceUrl: osmLookup.sourceUrl,
      sourceEvidence: `OSM tag ${tagKey}`,
      verificationStatus: "community_listed",
      operatingHours: osmHours,
      nowIso,
    });
    if (rec) contacts.push(rec);
  }

  // 2. Verified Static/Directory Match (only specific facility names, never generic "Police"/"Hospital")
  const GENERIC_FACILITY_WORDS = new Set([
    "police", "hospital", "ambulance", "fire", "rescue", "station", "control",
    "room", "district", "srinagar", "medical", "institute", "emergency", "helpline",
    "india", "national", "tourism", "tourist", "roadside", "city", "centre", "center",
  ]);
  const distinctiveTokens = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 4 && !GENERIC_FACILITY_WORDS.has(t));

  const targetTokens = distinctiveTokens(params.name);
  const dirMatches = contactsFor({
    countryCode: cc,
    state: jurisdiction.state,
    city: jurisdiction.city,
    district: jurisdiction.district,
    name: jurisdiction.local,
  });
  for (const entry of dirMatches) {
    if (!entry.locality) continue;
    const entryTokens = distinctiveTokens(entry.name);
    if (entryTokens.length > 0 && entryTokens.some((tok) => targetTokens.includes(tok))) {
      providersChecked.push("Verified Emergency Directory");
      const rec = buildRecord({
        facilityId: params.facilityId,
        facilityName: params.name,
        departmentName: entry.name,
        category,
        rawPhone: entry.number,
        contactType: category === "police" ? "police_control_room" : "general_reception",
        contactPurpose: `${entry.scope} official directory listing`,
        countryCode: cc,
        jurisdiction,
        sourceProvider: "Official District Directory",
        sourceUrl: entry.source,
        sourceEvidence: `Verified ${entry.verifiedOn}`,
        verificationStatus: "officially_verified",
        nowIso,
      });
      if (rec) contacts.push(rec);
    }
  }

  // 3. Official Government Portal (srinagar.nic.in)
  if (/srinagar|kashmir|rainawari|hazratbal|lal chowk/i.test(`${params.name} ${jurisdiction.city ?? ""}`)) {
    providersChecked.push("District Srinagar Portal (srinagar.nic.in)");
    try {
      const sri = await cacheManager.getOrFetch({
        key: "emergency-nic-srinagar-v1",
        providerId: "osm-nominatim",
        ttlSeconds: 43_200,
        fetcher: fetchSrinagarNicHelplines,
      });
      for (const hit of sri.data) {
        const hitTokens = distinctiveTokens(hit.name);
        if (hitTokens.length > 0 && hitTokens.some((tok) => targetTokens.includes(tok))) {
          const rec = buildRecord({
            facilityId: params.facilityId,
            facilityName: params.name,
            departmentName: hit.name,
            category,
            rawPhone: hit.number,
            contactType: "department_emergency",
            contactPurpose: `Official government helpline (${hit.name})`,
            countryCode: cc,
            jurisdiction,
            sourceProvider: "District Srinagar Official Portal",
            sourceUrl: hit.source,
            sourceEvidence: "Published on srinagar.nic.in/helpline/",
            verificationStatus: "officially_verified",
            nowIso,
          });
          if (rec) contacts.push(rec);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 4. Google Places API (New) when configured and permitted (blocked in FREE_ONLY_MODE=true)
  let googleWebsite: string | null = null;
  let googleAddress: string | null = null;
  let googleHours: string | null = null;
  if (getServerEnv().googleMapsApiKey && canUsePaidProvider("google-places").allowed) {
    providersChecked.push("Google Places API (New)");
    try {
      const place = await searchGooglePlace({
        name: params.name,
        lat: params.lat,
        lng: params.lng,
        city: jurisdiction.city,
      });
      if (place) {
        googleWebsite = place.websiteUri ?? null;
        googleAddress = place.formattedAddress ?? null;
        googleHours = place.regularOpeningHours?.weekdayDescriptions?.[0] ?? null;
        const rawGooglePhone = place.internationalPhoneNumber ?? place.nationalPhoneNumber;
        if (rawGooglePhone) {
          const rec = buildRecord({
            facilityId: params.facilityId,
            facilityName: params.name,
            category,
            rawPhone: rawGooglePhone,
            contactType: "general_reception",
            contactPurpose: "Published business/facility number",
            countryCode: cc,
            jurisdiction,
            sourceProvider: "Google Places API (New)",
            sourceUrl: place.googleMapsUri ?? null,
            sourceEvidence: `Matched ${place.displayName?.text ?? params.name}`,
            verificationStatus: "provider_listed",
            operatingHours: googleHours ?? undefined,
            nowIso,
          });
          if (rec) contacts.push(rec);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 5. Official Facility Website (from OSM or Google Places)
  const targetWebsite = osmWebsite || googleWebsite;
  if (targetWebsite && contacts.length === 0) {
    providersChecked.push("Official Facility Website");
    const scraped = await retrieveOfficialContactPage(targetWebsite);
    if (scraped) {
      const isGovt = /\.(gov|nic)\./i.test(targetWebsite);
      for (const raw of scraped.phones) {
        const rec = buildRecord({
          facilityId: params.facilityId,
          facilityName: params.name,
          category,
          rawPhone: raw,
          contactType: "general_reception",
          contactPurpose: "Published on facility website",
          countryCode: cc,
          jurisdiction,
          sourceProvider: isGovt ? "Official Government Website" : "Official Facility Website",
          sourceUrl: targetWebsite,
          sourceEvidence: scraped.evidence,
          verificationStatus: isGovt ? "officially_verified" : "provider_listed",
          nowIso,
        });
        if (rec) contacts.push(rec);
      }
    }
  }

  // Deduplicate by normalized number (keep highest-trust verificationStatus)
  const trustRank: Record<FacilityContactRecord["verificationStatus"], number> = {
    officially_verified: 5,
    provider_listed: 4,
    community_listed: 3,
    verification_pending: 2,
    conflicting: 2,
    outdated: 1,
    unavailable: 0,
  };
  const dedupedByPhone = new Map<string, FacilityContactRecord>();
  for (const c of contacts) {
    const prev = dedupedByPhone.get(c.normalizedPhoneNumber);
    if (!prev || trustRank[c.verificationStatus] > trustRank[prev.verificationStatus]) {
      dedupedByPhone.set(c.normalizedPhoneNumber, c);
    }
  }
  const finalContacts = [...dedupedByPhone.values()].sort(
    (a, b) => trustRank[b.verificationStatus] - trustRank[a.verificationStatus]
  );

  // Flag conflicts if multiple distinct non-short-code numbers exist from different providers
  const distinctNumbers = new Set(finalContacts.map((c) => c.normalizedPhoneNumber));
  const hasConflict = distinctNumbers.size > 1;
  if (hasConflict) {
    for (const c of finalContacts) {
      if (c.verificationStatus !== "officially_verified") {
        c.verificationStatus = "conflicting";
      }
    }
  }

  const addressParts = [
    mergedTags["addr:full"] || [mergedTags["addr:housenumber"], mergedTags["addr:street"]].filter(Boolean).join(" "),
    mergedTags["addr:suburb"],
    mergedTags["addr:city"],
    mergedTags["addr:postcode"],
  ].filter(Boolean);

  return {
    facilityId: params.facilityId,
    facilityName: mergedTags.official_name || mergedTags.name || params.name,
    category,
    address: addressParts.length > 0 ? addressParts.join(", ") : googleAddress,
    website: targetWebsite,
    openingHours: osmHours ?? googleHours,
    operator: mergedTags.operator ?? null,
    emergencyDepartment: mergedTags.emergency === "yes" ? "yes" : mergedTags.emergency === "no" ? "no" : "unconfirmed",
    contacts: finalContacts,
    primaryContact: finalContacts[0] ?? null,
    hasConflict,
    conflictSummary: hasConflict
      ? `Multiple numbers reported (${[...distinctNumbers].join(" vs ")}); verify source before calling.`
      : undefined,
    freshness: "live",
    providersChecked,
    retrievedAt: nowIso,
  };
}
