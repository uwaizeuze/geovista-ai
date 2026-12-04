import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DESTINATIONS_SEED,
  HIERARCHY_SEED,
  PUBLIC_ADVISORIES_SEED,
  SRINAGAR_ROADS_SEED,
  VERIFIED_EVENTS_SEED,
} from "@/lib/data/srinagar-seed";
import type {
  DestinationRecord,
  HierarchyNode,
  LocalEventRecord,
  PublicAdvisoryRecord,
  RoadCorridorFeature,
} from "@/lib/types/geo";
import { DEVELOPMENT_EXPLORER_PASSWORD, getBootstrapAdmin, isProductionRuntime } from "@/lib/config/env";
import { haversineDistanceKm } from "@/lib/utils";

function hashSeedPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export interface DbUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: "user" | "moderator" | "admin";
  createdAt: string;
}

export interface SavedLocationEntry {
  id: string;
  userId: string;
  destinationId: string;
  notes: string;
  createdAt: string;
  destination?: DestinationRecord;
}

export interface ItineraryEntry {
  id: string;
  userId: string | null;
  citySlug: string;
  title: string;
  daysCount: number;
  plan: unknown;
  createdAt: string;
}

export interface AgentLogEntry {
  id: number;
  query: string;
  engine: string;
  toolsCalled: string[];
  success: boolean;
  errorMessage: string | null;
  durationMs: number;
  createdAt: string;
}

export interface UserReportEntry {
  id: string;
  citySlug: string;
  locationName: string;
  category: string;
  description: string;
  lat: number | null;
  lng: number | null;
  status: "pending" | "approved" | "rejected";
  submittedBy: string;
  createdAt: string;
}

export interface Asset3DRecord {
  id: string;
  destinationId: string | null;
  citySlug: string;
  name: string;
  assetType: string;
  provenance: string;
  license: string;
  lodLevels: number;
}

export interface AgentTaskEntry {
  id: string;
  citySlug: string;
  goal: string;
  status: "queued" | "planning" | "running" | "awaiting_approval" | "completed" | "failed" | "cancelled" | "quota_exhausted";
  engine: string;
  plan: string[];
  resultSummary: string;
  toolsCalled: string[];
  validationStatus: "pending" | "verified" | "partial" | "failed";
  idempotencyKey?: string | null;
  durationMs: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRunStepEntry {
  id: string;
  taskId: string;
  stepName: string;
  status: "started" | "completed" | "failed" | "awaiting_approval";
  detail: string;
  durationMs: number;
  createdAt: string;
}

export interface AgentScheduleEntry {
  id: string;
  name: string;
  citySlug: string;
  prompt: string;
  intervalMinutes: number;
  n8nEnabled: boolean;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
}

export interface AgentApprovalEntry {
  id: string;
  taskId: string;
  actionType: string;
  payload: Record<string, unknown>;
  summary: string;
  status: "pending" | "approved" | "rejected";
  reviewedBy: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface TravelItineraryRecord {
  id: string;
  userId: string | null;
  citySlug: string;
  title: string;
  daysCount: number;
  plan: Record<string, unknown>;
  createdAt: string;
}

export type BookingKind = "hotel" | "restaurant" | "activity" | "transport";
export type BookingRequestStatus =
  | "draft"
  | "awaiting_approval"
  | "referred"
  | "confirmed"
  | "cancelled"
  | "unavailable";

export interface BookingRequestRecord {
  id: string;
  idempotencyKey: string | null;
  userId: string | null;
  citySlug: string;
  kind: BookingKind;
  provider: string;
  propertyName: string;
  summary: Record<string, unknown>;
  estimatedTotalInr: number | null;
  confirmationRef: string | null;
  bookingUrl: string | null;
  status: BookingRequestStatus;
  requiresApproval: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type RescueReportStatus =
  | "draft"
  | "awaiting_confirmation"
  | "submitted"
  | "acknowledged"
  | "in_progress"
  | "resolved"
  | "unable_to_contact";

export interface RescueReportRecord {
  id: string;
  idempotencyKey: string | null;
  userId: string | null;
  citySlug: string;
  category: string;
  animalType: string;
  description: string;
  urgency: "critical" | "urgent" | "standard";
  lat: number | null;
  lng: number | null;
  locationLabel: string;
  organizationId: string | null;
  organizationName: string | null;
  organizationPhone: string | null;
  reporterContactRedacted: string | null;
  consentGiven: boolean;
  aiClassificationNote: string | null;
  safetyGuidance: string;
  status: RescueReportStatus;
  createdAt: string;
  updatedAt: string;
}

class GeoVistaDatabase {
  private db: DatabaseSync;
  public readonly storageMode: "sqlite_file" | "sqlite_memory";

  constructor() {
    let dbInstance: DatabaseSync;
    let mode: "sqlite_file" | "sqlite_memory" = "sqlite_file";
    try {
      if (process.env.VERCEL === "1" || process.env.AWS_LAMBDA_FUNCTION_NAME) {
        mode = "sqlite_memory";
        dbInstance = new DatabaseSync(":memory:");
      } else {
        const dataDir = path.join(process.cwd(), "data");
        fs.mkdirSync(dataDir, { recursive: true });
        const dbPath = path.join(dataDir, "geovista.db");
        dbInstance = new DatabaseSync(dbPath);
      }
    } catch {
      mode = "sqlite_memory";
      dbInstance = new DatabaseSync(":memory:");
    }
    this.db = dbInstance;
    this.storageMode = mode;
    this.migrate();
    this.seedIfNeeded();
  }

