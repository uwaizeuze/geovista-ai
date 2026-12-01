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
    `);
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
}

const globalForDb = globalThis as unknown as {
  __geovistaDb?: GeoVistaDatabase;
};

export function getDb(): GeoVistaDatabase {
  if (!globalForDb.__geovistaDb) {
    globalForDb.__geovistaDb = new GeoVistaDatabase();
  }
  return globalForDb.__geovistaDb;
}
