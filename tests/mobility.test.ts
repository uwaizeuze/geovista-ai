import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/geo/route/route";
import { cacheManager } from "@/lib/cache/cache-manager";
import { computeRoute } from "@/lib/providers/routing";
import { decodeFlexiblePolyline } from "@/lib/providers/transit";
import { classifySpeedRatio, parseTomTomIncidents } from "@/lib/providers/traffic-observations";
import { getTrafficIntelligence } from "@/lib/providers/traffic";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const sampleTrip = {
  originLat: 34.10819,
  originLng: 74.81277,
  originName: "Start",
  destLat: 34.12611,
  destLng: 74.90877,
  destName: "End",
  forceRefresh: true,
};

describe("traffic and incident provenance", () => {
  it("distinguishes stationary traffic from missing speed measurements", () => {
    expect([0, 8, 20, 35, 55, 95].map((current) => classifySpeedRatio(current, 100))).toEqual([
      "very_slow", "very_slow", "severe", "congested", "moderate", "smooth",
    ]);
    expect(classifySpeedRatio(15, 0)).toBe("unknown");
  });

  it("drops expired, future and unlocated reports without inventing locations or timestamps", () => {
    const report = { geometry: { coordinates: [74.81, 34.08] }, properties: { id: "accident-1", iconCategory: 1, timeValidity: "present" } };
    const incidents = parseTomTomIncidents([
      report,
      { ...report, properties: { ...report.properties, id: "expired", endTime: "2026-11-28T12:00:00Z" } },
      { ...report, properties: { ...report.properties, id: "future", startTime: "2026-12-01T12:00:00Z" } },
      { ...report, geometry: { coordinates: [] } },
    ], "srinagar", "2026-11-30T12:00:00Z");
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ type: "accident", id: "accident-1", lng: 74.81, lat: 34.08, reportedAt: null });
  });

  it("marks empty incident responses separately and marks repeated provider geometry as cached", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "test-key");
    vi.stubEnv("HERE_API_KEY", "");
    vi.stubEnv("REDIS_URL", "");
    cacheManager.clear("traffic-flow-v3:tomtom:fixture-traffic");
    cacheManager.clear("incidents-v2:tomtom:fixture-traffic");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("incidentDetails")) return Response.json({ incidents: [] });
      return Response.json({ flowSegmentData: {
        confidence: 0.8, currentSpeed: 0, freeFlowSpeed: 40,
        coordinates: { coordinate: [{ latitude: 34.05, longitude: 74.80 }, { latitude: 34.06, longitude: 74.81 }] },
      } });
    });
    const params = { citySlug: "fixture-traffic", lat: 34.05, lng: 74.80 };
    const first = await getTrafficIntelligence(params);
    expect(first).toMatchObject({ coverageStatus: "partial", freshness: "live", incidentCoverage: "empty_response" });
    expect(first.corridors).toHaveLength(1);
    expect(first.corridors[0]).toMatchObject({
      coordinates: [[74.8, 34.05], [74.81, 34.06]],
      trafficLevel: "very_slow",
      confidence: 0.8,
    });
    const second = await getTrafficIntelligence(params);
    expect(second).toMatchObject({ freshness: "cached", corridors: [{ freshness: "cached" }] });
  });
});

describe("navigation modes and stops", () => {
  it("rejects absent or empty coordinates before contacting a routing provider", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const missing = await GET(new NextRequest("http://localhost/api/geo/route?originLat=34&originLng=74&destLat=35"));
    const blank = await POST(new NextRequest("http://localhost/api/geo/route", {
      method: "POST", body: JSON.stringify({ ...sampleTrip, originLng: " " }),
    }));
    expect(missing.status).toBe(400);
    expect(blank.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends requested active-travel mode and waypoints to TomTom without claiming live driving times", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "test-key");
    vi.stubEnv("REDIS_URL", "");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      routes: [{
        summary: { lengthInMeters: 3000, travelTimeInSeconds: 900 },
        legs: [{ points: [{ latitude: 34, longitude: 74 }, { latitude: 35, longitude: 75 }] }],
      }],
    }));
    const response = await POST(new NextRequest("http://localhost/api/geo/route", {
      method: "POST",
      body: JSON.stringify({ ...sampleTrip, mode: "cycling", waypoints: [{ lat: 34.11, lng: 74.85, name: "Via" }] }),
    }));
    const url = new URL(String(fetchSpy.mock.calls[0][0]));
    expect(url.pathname).toContain(":34.11,74.85:");
    expect(url.searchParams.get("travelMode")).toBe("bicycle");
    expect(url.searchParams.get("traffic")).toBe("false");
    expect(await response.json()).toMatchObject({ mode: "cycling", durationMinutes: 15, trafficAdjustedMinutes: null, waypoints: [{ name: "Via" }] });
  });

  it("does not substitute a driving route or invent an ETA for an unsupported travel mode", async () => {
    vi.stubEnv("TOMTOM_API_KEY", "");
    vi.stubEnv("REDIS_URL", "");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await computeRoute({ ...sampleTrip, mode: "walking" });
    expect(result).toMatchObject({ mode: "walking", freshness: "unavailable", durationMinutes: 0, geometry: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("decodes HERE route positions as map longitude/latitude pairs", () => {
    expect(decodeFlexiblePolyline("BFoz5xJ67i1B1B7PzIhaxL7Y")).toEqual([
      [8.69821, 50.10228], [8.69567, 50.10201], [8.6915, 50.10063], [8.68752, 50.09878],
    ]);
  });
});