  private migrate(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hierarchy_nodes (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        level TEXT NOT NULL,
        parent_id TEXT,
        country_code TEXT NOT NULL,
        timezone TEXT NOT NULL,
        lng REAL NOT NULL,
        lat REAL NOT NULL,
        default_zoom REAL NOT NULL,
        default_pitch REAL NOT NULL,
        default_bearing REAL NOT NULL,
        elevation_meters REAL NOT NULL,
        bbox_json TEXT,
        summary TEXT NOT NULL,
        provenance TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS destinations (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        city_slug TEXT NOT NULL,
        district_name TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        elevation_meters REAL NOT NULL,
        summary TEXT NOT NULL,
        description TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        best_season TEXT NOT NULL,
        visiting_hours TEXT NOT NULL,
        provenance TEXT NOT NULL,
        coordinate_source TEXT NOT NULL,
        model_type TEXT,
        has_3d_twin INTEGER NOT NULL DEFAULT 0,
        search_frequency INTEGER NOT NULL DEFAULT 0,
        platform_interactions INTEGER NOT NULL DEFAULT 0,
        rating_score REAL,
        rating_source TEXT,
        visitation_metric INTEGER,
        visitation_source TEXT,
        ai_recommendation_score REAL NOT NULL DEFAULT 0.5,
        popularity_explanation TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_dest_city ON destinations(city_slug);
      CREATE INDEX IF NOT EXISTS idx_dest_coords ON destinations(lat, lng);

      CREATE TABLE IF NOT EXISTS roads (
        id TEXT PRIMARY KEY,
        city_slug TEXT NOT NULL,
        name TEXT NOT NULL,
        road_class TEXT NOT NULL,
        coordinates_json TEXT NOT NULL,
        length_km REAL NOT NULL,
        free_flow_speed_kmh REAL,
        notes TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        city_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        venue TEXT NOT NULL,
        lat REAL NOT NULL,
        lng REAL NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        status TEXT NOT NULL,
        source TEXT NOT NULL,
        source_url TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 1,
        description TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS public_advisories (
        id TEXT PRIMARY KEY,
        city_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        source TEXT NOT NULL,
        source_url TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        valid_until TEXT,
        status TEXT NOT NULL,
        summary TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_locations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        destination_id TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(user_id, destination_id)
      );

      CREATE TABLE IF NOT EXISTS travel_itineraries (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        city_slug TEXT NOT NULL,
        title TEXT NOT NULL,
        days_count INTEGER NOT NULL,
        plan_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provider_configs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        refresh_interval_sec INTEGER NOT NULL DEFAULT 300,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        query TEXT NOT NULL,
        engine TEXT NOT NULL,
        tools_called_json TEXT NOT NULL,
        success INTEGER NOT NULL,
        error_message TEXT,
        duration_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_reports (
        id TEXT PRIMARY KEY,
        city_slug TEXT NOT NULL,
        location_name TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        lat REAL,
        lng REAL,
        status TEXT NOT NULL DEFAULT 'pending',
        submitted_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS three_d_assets (
        id TEXT PRIMARY KEY,
        destination_id TEXT,
        city_slug TEXT NOT NULL,
        name TEXT NOT NULL,
        asset_type TEXT NOT NULL,
        provenance TEXT NOT NULL,
        license TEXT NOT NULL,
        lod_levels INTEGER NOT NULL DEFAULT 2
      );

      CREATE TABLE IF NOT EXISTS agent_tasks (
        id TEXT PRIMARY KEY,
        city_slug TEXT NOT NULL,
        goal TEXT NOT NULL,
        status TEXT NOT NULL,
        engine TEXT NOT NULL,
        plan_json TEXT NOT NULL,
        result_summary TEXT NOT NULL DEFAULT '',
        tools_called_json TEXT NOT NULL DEFAULT '[]',
        validation_status TEXT NOT NULL DEFAULT 'pending',
        idempotency_key TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        step_name TEXT NOT NULL,
        status TEXT NOT NULL,
        detail TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_schedules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        city_slug TEXT NOT NULL,
        prompt TEXT NOT NULL,
        interval_minutes INTEGER NOT NULL DEFAULT 60,
        n8n_enabled INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        next_run_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        summary TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewed_by TEXT,
        created_at TEXT NOT NULL,
        reviewed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS booking_requests (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE,
        user_id TEXT,
        city_slug TEXT NOT NULL,
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        property_name TEXT NOT NULL,
        summary_json TEXT NOT NULL DEFAULT '{}',
        estimated_total_inr REAL,
        confirmation_ref TEXT,
        booking_url TEXT,
        status TEXT NOT NULL,
        requires_approval INTEGER NOT NULL DEFAULT 1,
        approved_by TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rescue_reports (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT UNIQUE,
        user_id TEXT,
        city_slug TEXT NOT NULL,
        category TEXT NOT NULL,
        animal_type TEXT NOT NULL,
        description TEXT NOT NULL,
        urgency TEXT NOT NULL,
        lat REAL,
        lng REAL,
        location_label TEXT NOT NULL,
        organization_id TEXT,
        organization_name TEXT,
        organization_phone TEXT,
        reporter_contact_redacted TEXT,
        consent_given INTEGER NOT NULL DEFAULT 0,
        ai_classification_note TEXT,
        safety_guidance TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    try {
      this.db.exec("ALTER TABLE agent_tasks ADD COLUMN idempotency_key TEXT;");
    } catch {
      // Column already exists on fresh or migrated DB
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_agent_tasks_idem ON agent_tasks(idempotency_key);");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_booking_requests_user ON booking_requests(user_id, created_at);");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_rescue_reports_city ON rescue_reports(city_slug, status);");
  }

  private seedIfNeeded(): void {
    const now = new Date().toISOString();

    const admin = getBootstrapAdmin();
    if (admin) {
      const existing = this.db
        .prepare("SELECT id, email, password_hash FROM users WHERE id = 'user-admin-01'")
        .get();
      const emailOwner = this.findUserByEmail(admin.email);
      // A configured address can be occupied by an ordinary account. Leave that account untouched.
      if (!emailOwner || emailOwner.id === "user-admin-01") {
        if (!existing) {
          this.db.prepare(
            "INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)"
          ).run("user-admin-01", admin.email, "GeoVista Administrator", hashSeedPassword(admin.password), now);
        } else if (process.env.ADMIN_PASSWORD) {
          const [salt, keyHex] = String(existing.password_hash).split(":");
          const stored = Buffer.from(keyHex ?? "", "hex");
          const matches = salt && stored.length === 64 &&
            crypto.timingSafeEqual(crypto.scryptSync(admin.password, salt, 64), stored);
          if (!matches || String(existing.email) !== admin.email) {
            this.db.prepare("UPDATE users SET email = ?, password_hash = ? WHERE id = 'user-admin-01'")
              .run(admin.email, hashSeedPassword(admin.password));
          }
        }
      }
    }

    if (!isProductionRuntime() && !this.findUserByEmail("explorer@geovista.ai")) {
      this.db.prepare(
        "INSERT OR IGNORE INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'user', ?)"
      ).run("user-explorer-01", "explorer@geovista.ai", "Kashmir Explorer", hashSeedPassword(DEVELOPMENT_EXPLORER_PASSWORD), now);
    }

    const nodeCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM hierarchy_nodes").get()?.cnt as number) ?? 0
    );
    if (nodeCount === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO hierarchy_nodes (
          id, slug, name, level, parent_id, country_code, timezone,
          lng, lat, default_zoom, default_pitch, default_bearing,
          elevation_meters, bbox_json, summary, provenance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const n of HIERARCHY_SEED) {
        stmt.run(
          n.id,
          n.slug,
          n.name,
          n.level,
          n.parentId,
          n.countryCode,
          n.timezone,
          n.center[0],
          n.center[1],
          n.defaultZoom,
          n.defaultPitch,
          n.defaultBearing,
          n.elevationMeters,
          n.bbox ? JSON.stringify(n.bbox) : null,
          n.summary,
          n.provenance
        );
      }
    }

    const destCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM destinations").get()?.cnt as number) ?? 0
    );
    if (destCount === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO destinations (
          id, slug, city_slug, district_name, name, category,
          lat, lng, elevation_meters, summary, description, tags_json,
          best_season, visiting_hours, provenance, coordinate_source, model_type,
          has_3d_twin, search_frequency, platform_interactions, rating_score,
          rating_source, visitation_metric, visitation_source,
          ai_recommendation_score, popularity_explanation
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const d of DESTINATIONS_SEED) {
        stmt.run(
          d.id,
          d.slug,
          d.citySlug,
          d.districtName,
          d.name,
          d.category,
          d.lat,
          d.lng,
          d.elevationMeters,
          d.summary,
          d.description,
          JSON.stringify(d.tags),
          d.bestSeason,
          d.visitingHours,
          d.provenance,
          d.coordinateSource,
          d.modelType ?? null,
          d.has3dTwin ? 1 : 0,
          d.popularity.searchFrequency,
          d.popularity.platformInteractions,
          d.popularity.ratingScore,
          d.popularity.ratingSource,
          d.popularity.visitationMetric,
          d.popularity.visitationSource,
          d.popularity.aiRecommendationScore,
          d.popularity.explanation
        );
      }
    }

    const roadCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM roads").get()?.cnt as number) ?? 0
    );
    if (roadCount === 0) {
      const stmt = this.db.prepare(
        "INSERT INTO roads (id, city_slug, name, road_class, coordinates_json, length_km, free_flow_speed_kmh, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const r of SRINAGAR_ROADS_SEED) {
        stmt.run(
          r.id,
          r.citySlug,
          r.name,
          r.roadClass,
          JSON.stringify(r.coordinates),
          r.lengthKm,
          r.freeFlowSpeedKmh,
          r.notes
        );
      }
    }

    const eventCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM events").get()?.cnt as number) ?? 0
    );
    if (eventCount === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO events (
          id, city_slug, title, category, venue, lat, lng,
          start_date, end_date, status, source, source_url, verified, description
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const e of VERIFIED_EVENTS_SEED) {
        stmt.run(
          e.id,
          e.citySlug,
          e.title,
          e.category,
          e.venue,
          e.lat,
          e.lng,
          e.startDate,
          e.endDate,
          e.status,
          e.source,
          e.sourceUrl,
          e.verified ? 1 : 0,
          e.description
        );
      }
    }

    const advCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM public_advisories").get()?.cnt as number) ?? 0
    );
    if (advCount === 0) {
      const stmt = this.db.prepare(`
        INSERT INTO public_advisories (
          id, city_slug, title, category, severity, source, source_url,
          issued_at, valid_until, status, summary
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const a of PUBLIC_ADVISORIES_SEED) {
        stmt.run(
          a.id,
          a.citySlug,
          a.title,
          a.category,
          a.severity,
          a.source,
          a.sourceUrl,
          a.issuedAt,
          a.validUntil,
          a.status,
          a.summary
        );
      }
    }

    const assetCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM three_d_assets").get()?.cnt as number) ?? 0
    );
    if (assetCount === 0) {
      const seedAssets: Asset3DRecord[] = [
        {
          id: "asset-shankaracharya-3d",
          destinationId: "dest-shankaracharya",
          citySlug: "srinagar",
          name: "Shankaracharya Stone Spire & Basalt Crest",
          assetType: "procedural_3d",
          provenance: "procedural_3d",
          license: "GeoVista Procedural Parametric Model",
          lodLevels: 2,
        },
        {
          id: "asset-hazratbal-3d",
          destinationId: "dest-hazratbal",
          citySlug: "srinagar",
          name: "Hazratbal Marble Dome & Minaret",
          assetType: "procedural_3d",
          provenance: "procedural_3d",
          license: "GeoVista Procedural Parametric Model",
          lodLevels: 2,
        },
        {
          id: "asset-pari-mahal-3d",
          destinationId: "dest-pari-mahal",
          citySlug: "srinagar",
          name: "Pari Mahal Seven-Terrace Stone Pavilions",
          assetType: "procedural_3d",
          provenance: "procedural_3d",
          license: "GeoVista Procedural Parametric Model",
          lodLevels: 2,
        },
        {
          id: "asset-srinagar-osm-buildings",
          destinationId: null,
          citySlug: "srinagar",
          name: "OpenFreeMap / OSM Building Extrusions",
          assetType: "osm_extrusion",
          provenance: "osm_building_footprints",
          license: "ODbL OpenStreetMap Contributors",
          lodLevels: 3,
        },
      ];
      const stmt = this.db.prepare(
        "INSERT INTO three_d_assets (id, destination_id, city_slug, name, asset_type, provenance, license, lod_levels) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      );
      for (const asset of seedAssets) {
        stmt.run(
          asset.id,
          asset.destinationId,
          asset.citySlug,
          asset.name,
          asset.assetType,
          asset.provenance,
          asset.license,
          asset.lodLevels
        );
      }
    }

    const providerCount = Number(
      (this.db.prepare("SELECT COUNT(*) as cnt FROM provider_configs").get()?.cnt as number) ?? 0
    );
    if (providerCount === 0) {
      const defaults = [
        ["open-meteo", "Open-Meteo Live Weather & Elevation", "weather", 300],
        ["openweather", "OpenWeatherMap (Optional Key)", "weather", 300],
        ["weatherapi", "WeatherAPI (Optional Key)", "weather", 300],
        ["osm-nominatim", "OpenStreetMap Nominatim Geocoding", "geocoding", 3600],
        ["osm-overpass", "OpenStreetMap Overpass POI/GeoJSON", "tiles", 1800],
        ["osrm", "OSRM Open Road Routing Baseline", "routing", 600],
        ["tomtom", "TomTom Live Traffic Flow & Incidents", "traffic", 120],
        ["here", "HERE Traffic v7 Flow & Incidents", "traffic", 120],
        ["gemini", "Google Gemini Autonomous Agent", "ai", 0],
        ["openai", "OpenAI Tool-Calling Agent", "ai", 0],
      ] as const;
      const stmt = this.db.prepare(
        "INSERT INTO provider_configs (id, name, category, refresh_interval_sec, enabled, updated_at) VALUES (?, ?, ?, ?, 1, ?)"
      );
      for (const [id, name, cat, sec] of defaults) {
        stmt.run(id, name, cat, sec, now);
      }
    }
  }

  private mapRowToNode(row: Record<string, unknown>): HierarchyNode {
    return {
      id: String(row.id),
      slug: String(row.slug),
      name: String(row.name),
      level: row.level as HierarchyNode["level"],
      parentId: row.parent_id ? String(row.parent_id) : null,
      countryCode: String(row.country_code),
      timezone: String(row.timezone),
      center: [Number(row.lng), Number(row.lat)],
      defaultZoom: Number(row.default_zoom),
      defaultPitch: Number(row.default_pitch),
      defaultBearing: Number(row.default_bearing),
      elevationMeters: Number(row.elevation_meters),
      bbox: row.bbox_json ? (JSON.parse(String(row.bbox_json)) as [number, number, number, number]) : undefined,
      summary: String(row.summary),
      provenance: row.provenance as HierarchyNode["provenance"],
    };
  }

  private mapRowToDestination(row: Record<string, unknown>): DestinationRecord {
    return {
      id: String(row.id),
      slug: String(row.slug),
      citySlug: String(row.city_slug),
      districtName: String(row.district_name),
      name: String(row.name),
      category: row.category as DestinationRecord["category"],
      lat: Number(row.lat),
      lng: Number(row.lng),
      elevationMeters: Number(row.elevation_meters),
      summary: String(row.summary),
      description: String(row.description),
      tags: JSON.parse(String(row.tags_json)) as string[],
      bestSeason: String(row.best_season),
      visitingHours: String(row.visiting_hours),
      provenance: row.provenance as DestinationRecord["provenance"],
      coordinateSource: String(row.coordinate_source),
      modelType: (row.model_type ? String(row.model_type) : undefined) as DestinationRecord["modelType"],
      has3dTwin: Boolean(row.has_3d_twin),
      popularity: {
        searchFrequency: Number(row.search_frequency),
        platformInteractions: Number(row.platform_interactions),
        ratingScore: row.rating_score === null ? null : Number(row.rating_score),
        ratingSource: row.rating_source ? String(row.rating_source) : null,
        visitationMetric: row.visitation_metric === null ? null : Number(row.visitation_metric),
        visitationSource: row.visitation_source ? String(row.visitation_source) : null,
        aiRecommendationScore: Number(row.ai_recommendation_score),
        explanation: String(row.popularity_explanation),
      },
    };
  }

  getHierarchyNodes(): HierarchyNode[] {
    const rows = this.db.prepare("SELECT * FROM hierarchy_nodes ORDER BY level, name").all();
    return rows.map((r) => this.mapRowToNode(r));
  }

  getHierarchyNodeBySlug(slug: string): HierarchyNode | null {
    const row = this.db
      .prepare("SELECT * FROM hierarchy_nodes WHERE slug = ? OR id = ? LIMIT 1")
      .get(slug, slug);
    return row ? this.mapRowToNode(row) : null;
  }

  getCities(): HierarchyNode[] {
    const rows = this.db
      .prepare("SELECT * FROM hierarchy_nodes WHERE level = 'city' ORDER BY name")
      .all();
    return rows.map((r) => this.mapRowToNode(r));
  }

  getDestinationsByCity(citySlug: string): DestinationRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM destinations WHERE city_slug = ? ORDER BY ai_recommendation_score DESC, platform_interactions DESC"
      )
      .all(citySlug);
    return rows.map((r) => this.mapRowToDestination(r));
  }

  getAllDestinations(): DestinationRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM destinations ORDER BY ai_recommendation_score DESC")
      .all();
    return rows.map((r) => this.mapRowToDestination(r));
  }

  getDestinationBySlugOrId(identifier: string): DestinationRecord | null {
    const row = this.db
      .prepare("SELECT * FROM destinations WHERE slug = ? OR id = ? OR LOWER(name) = LOWER(?) LIMIT 1")
      .get(identifier, identifier, identifier);
    return row ? this.mapRowToDestination(row) : null;
  }

  searchDestinations(query: string, citySlug?: string): DestinationRecord[] {
    const q = `%${query.trim().toLowerCase()}%`;
    const rows = citySlug
      ? this.db
          .prepare(
            `SELECT * FROM destinations
             WHERE city_slug = ? AND (
               LOWER(name) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(category) LIKE ?
               OR LOWER(district_name) LIKE ? OR LOWER(tags_json) LIKE ?
             )
             ORDER BY ai_recommendation_score DESC, search_frequency DESC
             LIMIT 25`
          )
          .all(citySlug, q, q, q, q, q)
      : this.db
          .prepare(
            `SELECT * FROM destinations
             WHERE LOWER(name) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(category) LIKE ?
               OR LOWER(district_name) LIKE ? OR LOWER(tags_json) LIKE ? OR LOWER(city_slug) LIKE ?
             ORDER BY ai_recommendation_score DESC, search_frequency DESC
             LIMIT 25`
          )
          .all(q, q, q, q, q, q);
    return rows.map((r) => this.mapRowToDestination(r));
  }

  findNearbyDestinations(lat: number, lng: number, radiusKm = 10, limit = 10): Array<DestinationRecord & { distanceKm: number }> {
    const all = this.getAllDestinations();
    return all
      .map((d) => ({
        ...d,
        distanceKm: haversineDistanceKm(lat, lng, d.lat, d.lng),
      }))
      .filter((d) => d.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, limit);
  }

  recordSearch(destinationIds: string[]): void {
    const stmt = this.db.prepare(
      "UPDATE destinations SET search_frequency = search_frequency + 1 WHERE id = ?"
    );
    for (const id of destinationIds) {
      stmt.run(id);
    }
  }

  recordInteraction(destinationId: string): void {
    this.db
      .prepare("UPDATE destinations SET platform_interactions = platform_interactions + 1 WHERE id = ?")
      .run(destinationId);
  }

  upsertDestination(dest: DestinationRecord): void {
    this.db
      .prepare(
        `INSERT INTO destinations (
          id, slug, city_slug, district_name, name, category, lat, lng,
          elevation_meters, summary, description, tags_json, best_season,
          visiting_hours, provenance, coordinate_source, model_type, has_3d_twin,
          search_frequency, platform_interactions, rating_score, rating_source,
          visitation_metric, visitation_source, ai_recommendation_score, popularity_explanation
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          category = excluded.category,
          lat = excluded.lat,
          lng = excluded.lng,
          elevation_meters = excluded.elevation_meters,
          summary = excluded.summary,
          description = excluded.description,
          tags_json = excluded.tags_json,
          best_season = excluded.best_season,
          visiting_hours = excluded.visiting_hours,
          provenance = excluded.provenance`
      )
      .run(
        dest.id,
        dest.slug,
        dest.citySlug,
        dest.districtName,
        dest.name,
        dest.category,
        dest.lat,
        dest.lng,
        dest.elevationMeters,
        dest.summary,
        dest.description,
        JSON.stringify(dest.tags),
        dest.bestSeason,
        dest.visitingHours,
        dest.provenance,
        dest.coordinateSource,
        dest.modelType ?? null,
        dest.has3dTwin ? 1 : 0,
        dest.popularity.searchFrequency,
        dest.popularity.platformInteractions,
        dest.popularity.ratingScore,
        dest.popularity.ratingSource,
        dest.popularity.visitationMetric,
        dest.popularity.visitationSource,
        dest.popularity.aiRecommendationScore,
        dest.popularity.explanation
      );
  }

  upsertCity(city: HierarchyNode): void {
    this.db
      .prepare(
        `INSERT INTO hierarchy_nodes (
          id, slug, name, level, parent_id, country_code, timezone,
          lng, lat, default_zoom, default_pitch, default_bearing,
          elevation_meters, bbox_json, summary, provenance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          lng = excluded.lng,
          lat = excluded.lat,
          summary = excluded.summary,
          elevation_meters = excluded.elevation_meters`
      )
      .run(
        city.id,
        city.slug,
        city.name,
        city.level,
        city.parentId,
        city.countryCode,
        city.timezone,
        city.center[0],
        city.center[1],
        city.defaultZoom,
        city.defaultPitch,
        city.defaultBearing,
        city.elevationMeters,
        city.bbox ? JSON.stringify(city.bbox) : null,
        city.summary,
        city.provenance
      );
  }

  getRoadsByCity(citySlug: string): RoadCorridorFeature[] {
    const rows = this.db.prepare("SELECT * FROM roads WHERE city_slug = ?").all(citySlug);
    return rows.map((r) => ({
      id: String(r.id),
      citySlug: String(r.city_slug),
      name: String(r.name),
      roadClass: r.road_class as RoadCorridorFeature["roadClass"],
      coordinates: JSON.parse(String(r.coordinates_json)) as [number, number][],
      lengthKm: Number(r.length_km),
      freeFlowSpeedKmh: r.free_flow_speed_kmh === null ? null : Number(r.free_flow_speed_kmh),
      currentSpeedKmh: null,
      delayMinutes: null,
      trafficLevel: "unknown",
      freshness: "unavailable",
      isSimulated: false,
      source: "OpenStreetMap Geometry (No live probe feed configured)",
      observedAt: null,
      notes: String(r.notes),
    }));
  }

  /**
   * Returns only non-expired verified events relative to current time.
   */
  getActiveEvents(citySlug: string, referenceNow = new Date()): LocalEventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM events WHERE city_slug = ? AND verified = 1 ORDER BY start_date ASC")
      .all(citySlug);
    const nowMs = referenceNow.getTime();
    return rows
      .map((r) => ({
        id: String(r.id),
        citySlug: String(r.city_slug),
        title: String(r.title),
        category: r.category as LocalEventRecord["category"],
        venue: String(r.venue),
        lat: Number(r.lat),
        lng: Number(r.lng),
        startDate: String(r.start_date),
        endDate: String(r.end_date),
        status: r.status as LocalEventRecord["status"],
        source: String(r.source),
        sourceUrl: String(r.source_url),
        verified: Boolean(r.verified),
        description: String(r.description),
      }))
      .filter((evt) => {
        const endMs = Date.parse(evt.endDate);
        return Number.isNaN(endMs) || endMs >= nowMs;
      });
  }

  getActiveAdvisories(citySlug: string, referenceNow = new Date()): PublicAdvisoryRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM public_advisories WHERE city_slug = ? ORDER BY issued_at DESC")
      .all(citySlug);
    const nowMs = referenceNow.getTime();
    return rows
      .map((r) => ({
        id: String(r.id),
        citySlug: String(r.city_slug),
        title: String(r.title),
        category: r.category as PublicAdvisoryRecord["category"],
        severity: r.severity as PublicAdvisoryRecord["severity"],
        source: String(r.source),
        sourceUrl: String(r.source_url),
        issuedAt: String(r.issued_at),
        validUntil: r.valid_until ? String(r.valid_until) : null,
        status: r.status as PublicAdvisoryRecord["status"],
        summary: String(r.summary),
      }))
      .filter((adv) => {
        if (!adv.validUntil) return true;
        const untilMs = Date.parse(adv.validUntil);
        return Number.isNaN(untilMs) || untilMs >= nowMs;
      });
  }

  // --- User Auth, Saved Locations, Itineraries ---
  findUserByEmail(email: string): DbUser | null {
    const row = this.db.prepare("SELECT * FROM users WHERE LOWER(email) = LOWER(?)").get(email);
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      role: row.role as DbUser["role"],
      createdAt: String(row.created_at),
    };
  }

  findUserById(id: string): DbUser | null {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    if (!row) return null;
    return {
      id: String(row.id),
      email: String(row.email),
      name: String(row.name),
      passwordHash: String(row.password_hash),
      role: row.role as DbUser["role"],
      createdAt: String(row.created_at),
    };
  }

  createUser(params: { email: string; name: string; passwordHash: string; role?: DbUser["role"] }): DbUser {
    const id = `user-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const role = params.role ?? "user";
    this.db
      .prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, params.email, params.name, params.passwordHash, role, now);
    return { id, email: params.email, name: params.name, passwordHash: params.passwordHash, role, createdAt: now };
  }

  listUsers(): Array<Omit<DbUser, "passwordHash">> {
    const rows = this.db.prepare("SELECT id, email, name, role, created_at FROM users ORDER BY created_at DESC").all();
    return rows.map((r) => ({
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: r.role as DbUser["role"],
      createdAt: String(r.created_at),
    }));
  }

  updateUserRole(userId: string, role: DbUser["role"]): void {
    this.db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, userId);
  }

  saveLocationForUser(userId: string, destinationId: string, notes = ""): void {
    const id = `sav-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO saved_locations (id, user_id, destination_id, notes, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, destination_id) DO UPDATE SET notes = excluded.notes`
      )
      .run(id, userId, destinationId, notes, now);
  }

  removeSavedLocation(userId: string, destinationId: string): void {
    this.db
      .prepare("DELETE FROM saved_locations WHERE user_id = ? AND destination_id = ?")
      .run(userId, destinationId);
  }

  getSavedLocationsForUser(userId: string): SavedLocationEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM saved_locations WHERE user_id = ? ORDER BY created_at DESC")
      .all(userId);
    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      destinationId: String(r.destination_id),
      notes: String(r.notes),
      createdAt: String(r.created_at),
      destination: this.getDestinationBySlugOrId(String(r.destination_id)) ?? undefined,
    }));
  }

