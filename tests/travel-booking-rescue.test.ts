import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { runAutonomousAgent } from "@/lib/ai/agent";
import { classifySpeedRatio } from "@/lib/providers/traffic-observations";
import { triageAnimalRescueIncident } from "@/lib/safety/animal-rescue";
import { POST as bookingsPost, GET as bookingsGet } from "@/app/api/bookings/route";
import { POST as rescuePost, GET as rescueGet } from "@/app/api/safety/rescue-reports/route";
import { POST as travelDiscoverPost } from "@/app/api/travel/discover/route";
import { POST as tickPost } from "@/app/api/automation/tick/route";
import { getDb } from "@/lib/db/database";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe("Travel Discovery, Booking Approval, Animal Rescue & Traffic QA (Scenarios 1–9)", () => {
  it("Scenario 1 (Iconic Places): discovers verified landmarks near Dal Lake without fabricating fees", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ elements: [] }), { status: 200 }));

    const res = await travelDiscoverPost(
      new NextRequest("http://localhost:3000/api/travel/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify({ kind: "iconic", destination: "Dal Lake", citySlug: "srinagar" }),
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; places: Array<{ name: string; source: string; entryFee: string | null }> };
    expect(json.ok).toBe(true);
    expect(json.places.length).toBeGreaterThan(0);
    expect(json.places[0].source).toBeTruthy();
  });

  it("Scenario 2 & 9 (Hotel Discovery + Missing Partner API Mode B Fallback): discovers stays & discloses Mode B honestly", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          elements: [
            {
              type: "node",
              id: 7001,
              lat: 34.095,
              lon: 74.842,
              tags: {
                name: "Boulevard Heritage Lodge",
                tourism: "hotel",
                parking: "yes",
                internet_access: "wlan",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const payload = await runAutonomousAgent({
      message: "Find a hotel near Dal Lake in Srinagar for two adults, with parking and heating, below ₹3,000 per night.",
      citySlug: "srinagar",
    });
    expect(payload.toolExecutions.some((t) => t.tool === "discover_accommodations")).toBe(true);
    expect(payload.reply).toMatch(/Mode B|referr|OpenStreetMap|Est\. ₹/i);
    expect(payload.reply).not.toMatch(/Confirmed booking code #/i);
  });

  it("Scenario 3 (Hotel Booking Mandatory Approval & Idempotency): requires approval before referral & deduplicates", async () => {
    const idem = `idem-hotel-${Date.now()}`;
    const body = {
      action: "prepare",
      idempotencyKey: idem,
      citySlug: "srinagar",
      propertyName: "Dal View Houseboat",
      checkIn: "2026-12-15",
      checkOut: "2026-12-17",
      adults: 2,
      rooms: 1,
      estimatedNightlyInr: 2500,
    };

    const req1 = await bookingsPost(
      new NextRequest("http://localhost:3000/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify(body),
      })
    );
    expect(req1.status).toBe(200);
    const first = (await req1.json()) as {
      ok: boolean;
      deduplicated: boolean;
      record: { id: string; status: string; requiresApproval: boolean; confirmationRef: string | null };
    };
    expect(first.ok).toBe(true);
    expect(first.deduplicated).toBe(false);
    expect(first.record.status).toBe("awaiting_approval");
    expect(first.record.requiresApproval).toBe(true);
    expect(first.record.confirmationRef).toBeNull();

    const req2 = await bookingsPost(
      new NextRequest("http://localhost:3000/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify(body),
      })
    );
    const second = (await req2.json()) as { deduplicated: boolean; record: { id: string } };
    expect(second.deduplicated).toBe(true);
    expect(second.record.id).toBe(first.record.id);

    const approveRes = await bookingsPost(
      new NextRequest("http://localhost:3000/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify({ action: "approve_referral", id: first.record.id }),
      })
    );
    const approved = (await approveRes.json()) as { booking: { status: string; confirmationRef: string | null } };
    expect(approved.booking.status).toBe("referred");
    expect(approved.booking.confirmationRef).toBeNull();

    const listRes = await bookingsGet();
    expect(listRes.status).toBe(200);
  });

  it("Scenario 4 (Restaurant & Regional Food): returns Kashmiri Wazwan & eateries without inventing live tables", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ elements: [] }), { status: 200 }));

    const payload = await runAutonomousAgent({
      message: "Find nearby restaurants serving Kashmiri Wazwan and traditional Kahwa.",
      citySlug: "srinagar",
    });
    expect(payload.toolExecutions.some((t) => t.tool === "discover_restaurants")).toBe(true);
    expect(payload.reply).toMatch(/Wazwan/i);
    expect(payload.reply).toMatch(/never fabricates table availability/i);
  });

  it("Scenario 5 (Complete 3-Day Travel Plan): generates ₹20,000 budget breakdown with alternatives & disclaimers", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ elements: [] }), { status: 200 }));

    const payload = await runAutonomousAgent({
      message: "Plan a 3-day trip to Kashmir for two adults with a ₹20,000 budget, including hotels and itinerary.",
      citySlug: "srinagar",
    });
    expect(payload.toolExecutions.some((t) => t.tool === "plan_travel_itinerary")).toBe(true);
    expect(payload.reply).toMatch(/Estimated Expense Plan/i);
    expect(payload.reply).toMatch(/not guaranteed live prices/i);
  });

  it("Scenario 6 & 7 (Animal Rescue & Wildlife Safety): discovers vets, redacts contact, enforces consent & safe distance", async () => {
    const wildlifeTriage = triageAnimalRescueIncident({
      category: "wildlife_rescue",
      animalType: "Injured leopard cub",
      description: "Spotted near forest perimeter edge limping near road",
    });
    expect(wildlifeTriage.isWildlife).toBe(true);
    expect(wildlifeTriage.urgency).toBe("critical");
    expect(wildlifeTriage.safetyGuidance).toMatch(/safe distance|Do NOT approach/i);
    expect(wildlifeTriage.classificationNote).toMatch(/NOT a veterinary medical diagnosis/i);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ elements: [] }), { status: 200 }));
    const orgRes = await rescueGet(
      new NextRequest("http://localhost:3000/api/safety/rescue-reports?mode=orgs&lat=34.0837&lng=74.7973&citySlug=srinagar")
    );
    expect(orgRes.status).toBe(200);
    const orgJson = (await orgRes.json()) as { organizations: Array<{ id: string; phone: string | null }> };
    expect(orgJson.organizations.some((o) => o.phone === "1962")).toBe(true);

    // Requires consent before confirmed submission
    const rejectedNoConsent = await rescuePost(
      new NextRequest("http://localhost:3000/api/safety/rescue-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify({
          citySlug: "srinagar",
          category: "injured_stray",
          animalType: "Stray dog",
          description: "Limping near Boulevard crossing away from traffic lanes.",
          locationLabel: "Boulevard Crossing",
          reporterContact: "+919876543210",
          consentGiven: false,
          confirmedByUser: true,
        }),
      })
    );
    expect(rejectedNoConsent.status).toBe(400);

    // Confirmed draft with privacy redaction and honest status
    const saved = await rescuePost(
      new NextRequest("http://localhost:3000/api/safety/rescue-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost:3000", host: "localhost:3000" },
        body: JSON.stringify({
          idempotencyKey: `rsc-test-${Date.now()}`,
          citySlug: "srinagar",
          category: "wildlife_rescue",
          animalType: "Black bear sighting injured",
          description: "Seen near Dachigam trailhead buffer fence line at dusk.",
          lat: 34.14,
          lng: 74.91,
          locationLabel: "Dachigam Perimeter Buffer",
          organizationId: "official-jk-wildlife",
          organizationName: "Department of Wildlife Protection, J&K",
          organizationPhone: null,
          reporterContact: "+919876543210",
          consentGiven: true,
          confirmedByUser: true,
        }),
      })
    );
    expect(saved.status).toBe(201);
    const savedJson = (await saved.json()) as {
      record: { lat: number | null; lng: number | null; reporterContactRedacted: string; status: string };
      dispatchHonestyNote: string;
    };
    expect(savedJson.record.lat).toBeNull(); // Wildlife coordinates masked
    expect(savedJson.record.reporterContactRedacted).toMatch(/^\*+10$/);
    expect(savedJson.record.status).toBe("unable_to_contact");
    expect(savedJson.dispatchHonestyNote).toMatch(/does NOT/i);
  });

  it("Scenario 8 (Background Sync Without n8n): /api/automation/tick runs natively even with N8N_WEBHOOK_URL unset", async () => {
    delete process.env.N8N_WEBHOOK_URL;
    delete process.env.N8N_API_KEY;
    process.env.N8N_WEBHOOK_SECRET = "native-cron-secret-32chars-min-ok";
    const db = getDb();
    const s = db.upsertAgentSchedule({
      name: "Native Zero-n8n Schedule",
      citySlug: "srinagar",
      prompt: "Check today's weather in Srinagar",
      intervalMinutes: 60,
      n8nEnabled: false,
      enabled: true,
    });
    (db as unknown as { db: { prepare: (q: string) => { run: (...a: unknown[]) => void } } }).db
      .prepare("UPDATE agent_schedules SET next_run_at = ? WHERE id = ?")
      .run("2020-01-01T00:00:00.000Z", s.id);

    const res = await tickPost(
      new NextRequest("http://localhost:3000/api/automation/tick", {
        method: "POST",
        headers: { "x-webhook-secret": process.env.N8N_WEBHOOK_SECRET },
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; executedCount: number };
    expect(json.ok).toBe(true);
    expect(json.executedCount).toBeGreaterThanOrEqual(1);
    db.deleteAgentSchedule(s.id);
  });

  it("Traffic Jam Visualization Logic: classifies free-flow vs moderate vs congested vs severe vs standstill speeds accurately", () => {
    expect(classifySpeedRatio(36, 40)).toBe("smooth");
    expect(classifySpeedRatio(24, 40)).toBe("moderate");
    expect(classifySpeedRatio(14, 40)).toBe("congested");
    expect(classifySpeedRatio(8, 40)).toBe("severe");
    expect(classifySpeedRatio(4, 40)).toBe("very_slow");
  });
});
