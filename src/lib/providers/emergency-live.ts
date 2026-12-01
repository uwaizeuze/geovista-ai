import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv } from "@/lib/config/env";
import { contactsFor } from "@/lib/emergency";
import type { ReverseGeocodedArea } from "@/lib/providers/geocoding";
import type { DataFreshnessStatus } from "@/lib/types/geo";

export interface LiveEmergencyContact {
  country: string;
  scope: string;
  name: string;
  number: string;
  source: string;
  verifiedOn: string;
  freshness: DataFreshnessStatus;
  primary?: boolean;
  state?: string;
  locality?: string;
}

export interface LiveEmergencyContactsResult {
  contacts: LiveEmergencyContact[];
  sources: string[];
  freshness: DataFreshnessStatus;
  fetchedAt: string;
}

const PRIMARY_NUMBERS = new Set(["112", "911", "999", "000", "110"]);

function sanitizeDialNumber(raw: string): string | null {
  const cleaned = raw.replace(/\(Fax\)/gi, "").trim().split("/")[0]?.trim() ?? "";
  const compact = cleaned.replace(/[\s().-]/g, "");
  if (/^\+?\d{3,15}$/.test(compact)) return compact;
  return null;
}

function inferServiceName(num: string, qualLabel?: string): string {
  if (qualLabel && qualLabel.trim().length > 1) {
    return qualLabel.trim().replace(/^./, (c) => c.toUpperCase());
  }
  switch (num) {
    case "112":
    case "911":
    case "999":
    case "000":
      return "National emergency response";
    case "100":
    case "110":
    case "17":
      return "Police";
    case "101":
    case "18":
      return "Fire & rescue";
    case "102":
    case "108":
    case "15":
    case "119":
      return "Ambulance";
    default:
      return "Emergency helpline";
  }
}

async function fetchWikidataEmergencyNumbers(countryCode: string): Promise<LiveEmergencyContact[]> {
  const code = countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return [];

  const sparql = `
SELECT DISTINCT ?num ?countryLabel ?qualLabel ?refUrl WHERE {
  ?country wdt:P297 "${code}" .
  ?country p:P2852 ?stmt .
  ?stmt ps:P2852 ?numEntity .
  ?numEntity rdfs:label ?num . FILTER(LANG(?num) = "en")
  OPTIONAL { ?country rdfs:label ?countryLabel . FILTER(LANG(?countryLabel) = "en") }
  OPTIONAL { ?stmt pq:P518 ?qual . ?qual rdfs:label ?qualLabel . FILTER(LANG(?qualLabel) = "en") }
  OPTIONAL { ?stmt prov:wasDerivedFrom/pr:P854 ?refUrl . }
} LIMIT 25`;

  const res = await fetch(
    `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
    {
      headers: {
        Accept: "application/sparql-results+json",
        "User-Agent": "GeoVista-AI-Emergency-Lookup/1.0 (https://geovista.ai)",
      },
      signal: AbortSignal.timeout(7000),
    }
  );
  if (!res.ok) throw new Error(`Wikidata HTTP ${res.status}`);

  const json = (await res.json()) as {
    results?: {
      bindings?: Array<{
        num?: { value?: string };
        countryLabel?: { value?: string };
        qualLabel?: { value?: string };
        refUrl?: { value?: string };
      }>;
    };
  };

  const today = new Date().toISOString().slice(0, 10);
  const byNum = new Map<string, LiveEmergencyContact>();

  for (const row of json.results?.bindings ?? []) {
    const num = sanitizeDialNumber(row.num?.value ?? "");
    if (!num) continue;
    const refUrl = row.refUrl?.value;
    const safeSource =
      refUrl && /^https?:\/\//i.test(refUrl)
        ? refUrl
        : `https://www.wikidata.org/wiki/Special:Search?search=${encodeURIComponent(code + " emergency number")}`;

    if (!byNum.has(num)) {
      byNum.set(num, {
        country: code,
        scope: row.countryLabel?.value || code,
        name: inferServiceName(num, row.qualLabel?.value),
        number: num,
        source: safeSource,
        verifiedOn: today,
        freshness: "live",
        primary: PRIMARY_NUMBERS.has(num),
      });
    }
  }

  return [...byNum.values()].sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary)));
}