  saveItinerary(params: {
    userId: string | null;
    citySlug: string;
    title: string;
    daysCount: number;
    plan: unknown;
  }): ItineraryEntry {
    const id = `itin-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO travel_itineraries (id, user_id, city_slug, title, days_count, plan_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(id, params.userId, params.citySlug, params.title, params.daysCount, JSON.stringify(params.plan), now);
    return {
      id,
      userId: params.userId,
      citySlug: params.citySlug,
      title: params.title,
      daysCount: params.daysCount,
      plan: params.plan,
      createdAt: now,
    };
  }

  // --- Admin, Monitoring, Logs, Reports, 3D Assets ---
  getProviderConfigs() {
    const rows = this.db.prepare("SELECT * FROM provider_configs ORDER BY category, name").all();
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      category: String(r.category),
      refreshIntervalSec: Number(r.refresh_interval_sec),
      enabled: Boolean(r.enabled),
      updatedAt: String(r.updated_at),
    }));
  }

  updateProviderConfig(id: string, refreshIntervalSec: number, enabled: boolean): void {
    this.db
      .prepare(
        "UPDATE provider_configs SET refresh_interval_sec = ?, enabled = ?, updated_at = ? WHERE id = ?"
      )
      .run(refreshIntervalSec, enabled ? 1 : 0, new Date().toISOString(), id);
  }

  logAgentExecution(entry: Omit<AgentLogEntry, "id" | "createdAt">): void {
    this.db
      .prepare(
        "INSERT INTO agent_logs (query, engine, tools_called_json, success, error_message, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(
        entry.query.slice(0, 500),
        entry.engine,
        JSON.stringify(entry.toolsCalled),
        entry.success ? 1 : 0,
        entry.errorMessage,
        entry.durationMs,
        new Date().toISOString()
      );
  }

  getRecentAgentLogs(limit = 25): AgentLogEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM agent_logs ORDER BY id DESC LIMIT ?")
      .all(limit);
    return rows.map((r) => ({
      id: Number(r.id),
      query: String(r.query),
      engine: String(r.engine),
      toolsCalled: JSON.parse(String(r.tools_called_json)) as string[],
      success: Boolean(r.success),
      errorMessage: r.error_message ? String(r.error_message) : null,
      durationMs: Number(r.duration_ms),
      createdAt: String(r.created_at),
    }));
  }

  createUserReport(params: {
    citySlug: string;
    locationName: string;
    category: string;
    description: string;
    lat?: number;
    lng?: number;
    submittedBy: string;
  }): UserReportEntry {
    const id = `rep-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO user_reports (id, city_slug, location_name, category, description, lat, lng, status, submitted_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)"
      )
      .run(
        id,
        params.citySlug,
        params.locationName,
        params.category,
        params.description,
        params.lat ?? null,
        params.lng ?? null,
        params.submittedBy,
        now
      );
    return {
      id,
      citySlug: params.citySlug,
      locationName: params.locationName,
      category: params.category,
      description: params.description,
      lat: params.lat ?? null,
      lng: params.lng ?? null,
      status: "pending",
      submittedBy: params.submittedBy,
      createdAt: now,
    };
  }

