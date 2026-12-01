import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as nearby } from "@/app/api/geo/nearby/route";
import { GET as search } from "@/app/api/geo/search/route";
import { fetchNearbyPoiBundle, searchGlobalPlaces } from "@/lib/providers/geocoding";
import { getPlaceImage } from "@/lib/providers/place-images";
import type { DestinationRecord } from "@/lib/types/geo";

const fort = {
  id: "dest-hari-parbat",
  category: "heritage",
  name: "Hari Parbat Fort",
  tags: [],
} as unknown as DestinationRecord;

vi.mock("@/lib/db/database", () => ({
  getDb: () => ({
    getAllDestinations: () => [fort],
    getHierarchyNodes: () => [],
    searchDestinations: () => [],
    getRoadsByCity: () => [],
  }),
}));
vi.mock("@/lib/db/postgres", () => ({
  pgFindNearbyDestinations: async () => [],
}));
vi.mock("@/lib/cache/cache-manager", () => ({
  cacheManager: {
    getOrFetch: async (options: { fetcher: () => Promise<unknown> }) => ({
      data: await options.fetcher(),
      cacheHit: false,
      freshness: "live",
      fetchedAt: "2026-10-20T10:00:00.000Z",
    }),
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("nearby discovery", () => {
  it("queries the requested radius and excludes centroids outside it", async () => {
    const fetcher = vi.fn(async () => Response.json({ elements: [
      { id: 32, type: "way", center: { lat: 34.18, lon: 74.82 }, tags: { name: "Mapped houseboat", tourism: "guest_house", opening_hours: "24/7" } },
      { id: 94, type: "node", lat: 34.32, lon: 74.82, tags: { name: "Outside radius", tourism: "hotel" } },
      { id: 67, type: "node", lat: 34.12, lon: 74.82, tags: { name: "Restaurant", amenity: "restaurant" } },
    ] }));
    vi.stubGlobal("fetch", fetcher);
    const result = await fetchNearbyPoiBundle({ lat: 34.1, lng: 74.82, radiusMeters: 12_000, category: "hotels" });
    expect(result.records.map((place) => [place.id, place.name, place.tags.opening_hours])).toEqual([
      ["osm-way-32", "Mapped houseboat", "24/7"],
    ]);
    expect(result.coverage).toMatchObject({ state: "available", freshness: "recent" });
    expect(fetcher).toHaveBeenCalledWith("https://overpass-api.de/api/interpreter", expect.objectContaining({
      body: expect.any(URLSearchParams),
    }));
    const options = (fetcher.mock.calls as unknown as [string, RequestInit][])[0]?.[1];
    expect((options?.body as URLSearchParams).get("data")).toContain("(around:12000,34.1,74.82)");
  });

  it("distinguishes a failed provider from an empty mapping result", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    expect((await fetchNearbyPoiBundle({ lat: 34.1, lng: 74.82 })).coverage.state).toBe("unavailable");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ elements: [] })));
    const result = await fetchNearbyPoiBundle({ lat: 34.1, lng: 74.82 });
    expect(result.records).toEqual([]);
    expect(result.coverage.state).toBe("available");
  });

  it("rejects absent geographic parameters instead of assuming zero coordinates", async () => {
    expect((await nearby(new NextRequest("http://localhost/api/geo/nearby"))).status).toBe(400);
    expect((await search(new NextRequest("http://localhost/api/geo/search?mode=browser_areas&lat=&lng=0"))).status).toBe(400);
  });

  it("finds the documented local name even when autocomplete is offline", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const result = await searchGlobalPlaces("Koh-e-Maran");
    expect(result.localDestinations).toContainEqual(fort);
    expect(result.globalPlaces).toEqual([]);
  });

  it("links a timed and sourced photo to the Commons file credit and rejects local wiki uploads", async () => {
    const image = "https://upload.wikimedia.org/wikipedia/commons/thumb/c/c4/Hari_Parbat.jpg/330px-Hari_Parbat.jpg";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ title: "Hari Parbat", thumbnail: { source: image } })));
    expect(await getPlaceImage({ name: "Hari Parbat" })).toMatchObject({
      imageUrl: image,
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Hari_Parbat.jpg",
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      title: "Restricted image",
      thumbnail: { source: "https://upload.wikimedia.org/wikipedia/en/c/c4/Restricted.jpg" },
    })));
    expect(await getPlaceImage({ name: "Restricted image" })).toBeNull();
  });
});