export async function fetchSrinagarNicHelplines(): Promise<LiveEmergencyContact[]> {
  const url = "https://srinagar.nic.in/helpline/";
  const res = await fetch(url, {
    headers: { "User-Agent": "GeoVista-AI-Emergency-Lookup/1.0" },
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`srinagar.nic.in HTTP ${res.status}`);
  const html = await res.text();
  const today = new Date().toISOString().slice(0, 10);
  const contacts: LiveEmergencyContact[] = [];

  for (const match of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...match[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
      c[1].replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim()
    );
    if (cells.length < 2) continue;
    const label = cells[0];
    const rawNum = cells[1];
    if (!label || !rawNum || (/fax/i.test(rawNum) && !rawNum.includes("/"))) continue;
    let dial = sanitizeDialNumber(rawNum);
    if (!dial) continue;
    // Prefix Srinagar STD code +91194 for 7-digit landline numbers from srinagar.nic.in
    if (/^\d{7}$/.test(dial)) {
      dial = `+91194${dial}`;
    }
    if (/^(fax|email|website|address|sl\.?\s*no)/i.test(label)) {
      continue;
    }
    contacts.push({
      country: "IN",
      scope: "Srinagar (Govt. NIC)",
      name: label,
      number: dial,
      source: url,
      verifiedOn: today,
      freshness: "live",
      state: "Jammu and Kashmir",
      locality: "Srinagar",
    });
  }

  return contacts;
}

export async function procureLiveEmergencyContacts(
  area: Partial<ReverseGeocodedArea>
): Promise<LiveEmergencyContactsResult> {
  const code = area.countryCode?.trim().toUpperCase() || "";
  const localityText = [area.city, area.district, area.name, area.state].filter(Boolean).join(" ").toLowerCase();
  const isSrinagar = /srinagar|dal lake|lal chowk|hazratbal|nishat|shalimar/i.test(localityText);

  const sources: string[] = [];
  const collected: LiveEmergencyContact[] = [];
  let anyLive = false;
  let anyCached = false;
  let latestFetchedAt = new Date().toISOString();

  if (/^[A-Z]{2}$/.test(code)) {
    try {
      const wd = await cacheManager.getOrFetch({
        key: `emergency-wikidata-v1:${code}`,
        providerId: "osm-nominatim",
        ttlSeconds: 86_400,
        fetcher: () => fetchWikidataEmergencyNumbers(code),
      });
      if (wd.data.length > 0) {
        sources.push("Wikidata Public Emergency Registry (ITU)");
        latestFetchedAt = wd.fetchedAt;
        if (wd.cacheHit) anyCached = true;
        else anyLive = true;
        collected.push(
          ...wd.data.map((c) => ({
            ...c,
            freshness: (wd.cacheHit ? "cached" : "live") as DataFreshnessStatus,
          }))
        );
      }
    } catch {
      // Continue to regional / offline fallback
    }
  }

  if (code === "IN" && isSrinagar) {
    try {
      const sri = await cacheManager.getOrFetch({
        key: "emergency-nic-srinagar-v1",
        providerId: "osm-nominatim",
        ttlSeconds: 43_200,
        fetcher: fetchSrinagarNicHelplines,
      });
      if (sri.data.length > 0) {
        sources.push("District Srinagar Official Portal (srinagar.nic.in)");
        latestFetchedAt = sri.fetchedAt;
        if (sri.cacheHit) anyCached = true;
        else anyLive = true;
        collected.push(
          ...sri.data.map((c) => ({
            ...c,
            freshness: (sri.cacheHit ? "cached" : "live") as DataFreshnessStatus,
          }))
        );
      }
    } catch {
      // Continue
    }
  }

  // Merge offline verified directory only for missing numbers or if live sources returned empty
  const fallback = contactsFor(area);
  const byNumber = new Map<string, LiveEmergencyContact>();
  for (const item of collected) {
    if (!byNumber.has(item.number)) byNumber.set(item.number, item);
  }
  for (const item of fallback) {
    if (!byNumber.has(item.number)) {
      byNumber.set(item.number, { ...item, freshness: "cached" });
    }
  }

  const finalContacts = [...byNumber.values()].sort(
    (a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary))
  );

  return {
    contacts: finalContacts,
    sources: sources.length > 0 ? sources : fallback.length > 0 ? ["Verified Offline Emergency Directory"] : [],
    freshness: anyLive ? "live" : anyCached ? "cached" : fallback.length > 0 ? "cached" : "unavailable",
    fetchedAt: latestFetchedAt,
  };
}

export interface FacilityPhoneResult {
  phone: string | null;
  source: string | null;
  sourceUrl: string | null;
  freshness: DataFreshnessStatus;
}