  listUserReports(): UserReportEntry[] {
    const rows = this.db.prepare("SELECT * FROM user_reports ORDER BY created_at DESC").all();
    return rows.map((r) => ({
      id: String(r.id),
      citySlug: String(r.city_slug),
      locationName: String(r.location_name),
      category: String(r.category),
      description: String(r.description),
      lat: r.lat === null ? null : Number(r.lat),
      lng: r.lng === null ? null : Number(r.lng),
      status: r.status as UserReportEntry["status"],
      submittedBy: String(r.submitted_by),
      createdAt: String(r.created_at),
    }));
  }

  moderateReport(reportId: string, status: "approved" | "rejected"): void {
    this.db.prepare("UPDATE user_reports SET status = ? WHERE id = ?").run(status, reportId);
  }

  list3DAssets(): Asset3DRecord[] {
    const rows = this.db.prepare("SELECT * FROM three_d_assets ORDER BY city_slug, name").all();
    return rows.map((r) => ({
      id: String(r.id),
      destinationId: r.destination_id ? String(r.destination_id) : null,
      citySlug: String(r.city_slug),
      name: String(r.name),
      assetType: String(r.asset_type),
      provenance: String(r.provenance),
      license: String(r.license),
      lodLevels: Number(r.lod_levels),
    }));
  }

