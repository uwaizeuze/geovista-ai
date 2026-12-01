import { describe, expect, it, vi } from "vitest";
import { AI_TOOLS } from "@/lib/ai/tools";
import { runAutonomousAgent } from "@/lib/ai/agent";
import { getEnvDiagnostics, getServerEnv } from "@/lib/config/env";
import {
  checkRateLimit,
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/auth/session";
import { cacheManager } from "@/lib/cache/cache-manager";
import { getDb } from "@/lib/db/database";
import { getCityIntelligenceBundle } from "@/lib/providers/orchestrator";
import { getTrafficIntelligence } from "@/lib/providers/traffic";
import { searchGlobalPlaces } from "@/lib/providers/geocoding";
import { haversineDistanceKm } from "@/lib/utils";

describe("GeoVista AI Platform Verification", () => {
  it("computes accurate WGS84 distances in Srinagar", () => {
    // Lal Chowk (34.0712, 74.8106) to Dal Lake (34.1068, 74.8632)
    const km = haversineDistanceKm(34.0712, 74.8106, 34.1068, 74.8632);
    expect(km).toBeGreaterThan(5.0);
    expect(km).toBeLessThan(7.5);
  });

  it("seeds Srinagar flagship landmarks and multi-city global hierarchy", () => {
    const db = getDb();
    const cities = db.getCities();
    const slugs = cities.map((c) => c.slug);
    expect(slugs).toContain("srinagar");
    expect(slugs).toContain("manali");
    expect(slugs).toContain("tokyo");
    expect(slugs).toContain("paris");
    expect(slugs).toContain("new-york");

    const srinagarDests = db.getDestinationsByCity("srinagar");
    expect(srinagarDests.length).toBeGreaterThanOrEqual(18);
    const names = srinagarDests.map((d) => d.slug);
    for (const required of [
      "dal-lake",
      "jhelum-river",
      "zabarwan-mountain-range",
      "nishat-bagh",
      "shalimar-bagh",
      "hazratbal-shrine",
      "lal-chowk",
      "boulevard-road",
      "pari-mahal",
      "shankaracharya-hill",
    ]) {
      expect(names).toContain(required);
    }
  });

  it("enforces strict traffic honesty when commercial keys are absent", async () => {
    const liveAttempt = await getTrafficIntelligence({
      citySlug: "srinagar",
      simulate: false,
    });
    if (!process.env.TOMTOM_API_KEY && !process.env.HERE_API_KEY) {
      expect(liveAttempt.coverageStatus).toBe("unavailable");
      expect(liveAttempt.isSimulated).toBe(false);
      expect(liveAttempt.corridors.every((c) => c.trafficLevel === "unknown")).toBe(true);
    }

    const simulated = await getTrafficIntelligence({
      citySlug: "srinagar",
      simulate: true,
    });
    expect(simulated.isSimulated).toBe(true);
    expect(simulated.freshness).toBe("simulated");
    expect(simulated.corridors.some((c) => c.trafficLevel !== "unknown")).toBe(true);
  });

  it("simulates traffic on mapped roads in an unseeded area", async () => {
    const coordinates = [[77.2091, 28.6291], [77.211, 28.6302]];
    const fetchRoads = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      elements: [{
        id: 123,
        tags: { name: "Test Road" },
        geometry: coordinates.map(([lon, lat]) => ({ lon, lat })),
      }],
    }));
    try {
      const result = await getTrafficIntelligence({
        citySlug: "test-unseeded-simulation",
        lat: 28.6291,
        lng: 77.2091,
        simulate: true,
      });
      expect(result.coverageStatus).toBe("simulated");
      expect(result.corridors).toMatchObject([
        { name: "Test Road", coordinates, isSimulated: true, trafficLevel: "smooth" },
      ]);
    } finally {
      fetchRoads.mockRestore();
    }
  });

  it("answers a GPS travel-time prompt with the fastest traffic-aware route and alternatives", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "test-routing-key");
    const route = (seconds: number, category: string, longitude: number) => ({
      summary: { lengthInMeters: 8200, travelTimeInSeconds: seconds, trafficDelayInSeconds: 120 },
      legs: [{ points: [
        { latitude: 34.08, longitude: 74.81 },
        { latitude: 34.10, longitude },
      ] }],
      sections: [{ sectionType: "TRAFFIC", simpleCategory: category }],
    });
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      routes: [route(960, "ROAD_WORK", 74.85), route(720, "JAM", 74.87)],
    }));
    try {
      const result = await runAutonomousAgent({
        citySlug: "srinagar",
        message: "How much time from here to Dal Lake?",
        context: { userPosition: { lat: 34.08, lng: 74.81 } },
      });
      expect(String(request.mock.calls[0][0])).toContain("34.08,74.81");
      expect(String(request.mock.calls[0][0])).toContain("maxAlternatives=2");
      expect(result.reply).toContain("12 minutes with traffic");
      expect(result.reply).toContain("Alternative 1 takes about 16 minutes");
      expect(result.activeRoute?.incidents).toEqual(["jam"]);
      expect(result.activeRoute?.alternatives?.[0]?.incidents).toEqual(["road work"]);
    } finally {
      request.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("asks for a starting place when a voice route has no GPS permission", async () => {
    const result = await runAutonomousAgent({
      citySlug: "srinagar",
      message: "How much time from my location to Dal Lake?",
      context: { viewportCenter: [74.8, 34.1] },
    });
    expect(result.reply).toContain("Allow browser location access");
    expect(result.activeRoute).toBeNull();
  });

  it("filters out expired events using current timestamp", () => {
    const db = getDb();
    const active = db.getActiveEvents("srinagar", new Date("2026-11-29T12:00:00+05:30"));
    expect(active.length).toBeGreaterThan(0);
    for (const evt of active) {
      expect(Date.parse(evt.endDate)).toBeGreaterThanOrEqual(
        Date.parse("2026-11-29T12:00:00+05:30")
      );
    }
  });

  it("hashes passwords, signs HMAC tokens, rejects tampering, and rate-limits", () => {
    const hash = hashPassword("SecretPass!2026");
    expect(verifyPassword("SecretPass!2026", hash)).toBe(true);
    expect(verifyPassword("WrongPass", hash)).toBe(false);

    const token = signSessionToken({ id: "user-123", role: "admin" });
    const parsed = verifySessionToken(token);
    expect(parsed?.uid).toBe("user-123");
    expect(parsed?.role).toBe("admin");

    // Tampered payload must be rejected
    const [, sig] = token.split(".");
    const tampered = `${Buffer.from(JSON.stringify({ uid: "user-123", role: "user", exp: Date.now() + 99999 })).toString("base64url")}.${sig}`;
    expect(verifySessionToken(tampered)).toBeNull();

    const key = `test-rl-${Date.now()}`;
    expect(checkRateLimit(key, 2).allowed).toBe(true);
    expect(checkRateLimit(key, 2).allowed).toBe(true);
    expect(checkRateLimit(key, 2).allowed).toBe(false);
  });

  it("deduplicates concurrent cache requests", async () => {
    let calls = 0;
    const key = `dedupe-${Date.now()}`;
    const [a, b, c] = await Promise.all([
      cacheManager.getOrFetch({
        key,
        providerId: "test-dedupe",
        ttlSeconds: 60,
        fetcher: async () => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 40));
          return { val: 42 };
        },
      }),
      cacheManager.getOrFetch({
        key,
        providerId: "test-dedupe",
        ttlSeconds: 60,
        fetcher: async () => {
          calls += 1;
          return { val: 99 };
        },
      }),
      cacheManager.getOrFetch({
        key,
        providerId: "test-dedupe",
        ttlSeconds: 60,
        fetcher: async () => {
          calls += 1;
          return { val: 100 };
        },
      }),
    ]);
    expect(calls).toBe(1);
    expect(a.data.val).toBe(42);
    expect(b.data.val).toBe(42);
    expect(c.data.val).toBe(42);
  });

  it("registers structured AI agent tools and runs end-to-end tool plans", async () => {
    const expectedTools = [
      "search_destinations",
      "find_nearby_places",
      "get_location_details",
      "get_live_weather",
      "get_traffic_conditions",
      "get_road_incidents",
      "get_road_status",
      "get_route",
      "get_distance",
      "get_local_events",
      "get_popular_places",
      "get_travel_recommendations",
      "create_itinerary",
    ];
    for (const name of expectedTools) {
      expect(AI_TOOLS[name]).toBeDefined();
    }

    const itineraryResp = await runAutonomousAgent({
      message: "Plan a three-day Kashmir trip",
      citySlug: "srinagar",
    });
    expect(itineraryResp.toolExecutions.some((t) => t.tool === "create_itinerary")).toBe(true);
    expect(itineraryResp.requiresConfirmation?.actionType).toBe("save_itinerary");
    expect(itineraryResp.referencedDestinations.length).toBeGreaterThan(0);

    const routeResp = await runAutonomousAgent({
      message: "What is the fastest route from Lal Chowk to Nishat Bagh?",
      citySlug: "srinagar",
    });
    expect(routeResp.toolExecutions.some((t) => t.tool === "get_route")).toBe(true);
    expect(routeResp.activeRoute).not.toBeNull();
    expect(routeResp.mapActions.some((a) => a.type === "showRoute")).toBe(true);

    const flyResp = await runAutonomousAgent({
      message: "Fly to Hazratbal Shrine.",
      citySlug: "srinagar",
    });
    expect(flyResp.toolExecutions.some((t) => t.tool === "get_location_details")).toBe(true);
    expect(flyResp.mapActions.some((a) => a.type === "flyTo")).toBe(true);
    expect(flyResp.mapActions.some((a) => a.type === "openPopup")).toBe(true);

    const contextNearby = await runAutonomousAgent({
      message: "Which tourist attractions are nearby?",
      citySlug: "srinagar",
      context: {
        selectedDestinationSlug: "dal-lake",
        selectedDestinationName: "Dal Lake",
      },
    });
    expect(contextNearby.toolExecutions.some((t) => t.tool === "find_nearby_places")).toBe(true);
    expect(contextNearby.referencedDestinations.length).toBeGreaterThan(0);

    const roadSearch = await searchGlobalPlaces("Boulevard", "srinagar", "roads");
    expect(roadSearch.localRoads.some((r) => r.name.includes("Boulevard"))).toBe(true);

    const imageQueryResp = await runAutonomousAgent({
      message: "Show me an image of Dal Lake.",
      citySlug: "srinagar",
    });
    expect(imageQueryResp.toolExecutions.some((t) => t.tool === "get_location_details")).toBe(true);
    expect(imageQueryResp.mapActions.some((a) => a.type === "openPopup")).toBe(true);
    expect(imageQueryResp.referencedDestinations[0]?.slug).toBe("dal-lake");
  });

  it("dynamically resolves custom global area intelligence, hotels, daily hubs, and area prompts beyond Srinagar", async () => {
    expect(AI_TOOLS.analyze_area_intelligence).toBeDefined();
    expect(AI_TOOLS.find_nearby_places.jsonSchema.properties.category.enum).toContain("hotels");
    expect(AI_TOOLS.find_nearby_places.jsonSchema.properties.category.enum).toContain("daily_essentials");

    const customBundle = await getCityIntelligenceBundle({
      citySlug: "srinagar",
      lat: 28.6315,
      lng: 77.2167,
      placeName: "Connaught Place",
      includeAreaPois: false,
    });
    expect(customBundle.city.name).toBe("Connaught Place");
    expect(customBundle.areaContext?.isCustomArea).toBe(true);
    expect(customBundle.destinations).toEqual([]);

    const areaResp = await runAutonomousAgent({
      message: "Show traffic, hotels and daily local commuter hubs around Connaught Place",
      citySlug: "srinagar",
      context: {
        viewportName: "Connaught Place",
        viewportCenter: [77.2167, 28.6315],
        viewportZoom: 14,
      },
    });
    expect(areaResp.reply.length).toBeGreaterThan(20);
    expect(areaResp.toolExecutions.length).toBeGreaterThan(0);
    expect(areaResp.mapActions.some((a) => a.type === "flyTo")).toBe(true);
  });

  it("validates environment config, trims secrets, rejects placeholders, and never leaks secrets in diagnostics", () => {
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevSecret = process.env.AUTH_SECRET;
    process.env.GEMINI_API_KEY = "  test-key-value  ";
    process.env.AUTH_SECRET = "replace-with-32-plus-char-random-secret";

    try {
      const cfg = getServerEnv();
      expect(cfg.geminiApiKey).toBe("test-key-value");
      expect(cfg.authSecretIsStrong).toBe(false);

      const diag = JSON.stringify(getEnvDiagnostics());
      expect(diag).not.toContain("test-key-value");
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevSecret;
    }
  });
});