export async function procureFacilityPhone(params: {
  name: string;
  city?: string;
  lat: number;
  lng: number;
  wikidata?: string;
  website?: string;
}): Promise<FacilityPhoneResult> {
  const { name, city = "", lat, lng, wikidata, website } = params;
  const env = getServerEnv();

  // 1. Google Places API (if GOOGLE_MAPS_API_KEY is configured)
  if (env.googleMapsApiKey) {
    try {
      const searchUrl = new URL("https://maps.googleapis.com/maps/api/place/textsearch/json");
      searchUrl.search = new URLSearchParams({
        query: `${name} ${city}`.trim(),
        location: `${lat},${lng}`,
        radius: "3000",
        key: env.googleMapsApiKey,
      }).toString();
      const sRes = await fetch(searchUrl, { signal: AbortSignal.timeout(5000) });
      if (sRes.ok) {
        const sJson = (await sRes.json()) as { results?: Array<{ place_id?: string }> };
        const placeId = sJson.results?.[0]?.place_id;
        if (placeId) {
          const dUrl = new URL("https://maps.googleapis.com/maps/api/place/details/json");
          dUrl.search = new URLSearchParams({
            place_id: placeId,
            fields: "formatted_phone_number,international_phone_number,url",
            key: env.googleMapsApiKey,
          }).toString();
          const dRes = await fetch(dUrl, { signal: AbortSignal.timeout(5000) });
          if (dRes.ok) {
            const dJson = (await dRes.json()) as {
              result?: { international_phone_number?: string; formatted_phone_number?: string; url?: string };
            };
            const phone = sanitizeDialNumber(
              dJson.result?.international_phone_number ?? dJson.result?.formatted_phone_number ?? ""
            );
            if (phone) {
              return {
                phone,
                source: "Google Places Directory",
                sourceUrl: dJson.result?.url ?? null,
                freshness: "live",
              };
            }
          }
        }
      }
    } catch {
      // Continue to free public sources
    }
  }

  // 2. Wikidata entity P1329 (official phone number) if OSM record has wikidata tag
  if (wikidata && /^Q\d+$/i.test(wikidata.trim())) {
    try {
      const qid = wikidata.trim().toUpperCase();
      const res = await fetch(`https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`, {
        headers: { "User-Agent": "GeoVista-AI/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          entities?: Record<string, { claims?: { P1329?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }>;
        };
        const raw = json.entities?.[qid]?.claims?.P1329?.[0]?.mainsnak?.datavalue?.value;
        const phone = raw ? sanitizeDialNumber(raw) : null;
        if (phone) {
          return {
            phone,
            source: "Wikidata Official Registry",
            sourceUrl: `https://www.wikidata.org/wiki/${qid}`,
            freshness: "live",
          };
        }
      }
    } catch {
      // Continue
    }
  }

  // 3. Facility's own official website (if listed on OSM)
  if (website && /^https?:\/\//i.test(website.trim())) {
    try {
      const res = await fetch(website.trim(), {
        headers: { "User-Agent": "GeoVista-AI/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const html = await res.text();
        const telMatch = /href=["']tel:([+\d\s().-]{6,20})["']/i.exec(html);
        const phone = telMatch ? sanitizeDialNumber(telMatch[1]) : null;
        if (phone) {
          return {
            phone,
            source: "Official Facility Website",
            sourceUrl: website.trim(),
            freshness: "live",
          };
        }
      }
    } catch {
      // Continue
    }
  }

  // 4. Live Srinagar Government Portal match
  if (/srinagar|kashmir|rainawari|hazratbal|lal chowk/i.test(`${name} ${city}`)) {
    try {
      const sri = await cacheManager.getOrFetch({
        key: "emergency-nic-srinagar-v1",
        providerId: "osm-nominatim",
        ttlSeconds: 43_200,
        fetcher: fetchSrinagarNicHelplines,
      });
      const tokens = name.toLowerCase().split(/\s+/).filter((t) => t.length > 3 && !/^(hospital|police|station|gate|entrance)$/i.test(t));
      const hit = sri.data.find((entry) =>
        tokens.some((tok) => entry.name.toLowerCase().includes(tok))
      );
      if (hit) {
        return {
          phone: hit.number,
          source: "District Srinagar Portal (srinagar.nic.in)",
          sourceUrl: hit.source,
          freshness: sri.cacheHit ? "cached" : "live",
        };
      }
    } catch {
      // Continue
    }
  }

  return { phone: null, source: null, sourceUrl: null, freshness: "unavailable" };
}