  createAgentTask(params: {
    id?: string;
    citySlug: string;
    goal: string;
    status: AgentTaskEntry["status"];
    engine: string;
    plan: string[];
    idempotencyKey?: string;
  }): AgentTaskEntry {
    const id = params.id ?? `task-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO agent_tasks (id, city_slug, goal, status, engine, plan_json, result_summary, tools_called_json, validation_status, idempotency_key, duration_ms, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '', '[]', 'pending', ?, 0, ?, ?)"
      )
      .run(
        id,
        params.citySlug,
        params.goal,
        params.status,
        params.engine,
        JSON.stringify(params.plan),
        params.idempotencyKey ?? null,
        now,
        now
      );
    return {
      id,
      citySlug: params.citySlug,
      goal: params.goal,
      status: params.status,
      engine: params.engine,
      plan: params.plan,
      resultSummary: "",
      toolsCalled: [],
      validationStatus: "pending",
      idempotencyKey: params.idempotencyKey ?? null,
      durationMs: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  getAgentTaskById(id: string): AgentTaskEntry | null {
    const row = this.db.prepare("SELECT * FROM agent_tasks WHERE id = ?").get(id);
    if (!row) return null;
    return {
      id: String(row.id),
      citySlug: String(row.city_slug),
      goal: String(row.goal),
      status: row.status as AgentTaskEntry["status"],
      engine: String(row.engine),
      plan: JSON.parse(String(row.plan_json || "[]")) as string[],
      resultSummary: String(row.result_summary || ""),
      toolsCalled: JSON.parse(String(row.tools_called_json || "[]")) as string[],
      validationStatus: (row.validation_status || "pending") as AgentTaskEntry["validationStatus"],
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      durationMs: Number(row.duration_ms || 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  findAgentTaskByIdempotencyKey(key: string): AgentTaskEntry | null {
    const row = this.db
      .prepare(
        "SELECT * FROM agent_tasks WHERE idempotency_key = ? AND status NOT IN ('failed', 'cancelled') ORDER BY created_at DESC LIMIT 1"
      )
      .get(key);
    if (!row) return null;
    return {
      id: String(row.id),
      citySlug: String(row.city_slug),
      goal: String(row.goal),
      status: row.status as AgentTaskEntry["status"],
      engine: String(row.engine),
      plan: JSON.parse(String(row.plan_json || "[]")) as string[],
      resultSummary: String(row.result_summary || ""),
      toolsCalled: JSON.parse(String(row.tools_called_json || "[]")) as string[],
      validationStatus: (row.validation_status || "pending") as AgentTaskEntry["validationStatus"],
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      durationMs: Number(row.duration_ms || 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  updateAgentTask(
    id: string,
    patch: Partial<Pick<AgentTaskEntry, "status" | "engine" | "plan" | "resultSummary" | "toolsCalled" | "validationStatus" | "durationMs">>
  ): void {
    const now = new Date().toISOString();
    const existing = this.listAgentTasks(100).find((t) => t.id === id);
    if (!existing) return;
    this.db
      .prepare(
        "UPDATE agent_tasks SET status = ?, engine = ?, plan_json = ?, result_summary = ?, tools_called_json = ?, validation_status = ?, duration_ms = ?, updated_at = ? WHERE id = ?"
      )
      .run(
        patch.status ?? existing.status,
        patch.engine ?? existing.engine,
        JSON.stringify(patch.plan ?? existing.plan),
        patch.resultSummary ?? existing.resultSummary,
        JSON.stringify(patch.toolsCalled ?? existing.toolsCalled),
        patch.validationStatus ?? existing.validationStatus,
        patch.durationMs ?? existing.durationMs,
        now,
        id
      );
  }

  listAgentTasks(limit = 30): AgentTaskEntry[] {
    const rows = this.db.prepare("SELECT * FROM agent_tasks ORDER BY created_at DESC LIMIT ?").all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      citySlug: String(r.city_slug),
      goal: String(r.goal),
      status: r.status as AgentTaskEntry["status"],
      engine: String(r.engine),
      plan: JSON.parse(String(r.plan_json || "[]")) as string[],
      resultSummary: String(r.result_summary || ""),
      toolsCalled: JSON.parse(String(r.tools_called_json || "[]")) as string[],
      validationStatus: (r.validation_status || "pending") as AgentTaskEntry["validationStatus"],
      idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : null,
      durationMs: Number(r.duration_ms || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  addAgentRunStep(params: {
    taskId: string;
    stepName: string;
    status: AgentRunStepEntry["status"];
    detail: string;
    durationMs?: number;
  }): AgentRunStepEntry {
    const id = `run-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO agent_runs (id, task_id, step_name, status, detail, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(id, params.taskId, params.stepName, params.status, params.detail, params.durationMs ?? 0, now);
    return {
      id,
      taskId: params.taskId,
      stepName: params.stepName,
      status: params.status,
      detail: params.detail,
      durationMs: params.durationMs ?? 0,
      createdAt: now,
    };
  }

  listAgentRuns(limit = 60): AgentRunStepEntry[] {
    const rows = this.db.prepare("SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT ?").all(limit);
    return rows.map((r) => ({
      id: String(r.id),
      taskId: String(r.task_id),
      stepName: String(r.step_name),
      status: r.status as AgentRunStepEntry["status"],
      detail: String(r.detail),
      durationMs: Number(r.duration_ms || 0),
      createdAt: String(r.created_at),
    }));
  }

  listAgentSchedules(): AgentScheduleEntry[] {
    const rows = this.db.prepare("SELECT * FROM agent_schedules ORDER BY created_at DESC").all();
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      citySlug: String(r.city_slug),
      prompt: String(r.prompt),
      intervalMinutes: Number(r.interval_minutes),
      n8nEnabled: Boolean(r.n8n_enabled),
      enabled: Boolean(r.enabled),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  getDueAgentSchedules(limit = 3): AgentScheduleEntry[] {
    const now = new Date().toISOString();
    const rows = this.db
      .prepare(
        "SELECT * FROM agent_schedules WHERE enabled = 1 AND (next_run_at IS NULL OR next_run_at <= ?) ORDER BY COALESCE(next_run_at, created_at) ASC LIMIT ?"
      )
      .all(now, limit);
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      citySlug: String(r.city_slug),
      prompt: String(r.prompt),
      intervalMinutes: Number(r.interval_minutes),
      n8nEnabled: Boolean(r.n8n_enabled),
      enabled: Boolean(r.enabled),
      lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
      nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  upsertAgentSchedule(params: {
    id?: string;
    name: string;
    citySlug: string;
    prompt: string;
    intervalMinutes: number;
    n8nEnabled: boolean;
    enabled: boolean;
  }): AgentScheduleEntry {
    const id = params.id ?? `sched-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const nextRun = params.enabled
      ? new Date(Date.now() + params.intervalMinutes * 60_000).toISOString()
      : null;
    this.db
      .prepare(
        `INSERT INTO agent_schedules (id, name, city_slug, prompt, interval_minutes, n8n_enabled, enabled, next_run_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, city_slug = excluded.city_slug, prompt = excluded.prompt,
         interval_minutes = excluded.interval_minutes, n8n_enabled = excluded.n8n_enabled, enabled = excluded.enabled, next_run_at = excluded.next_run_at`
      )
      .run(id, params.name, params.citySlug, params.prompt, params.intervalMinutes, params.n8nEnabled ? 1 : 0, params.enabled ? 1 : 0, nextRun, now);
    return {
      id,
      name: params.name,
      citySlug: params.citySlug,
      prompt: params.prompt,
      intervalMinutes: params.intervalMinutes,
      n8nEnabled: params.n8nEnabled,
      enabled: params.enabled,
      lastRunAt: null,
      nextRunAt: nextRun,
      createdAt: now,
    };
  }

  markScheduleRan(id: string): void {
    const sched = this.listAgentSchedules().find((s) => s.id === id);
    if (!sched) return;
    const now = new Date().toISOString();
    const nextRun = sched.enabled
      ? new Date(Date.now() + sched.intervalMinutes * 60_000).toISOString()
      : null;
    this.db
      .prepare("UPDATE agent_schedules SET last_run_at = ?, next_run_at = ? WHERE id = ?")
      .run(now, nextRun, id);
  }

  deleteAgentSchedule(id: string): void {
    this.db.prepare("DELETE FROM agent_schedules WHERE id = ?").run(id);
  }

  createAgentApproval(params: {
    taskId: string;
    actionType: string;
    payload: Record<string, unknown>;
    summary: string;
  }): AgentApprovalEntry {
    const id = `appr-${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        "INSERT INTO agent_approvals (id, task_id, action_type, payload_json, summary, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)"
      )
      .run(id, params.taskId, params.actionType, JSON.stringify(params.payload), params.summary, now);
    return {
      id,
      taskId: params.taskId,
      actionType: params.actionType,
      payload: params.payload,
      summary: params.summary,
      status: "pending",
      reviewedBy: null,
      createdAt: now,
      reviewedAt: null,
    };
  }

  listAgentApprovals(): AgentApprovalEntry[] {
    const rows = this.db.prepare("SELECT * FROM agent_approvals ORDER BY created_at DESC LIMIT 40").all();
    return rows.map((r) => ({
      id: String(r.id),
      taskId: String(r.task_id),
      actionType: String(r.action_type),
      payload: JSON.parse(String(r.payload_json || "{}")) as Record<string, unknown>,
      summary: String(r.summary),
      status: r.status as AgentApprovalEntry["status"],
      reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
      createdAt: String(r.created_at),
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    }));
  }

  resolveAgentApproval(id: string, status: "approved" | "rejected", reviewedBy: string): AgentApprovalEntry | null {
    const now = new Date().toISOString();
    this.db
      .prepare("UPDATE agent_approvals SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?")
      .run(status, reviewedBy, now, id);
    return this.listAgentApprovals().find((a) => a.id === id) ?? null;
  }

  saveTravelItinerary(params: {
    id?: string;
    userId?: string | null;
    citySlug: string;
    title: string;
    daysCount: number;
    plan: Record<string, unknown>;
  }): TravelItineraryRecord {
    const id = params.id ?? `itin-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO travel_itineraries (id, user_id, city_slug, title, days_count, plan_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, days_count = excluded.days_count, plan_json = excluded.plan_json`
      )
      .run(id, params.userId ?? null, params.citySlug, params.title, params.daysCount, JSON.stringify(params.plan), now);
    return this.getTravelItineraryById(id)!;
  }

  getTravelItineraryById(id: string): TravelItineraryRecord | null {
    const row = this.db.prepare("SELECT * FROM travel_itineraries WHERE id = ?").get(id);
    if (!row) return null;
    return {
      id: String(row.id),
      userId: row.user_id ? String(row.user_id) : null,
      citySlug: String(row.city_slug),
      title: String(row.title),
      daysCount: Number(row.days_count),
      plan: JSON.parse(String(row.plan_json || "{}")) as Record<string, unknown>,
      createdAt: String(row.created_at),
    };
  }

  listTravelItineraries(userId?: string | null, limit = 20): TravelItineraryRecord[] {
    const rows = userId
      ? this.db
          .prepare("SELECT * FROM travel_itineraries WHERE user_id = ? OR user_id IS NULL ORDER BY created_at DESC LIMIT ?")
          .all(userId, limit)
      : this.db.prepare("SELECT * FROM travel_itineraries WHERE user_id IS NULL ORDER BY created_at DESC LIMIT ?").all(limit);
    return rows.map((row) => ({
      id: String(row.id),
      userId: row.user_id ? String(row.user_id) : null,
      citySlug: String(row.city_slug),
      title: String(row.title),
      daysCount: Number(row.days_count),
      plan: JSON.parse(String(row.plan_json || "{}")) as Record<string, unknown>,
      createdAt: String(row.created_at),
    }));
  }

  deleteTravelItinerary(id: string): void {
    this.db.prepare("DELETE FROM travel_itineraries WHERE id = ?").run(id);
  }

  private mapBookingRow(row: Record<string, unknown>): BookingRequestRecord {
    return {
      id: String(row.id),
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      userId: row.user_id ? String(row.user_id) : null,
      citySlug: String(row.city_slug),
      kind: row.kind as BookingKind,
      provider: String(row.provider),
      propertyName: String(row.property_name),
      summary: JSON.parse(String(row.summary_json || "{}")) as Record<string, unknown>,
      estimatedTotalInr: row.estimated_total_inr === null || row.estimated_total_inr === undefined ? null : Number(row.estimated_total_inr),
      confirmationRef: row.confirmation_ref ? String(row.confirmation_ref) : null,
      bookingUrl: row.booking_url ? String(row.booking_url) : null,
      status: row.status as BookingRequestStatus,
      requiresApproval: Number(row.requires_approval) === 1,
      approvedBy: row.approved_by ? String(row.approved_by) : null,
      approvedAt: row.approved_at ? String(row.approved_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  createOrGetBookingRequest(params: {
    idempotencyKey?: string | null;
    userId?: string | null;
    citySlug: string;
    kind: BookingKind;
    provider: string;
    propertyName: string;
    summary: Record<string, unknown>;
    estimatedTotalInr?: number | null;
    bookingUrl?: string | null;
    status?: BookingRequestStatus;
    requiresApproval?: boolean;
  }): { record: BookingRequestRecord; deduplicated: boolean } {
    if (params.idempotencyKey) {
      const existing = this.db
        .prepare("SELECT * FROM booking_requests WHERE idempotency_key = ? LIMIT 1")
        .get(params.idempotencyKey);
      if (existing) {
        return { record: this.mapBookingRow(existing), deduplicated: true };
      }
    }
    const id = `bkg-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO booking_requests (id, idempotency_key, user_id, city_slug, kind, provider, property_name, summary_json, estimated_total_inr, confirmation_ref, booking_url, status, requires_approval, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.idempotencyKey ?? null,
        params.userId ?? null,
        params.citySlug,
        params.kind,
        params.provider,
        params.propertyName,
        JSON.stringify(params.summary),
        params.estimatedTotalInr ?? null,
        params.bookingUrl ?? null,
        params.status ?? "awaiting_approval",
        params.requiresApproval === false ? 0 : 1,
        now,
        now
      );
    return { record: this.getBookingRequestById(id)!, deduplicated: false };
  }

  getBookingRequestById(id: string): BookingRequestRecord | null {
    const row = this.db.prepare("SELECT * FROM booking_requests WHERE id = ?").get(id);
    return row ? this.mapBookingRow(row) : null;
  }

  listBookingRequests(userId?: string | null, includeAll = false, limit = 30): BookingRequestRecord[] {
    const rows = includeAll
      ? this.db.prepare("SELECT * FROM booking_requests ORDER BY created_at DESC LIMIT ?").all(limit)
      : userId
        ? this.db.prepare("SELECT * FROM booking_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT ?").all(userId, limit)
        : [];
    return rows.map((r) => this.mapBookingRow(r));
  }

  updateBookingRequestStatus(
    id: string,
    patch: {
      status: BookingRequestStatus;
      approvedBy?: string | null;
      confirmationRef?: string | null;
    }
  ): BookingRequestRecord | null {
    const existing = this.getBookingRequestById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE booking_requests SET status = ?, approved_by = ?, approved_at = ?, confirmation_ref = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        patch.status,
        patch.approvedBy !== undefined ? patch.approvedBy : existing.approvedBy,
        patch.approvedBy ? now : existing.approvedAt,
        patch.confirmationRef !== undefined ? patch.confirmationRef : existing.confirmationRef,
        now,
        id
      );
    return this.getBookingRequestById(id);
  }

  private mapRescueRow(row: Record<string, unknown>): RescueReportRecord {
    return {
      id: String(row.id),
      idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : null,
      userId: row.user_id ? String(row.user_id) : null,
      citySlug: String(row.city_slug),
      category: String(row.category),
      animalType: String(row.animal_type),
      description: String(row.description),
      urgency: row.urgency as RescueReportRecord["urgency"],
      lat: row.lat === null || row.lat === undefined ? null : Number(row.lat),
      lng: row.lng === null || row.lng === undefined ? null : Number(row.lng),
      locationLabel: String(row.location_label),
      organizationId: row.organization_id ? String(row.organization_id) : null,
      organizationName: row.organization_name ? String(row.organization_name) : null,
      organizationPhone: row.organization_phone ? String(row.organization_phone) : null,
      reporterContactRedacted: row.reporter_contact_redacted ? String(row.reporter_contact_redacted) : null,
      consentGiven: Number(row.consent_given) === 1,
      aiClassificationNote: row.ai_classification_note ? String(row.ai_classification_note) : null,
      safetyGuidance: String(row.safety_guidance),
      status: row.status as RescueReportStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  createOrGetRescueReport(params: {
    idempotencyKey?: string | null;
    userId?: string | null;
    citySlug: string;
    category: string;
    animalType: string;
    description: string;
    urgency: "critical" | "urgent" | "standard";
    lat?: number | null;
    lng?: number | null;
    locationLabel: string;
    organizationId?: string | null;
    organizationName?: string | null;
    organizationPhone?: string | null;
    reporterContactRedacted?: string | null;
    consentGiven: boolean;
    aiClassificationNote?: string | null;
    safetyGuidance: string;
    status?: RescueReportStatus;
  }): { record: RescueReportRecord; deduplicated: boolean } {
    if (params.idempotencyKey) {
      const existing = this.db
        .prepare("SELECT * FROM rescue_reports WHERE idempotency_key = ? LIMIT 1")
        .get(params.idempotencyKey);
      if (existing) {
        return { record: this.mapRescueRow(existing), deduplicated: true };
      }
    }
    const id = `rsc-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO rescue_reports (id, idempotency_key, user_id, city_slug, category, animal_type, description, urgency, lat, lng, location_label, organization_id, organization_name, organization_phone, reporter_contact_redacted, consent_given, ai_classification_note, safety_guidance, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.idempotencyKey ?? null,
        params.userId ?? null,
        params.citySlug,
        params.category,
        params.animalType,
        params.description,
        params.urgency,
        params.lat ?? null,
        params.lng ?? null,
        params.locationLabel,
        params.organizationId ?? null,
        params.organizationName ?? null,
        params.organizationPhone ?? null,
        params.reporterContactRedacted ?? null,
        params.consentGiven ? 1 : 0,
        params.aiClassificationNote ?? null,
        params.safetyGuidance,
        params.status ?? "awaiting_confirmation",
        now,
        now
      );
    return { record: this.getRescueReportById(id)!, deduplicated: false };
  }

  getRescueReportById(id: string): RescueReportRecord | null {
    const row = this.db.prepare("SELECT * FROM rescue_reports WHERE id = ?").get(id);
    return row ? this.mapRescueRow(row) : null;
  }

  listRescueReports(userId?: string | null, includeAll = false, limit = 30): RescueReportRecord[] {
    const rows = includeAll
      ? this.db.prepare("SELECT * FROM rescue_reports ORDER BY created_at DESC LIMIT ?").all(limit)
      : userId
        ? this.db.prepare("SELECT * FROM rescue_reports WHERE user_id = ? ORDER BY created_at DESC LIMIT ?").all(userId, limit)
        : [];
    return rows.map((r) => this.mapRescueRow(r));
  }

  updateRescueReportStatus(id: string, status: RescueReportStatus): RescueReportRecord | null {
    const now = new Date().toISOString();
    this.db.prepare("UPDATE rescue_reports SET status = ?, updated_at = ? WHERE id = ?").run(status, now, id);
    return this.getRescueReportById(id);
  }
}

const globalForDb = globalThis as unknown as {
  __geovistaDb?: GeoVistaDatabase;
};

export function getDb(): GeoVistaDatabase {
  const existing = globalForDb.__geovistaDb;
  if (
    !existing ||
    !(existing instanceof GeoVistaDatabase) ||
    typeof existing.getDueAgentSchedules !== "function" ||
    typeof existing.createOrGetBookingRequest !== "function"
  ) {
    if (existing && typeof (existing as unknown as { db?: { close?: () => void } }).db?.close === "function") {
      try {
        (existing as unknown as { db: { close: () => void } }).db.close();
      } catch {
        // Ignore SQLite close errors during Next.js hot module replacement
      }
    }
    const fresh = new GeoVistaDatabase();
    globalForDb.__geovistaDb = fresh;
    return fresh;
  }
  return existing;
}
