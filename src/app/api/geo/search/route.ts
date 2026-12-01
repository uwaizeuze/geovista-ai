import { type NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/auth/session";
import {
  findNearbyLocalities,
  reverseGeocodeArea,
  searchGlobalPlaces,
  type SearchCategoryFilter,
} from "@/lib/providers/geocoding";

const VALID_CATEGORIES = new Set<SearchCategoryFilter>([
  "all", "places", "restaurants", "hotels", "roads", "landmarks", "areas",
]);

export async function GET(request: NextRequest) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 80) || "local";
  if (!checkRateLimit(`search:${ip}`, 60).allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const params = request.nextUrl.searchParams;
  const mode = params.get("mode");
  if (mode === "browser_areas" || mode === "context") {
    const latRaw = params.get("lat");
    const lngRaw = params.get("lng");
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (!latRaw?.trim() || !lngRaw?.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)
      || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return NextResponse.json({ error: "Invalid coordinates" }, { status: 400 });
    }
    if (mode === "context") {
      const area = await reverseGeocodeArea(lat, lng);
      return NextResponse.json({ area, availability: area ? "available" : "unavailable" });
    }
    return NextResponse.json(await findNearbyLocalities({ lat, lng }));
  }

  const q = params.get("q")?.trim() ?? "";
  const citySlug = params.get("citySlug") || undefined;
  if (q.length > 160 || (citySlug && citySlug.length > 100)) {
    return NextResponse.json({ error: "Search input is too long." }, { status: 400 });
  }
  const rawCat = (params.get("category") || "all") as SearchCategoryFilter;
  const category: SearchCategoryFilter = VALID_CATEGORIES.has(rawCat) ? rawCat : "all";
  return NextResponse.json(await searchGlobalPlaces(q, citySlug, category));
}
