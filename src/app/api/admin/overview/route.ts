import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { hasTrustedMutationOrigin, readBoundedJson } from "@/lib/auth/request";
import { getCurrentUser } from "@/lib/auth/session";
import { cacheManager } from "@/lib/cache/cache-manager";
import { getDb } from "@/lib/db/database";
import { getProviderHealthList } from "@/lib/providers/orchestrator";

async function assertAdmin() {
  const user = await getCurrentUser();
  if (!user) {
    return { error: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };
  }
  if (user.role !== "admin") {
    return { error: NextResponse.json({ error: "Admin role required" }, { status: 403 }) };
  }
  return { user };
}

export async function GET() {
  const gate = await assertAdmin();
  if (gate.error) return gate.error;

  const db = getDb();
  return NextResponse.json({
    adminUser: gate.user,
    storageMode: db.storageMode,
    cities: db.getCities(),
    hierarchyNodes: db.getHierarchyNodes(),
    destinations: db.getAllDestinations(),
    assets3d: db.list3DAssets(),
    providers: getProviderHealthList(),
    providerConfigs: db.getProviderConfigs(),
    agentLogs: db.getRecentAgentLogs(30),
    reports: db.listUserReports(),
    users: db.listUsers(),
    timestamp: new Date().toISOString(),
  });
}

const adminActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_provider"),
    providerId: z.string().min(1).max(80),
    refreshIntervalSec: z.number().int().min(30).max(86400),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("clear_cache"),
    prefix: z.string().max(120).optional(),
  }),
  z.object({
    action: z.literal("moderate_report"),
    reportId: z.string().min(1),
    status: z.enum(["approved", "rejected"]),
  }),
  z.object({
    action: z.literal("update_user_role"),
    userId: z.string().min(1),
    role: z.enum(["user", "moderator", "admin"]),
  }),
  z.object({
    action: z.literal("add_destination"),
    citySlug: z.string().min(1),
    name: z.string().min(2).max(120),
    category: z.enum([
      "lake",
      "river",
      "mountain",
      "garden",
      "landmark",
      "heritage",
      "shrine",
      "market",
      "neighbourhood",
      "bridge",
      "road",
      "restaurant",
      "park",
      "viewpoint",
    ]),
    districtName: z.string().min(2).max(100),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    elevationMeters: z.number().min(-500).max(9000),
    summary: z.string().min(5).max(300),
  }),
  z.object({
    action: z.literal("add_city"),
    name: z.string().min(2).max(80),
    countryCode: z.string().length(2),
    timezone: z.string().min(2).max(64),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    elevationMeters: z.number().min(-500).max(9000),
    summary: z.string().min(5).max(300),
  }),
]);

export async function POST(request: NextRequest) {
  if (!hasTrustedMutationOrigin(request)) {
    return NextResponse.json({ error: "Forbidden request origin" }, { status: 403 });
  }
  const gate = await assertAdmin();
  if (gate.error) return gate.error;

  const { data: body, oversized } = await readBoundedJson(request, 32768);
  if (oversized) return NextResponse.json({ error: "Request body is too large" }, { status: 413 });
  const parsed = adminActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid admin payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const db = getDb();
  const payload = parsed.data;

  switch (payload.action) {
    case "update_provider":
      db.updateProviderConfig(payload.providerId, payload.refreshIntervalSec, payload.enabled);
      cacheManager.configureProvider(payload.providerId, payload.refreshIntervalSec);
      return NextResponse.json({ ok: true });

    case "clear_cache": {
      const cleared = cacheManager.clear(payload.prefix);
      return NextResponse.json({ ok: true, cleared });
    }

    case "moderate_report":
      db.moderateReport(payload.reportId, payload.status);
      return NextResponse.json({ ok: true });

    case "update_user_role":
      db.updateUserRole(payload.userId, payload.role);
      return NextResponse.json({ ok: true });

    case "add_destination": {
      const slug = payload.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      db.upsertDestination({
        id: `dest-${slug}-${Date.now().toString(36)}`,
        slug,
        citySlug: payload.citySlug,
        districtName: payload.districtName,
        name: payload.name,
        category: payload.category,
        lat: payload.lat,
        lng: payload.lng,
        elevationMeters: payload.elevationMeters,
        summary: payload.summary,
        description: payload.summary,
        tags: [payload.category, payload.citySlug],
        bestSeason: "Year-round",
        visitingHours: "Check local schedule",
        provenance: "real_geographical",
        coordinateSource: "Admin Console Entry",
        has3dTwin: false,
        popularity: {
          searchFrequency: 0,
          platformInteractions: 0,
          ratingScore: null,
          ratingSource: null,
          visitationMetric: null,
          visitationSource: "Unavailable",
          aiRecommendationScore: 0.75,
          explanation: "Added via GeoVista Admin Console.",
        },
      });
      return NextResponse.json({ ok: true }, { status: 201 });
    }

    case "add_city": {
      const slug = payload.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      db.upsertCity({
        id: `city-${slug}`,
        slug,
        name: payload.name,
        level: "city",
        parentId: "world",
        countryCode: payload.countryCode.toUpperCase(),
        timezone: payload.timezone,
        center: [payload.lng, payload.lat],
        defaultZoom: 13.0,
        defaultPitch: 60,
        defaultBearing: 0,
        elevationMeters: payload.elevationMeters,
        summary: payload.summary,
        provenance: "real_geographical",
      });
      return NextResponse.json({ ok: true }, { status: 201 });
    }
  }
}
