import { describe, expect, it, vi, afterEach } from "vitest";
import { classifyFacilitySubcategory, deduplicateFacilities, isExcludedEmergencyFeature } from "@/lib/safety/classification";
import { isEmergencyShortCode, normalizePhoneNumber } from "@/lib/safety/phone";
import { matchFacilityIdentity, enrichFacilityContacts, isSafePublicHttpUrl } from "@/lib/providers/emergency-enrichment";
import { computeRoute } from "@/lib/providers/routing";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Emergency facility classification & deduplication", () => {
  it("excludes hospital entrances, gates, and parking from standalone hospital results", () => {
    expect(isExcludedEmergencyFeature("JLNM Hospital Gate Entrance", { amenity: "hospital" })).toBe(true);
    expect(isExcludedEmergencyFeature("SMHS Parking", { amenity: "hospital" })).toBe(true);
    expect(isExcludedEmergencyFeature("JLNM Hospital", { amenity: "hospital" })).toBe(false);
    expect(classifyFacilitySubcategory("JLNM Hospital Gate Entrance", { amenity: "hospital" })).toBe("hospital_entrance");
  });

  it("distinguishes specialized hospitals from general hospitals and emergency departments", () => {
    expect(classifyFacilitySubcategory("Leprosy Hospital", { amenity: "hospital" })).toBe("specialized_hospital");
    expect(classifyFacilitySubcategory("Kidney Hospital", { amenity: "hospital" })).toBe("specialized_hospital");
    expect(classifyFacilitySubcategory("SMHS Hospital", { amenity: "hospital", emergency: "yes" })).toBe("emergency_department");
    expect(classifyFacilitySubcategory("JLNM Hospital", { amenity: "hospital" })).toBe("general_hospital");
  });

  it("merges duplicate facilities and prefers Overpass records with richer tags", () => {
    const deduped = deduplicateFacilities([
      { id: "osm-N-1", name: "JLNM Hospital", category: "hospital", group: "emergency", lat: 34.101, lng: 74.822, tags: { amenity: "hospital" }, source: "OpenStreetMap via Photon" },
      { id: "osm-W-2", name: "JLNM Hospital", category: "hospital", group: "emergency", lat: 34.1012, lng: 74.8221, tags: { amenity: "hospital", phone: "+911942452013", emergency: "yes" }, source: "OpenStreetMap via Overpass" },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].id).toBe("osm-W-2");
    expect(deduped[0].tags.phone).toBe("+911942452013");
  });
});

describe("Phone normalization & short-code handling", () => {
  it("preserves emergency short codes without prepending country codes", () => {
    expect(isEmergencyShortCode("112")).toBe(true);
    expect(normalizePhoneNumber("112", "IN")).toMatchObject({ normalized: "112", isShortCode: true, valid: true });
    expect(normalizePhoneNumber("911", "US")).toMatchObject({ normalized: "911", isShortCode: true, valid: true });
  });

  it("normalizes regional landline numbers to international E.164 format", () => {
    expect(normalizePhoneNumber("0194-2452013", "IN")).toMatchObject({
      normalized: "+911942452013",
      international: "+911942452013",
      isShortCode: false,
      valid: true,
    });
  });
});

describe("Facility identity matching & multi-provider enrichment", () => {
  it("rejects distant or mismatched facility candidates", () => {
    expect(
      matchFacilityIdentity({
        targetName: "JLNM Hospital",
        targetLat: 34.101,
        targetLng: 74.822,
        candidateName: "JLNM Hospital Rainawari",
        candidateLat: 34.1015,
        candidateLng: 74.8224,
      }).matched
    ).toBe(true);

    expect(
      matchFacilityIdentity({
        targetName: "JLNM Hospital",
        targetLat: 34.101,
        targetLng: 74.822,
        candidateName: "JLNM Hospital",
        candidateLat: 34.25,
        candidateLng: 74.95,
      }).matched
    ).toBe(false);
  });

  it("enriches an OSM facility with Overpass tags and flags conflicting provider numbers", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      if (url.includes("overpass")) {
        return new Response(
          JSON.stringify({
            elements: [
              {
                id: 999,
                type: "way",
                tags: {
                  name: "Test Hospital Srinagar",
                  amenity: "hospital",
                  "contact:phone": "+911942450001",
                  phone: "+911942450002",
                  emergency: "yes",
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });

    const enriched = await enrichFacilityContacts({
      facilityId: "osm-W-999",
      name: "Test Hospital Srinagar",
      lat: 34.094,
      lng: 74.848,
      forceRefresh: true,
    });

    expect(enriched.contacts.length).toBe(2);
    expect(enriched.hasConflict).toBe(true);
    expect(enriched.contacts[0].verificationStatus).toBe("conflicting");
    expect(enriched.emergencyDepartment).toBe("yes");
  });

  it("does not assign generic national 100 helpline to an individual police station", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 404 }));
    const enriched = await enrichFacilityContacts({
      facilityId: "osm-N-123456",
      name: "Police Station Nehru Park Boulevard",
      lat: 34.08923,
      lng: 74.84596,
      jurisdiction: { countryCode: "IN", state: "Jammu and Kashmir", city: "Srinagar" },
      forceRefresh: true,
    });
    expect(enriched.contacts).toEqual([]);
  });
});

describe("Security SSRF & routing edge-case regressions", () => {
  it("blocks private, loopback, and metadata URLs in official website retrieval", () => {
    expect(isSafePublicHttpUrl("https://srinagar.nic.in/helpline/")).toBe(true);
    expect(isSafePublicHttpUrl("http://127.0.0.1:3000/api/health")).toBe(false);
    expect(isSafePublicHttpUrl("http://localhost:5432")).toBe(false);
    expect(isSafePublicHttpUrl("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isSafePublicHttpUrl("http://10.0.0.5/admin")).toBe(false);
    expect(isSafePublicHttpUrl("file:///etc/passwd")).toBe(false);
  });

  it("handles identical origin and destination without calling external routing providers", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const route = await computeRoute({
      originLat: 34.094,
      originLng: 74.848,
      originName: "Dal Gate",
      destLat: 34.094,
      destLng: 74.848,
      destName: "Dal Gate",
      mode: "driving",
    });
    expect(route.distanceKm).toBe(0);
    expect(route.durationMinutes).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
