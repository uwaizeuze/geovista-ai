import { cacheManager } from "@/lib/cache/cache-manager";
import { haversineDistanceKm } from "@/lib/utils";
import type { PlaceImageInfo } from "@/lib/types/geo";

const SLUG_TO_WIKIPEDIA_TITLE: Record<string, string> = {
  "dal-lake": "Dal Lake",
  "jhelum-river": "Jhelum River",
  "zabarwan-mountain-range": "Zabarwan Range",
  "shankaracharya-hill": "Shankaracharya Temple",
  "pari-mahal": "Pari Mahal",
  "nishat-bagh": "Nishat Bagh",
  "shalimar-bagh": "Shalimar Bagh, Srinagar",
  "chashme-shahi": "Chashme Shahi",
  "indira-gandhi-tulip-garden": "Indira Gandhi Memorial Tulip Garden",
  "hazratbal-shrine": "Hazratbal Shrine",
  "lal-chowk": "Lal Chowk",
  "boulevard-road": "Dal Lake",
  "hari-parbat-fort": "Hari Parbat",
  "jamia-masjid-srinagar": "Jamia Masjid, Srinagar",
  "nigeen-lake": "Nigeen Lake",
  "char-chinar-island": "Char Chinar",
  "residency-road-kashmiri-cuisine": "Kashmiri cuisine",
  "nehru-park-dal-lake": "Dal Lake",
  "dachigam-national-park": "Dachigam National Park",
  gulmarg: "Gulmarg",
  pahalgam: "Pahalgam",
  sonamarg: "Sonamarg",
  "manali-mall-road": "Manali, Himachal Pradesh",
  "hadimba-devi-temple": "Hidimba Devi Temple",
  "tokyo-tower": "Tokyo Tower",
  "shibuya-crossing": "Shibuya Crossing",
  "eiffel-tower": "Eiffel Tower",
  "louvre-museum": "Louvre",
  "times-square": "Times Square",
  "central-park": "Central Park",
};

const CONTEXTUAL_PHOTO_SLUGS = new Set([
  "boulevard-road", "residency-road-kashmiri-cuisine", "nehru-park-dal-lake", "manali-mall-road",
]);

function commonsFilePage(imageUrl: string): string | null {
  try {
    const url = new URL(imageUrl);
    if (url.protocol !== "https:" || url.hostname !== "upload.wikimedia.org" || !url.pathname.startsWith("/wikipedia/commons/")) return null;
    const parts = url.pathname.split("/");
    const file = parts[3] === "thumb" ? parts.at(-2) : parts.at(-1);
    return file ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(decodeURIComponent(file))}` : null;
  } catch {
    return null;
  }
}

async function fetchWikipediaSummaryImage(title: string, coords: { lat?: number; lng?: number }): Promise<PlaceImageInfo | null> {
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    title.replace(/\s+/g, "_")
  )}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(3500),
    headers: {
      "User-Agent": "GeoVista-AI-Digital-Twin/1.0 (https://geovista.ai)",
      Accept: "application/json",
    },
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    title?: string;
    extract?: string;
    thumbnail?: { source?: string };
    originalimage?: { source?: string };
    type?: string;
    coordinates?: { lat: number; lon: number };
  };
  if (json.type === "disambiguation") return null;
  if (coords.lat !== undefined && coords.lng !== undefined && json.coordinates &&
    haversineDistanceKm(coords.lat, coords.lng, json.coordinates.lat, json.coordinates.lon) > 15) return null;
  const img = json.thumbnail?.source || json.originalimage?.source;
  const sourceUrl = img ? commonsFilePage(img) : null;
  if (!img || !sourceUrl) return null;

  return {
    imageUrl: img,
    thumbnailUrl: json.thumbnail?.source,
    title: json.title || title,
    extract: json.extract,
    sourceUrl,
    attribution: "Wikimedia Commons · photo credit & license",
  };
}

async function fetchWikipediaGeosearchImage(
  lat: number,
  lng: number
): Promise<PlaceImageInfo | null> {
  const url = new URL("https://en.wikipedia.org/w/api.php");
  url.searchParams.set("action", "query");
  url.searchParams.set("generator", "geosearch");
  url.searchParams.set("ggscoord", `${lat}|${lng}`);
  url.searchParams.set("ggsradius", "2500");
  url.searchParams.set("ggslimit", "5");
  url.searchParams.set("prop", "pageimages|info");
  url.searchParams.set("piprop", "thumbnail");
  url.searchParams.set("pithumbsize", "900");
  url.searchParams.set("pilicense", "free");
  url.searchParams.set("inprop", "url");
  url.searchParams.set("format", "json");

  const res = await fetch(url.toString(), {
    signal: AbortSignal.timeout(3500),
    headers: {
      "User-Agent": "GeoVista-AI-Digital-Twin/1.0 (https://geovista.ai)",
      Accept: "application/json",
    },
  });
  if (!res.ok) return null;

  const json = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          thumbnail?: { source?: string };
        }
      >;
    };
  };
  const pages = Object.values(json.query?.pages ?? {});
  const hit = pages.find((page) => page.thumbnail?.source && commonsFilePage(page.thumbnail.source));
  const sourceUrl = hit?.thumbnail?.source ? commonsFilePage(hit.thumbnail.source) : null;
  if (!hit?.thumbnail?.source || !sourceUrl) return null;

  return {
    imageUrl: hit.thumbnail.source,
    thumbnailUrl: hit.thumbnail.source,
    title: hit.title || "Nearby Location",
    isNearby: true,
    sourceUrl,
    attribution: "Wikimedia Commons · photo credit & license",
  };
}

export async function getPlaceImage(params: {
  name: string;
  slug?: string;
  lat?: number;
  lng?: number;
}): Promise<PlaceImageInfo | null> {
  const slugKey = (params.slug || params.name).toLowerCase().trim();
  const cacheKey = `place-img-v3:${slugKey}:${params.lat?.toFixed(3) ?? ""}:${params.lng?.toFixed(3) ?? ""}`;

  try {
    const res = await cacheManager.getOrFetch<PlaceImageInfo | null>({
      key: cacheKey,
      providerId: "wikimedia",
      ttlSeconds: 21600,
      fetcher: async () => {
        const mappedTitle = params.slug ? SLUG_TO_WIKIPEDIA_TITLE[params.slug] : undefined;
        const cleanName = params.name.split("&")[0]?.trim() || params.name;

        const candidates = Array.from(
          new Set([mappedTitle, params.name, cleanName].filter((x): x is string => Boolean(x)))
        );

        for (const title of candidates) {
          const hit = await fetchWikipediaSummaryImage(title, params).catch(() => null);
          if (hit) return { ...hit, isNearby: params.slug ? CONTEXTUAL_PHOTO_SLUGS.has(params.slug) : undefined };
        }

        if (params.lat !== undefined && params.lng !== undefined) {
          const geoHit = await fetchWikipediaGeosearchImage(params.lat, params.lng).catch(() => null);
          if (geoHit) return geoHit;
        }

        return null;
      },
    });
    return res.data;
  } catch {
    return null;
  }
}
