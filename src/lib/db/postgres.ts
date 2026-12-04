import crypto from "node:crypto";
import { Pool } from "pg";
import { DEVELOPMENT_EXPLORER_PASSWORD, getBootstrapAdmin, getServerEnv, isProductionRuntime, redactDiagnosticError } from "@/lib/config/env";
import {
  DESTINATIONS_SEED,
  HIERARCHY_SEED,
  PUBLIC_ADVISORIES_SEED,
  SRINAGAR_HYDRO_GEOJSON,
  SRINAGAR_ROADS_SEED,
  VERIFIED_EVENTS_SEED,
} from "@/lib/data/srinagar-seed";
import type { DestinationRecord, LiveWeatherIntelligence, RoadCorridorFeature } from "@/lib/types/geo";

function hashPgPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

const globalForPg = globalThis as unknown as {
  __geovistaPgPool?: Pool;
  __geovistaPgMigrated?: Promise<void>;
};

export function getPgPool(): Pool | null {
  if (typeof window !== "undefined") return null;
  const { databaseUrl } = getServerEnv();
  if (!databaseUrl) return null;

  if (!globalForPg.__geovistaPgPool) {
    // Normalize Neon sslmode=require to avoid pg v9 verify-full warning while keeping TLS strict
    const normalizedUrl = databaseUrl.includes("sslmode=require")
      ? databaseUrl.replace("sslmode=require", "sslmode=verify-full")
      : databaseUrl;

    globalForPg.__geovistaPgPool = new Pool({
      connectionString: normalizedUrl,
      max: 8,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
  }
  return globalForPg.__geovistaPgPool;
}

const POSTGRES_DDL = `
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'moderator', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS countries (
  id TEXT PRIMARY KEY,
  code CHAR(2) UNIQUE NOT NULL,
  name TEXT NOT NULL,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  timezone TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS states (
  id TEXT PRIMARY KEY,
  country_id TEXT NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  timezone TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cities (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  state_id TEXT REFERENCES states(id) ON DELETE SET NULL,
  country_id TEXT NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  region_name TEXT,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  elevation_meters DOUBLE PRECISION NOT NULL DEFAULT 0,
  timezone TEXT NOT NULL,
  default_zoom DOUBLE PRECISION NOT NULL DEFAULT 12.5,
  default_pitch DOUBLE PRECISION NOT NULL DEFAULT 58,
  default_bearing DOUBLE PRECISION NOT NULL DEFAULT 25,
  summary TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS districts (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  summary TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS neighbourhoods (
  id TEXT PRIMARY KEY,
  district_id TEXT REFERENCES districts(id) ON DELETE SET NULL,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  boundary GEOGRAPHY(Polygon, 4326),
  summary TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS geographical_boundaries (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  name TEXT NOT NULL,
  geometry GEOGRAPHY(Geometry, 4326) NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'real_geographical',
  source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS destinations (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  city_slug TEXT NOT NULL,
  district_name TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  elevation_meters DOUBLE PRECISION NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  description TEXT NOT NULL,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  best_season TEXT NOT NULL DEFAULT 'Year-round',
  visiting_hours TEXT NOT NULL DEFAULT 'Open access',
  provenance TEXT NOT NULL DEFAULT 'real_geographical',
  coordinate_source TEXT NOT NULL DEFAULT 'OpenStreetMap',
  model_type TEXT,
  has_3d_twin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS landmarks (
  id TEXT PRIMARY KEY,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  model_type TEXT,
  elevation_meters DOUBLE PRECISION
);

CREATE TABLE IF NOT EXISTS three_d_assets (
  id TEXT PRIMARY KEY,
  destination_id TEXT REFERENCES destinations(id) ON DELETE CASCADE,
  city_slug TEXT NOT NULL,
  name TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  provenance TEXT NOT NULL,
  license TEXT NOT NULL DEFAULT 'GeoVista Procedural / OSM',
  lod_levels INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roads (
  id TEXT PRIMARY KEY,
  city_slug TEXT NOT NULL,
  name TEXT NOT NULL,
  road_class TEXT NOT NULL,
  geometry GEOGRAPHY(LineString, 4326) NOT NULL,
  coordinates_json JSONB NOT NULL,
  length_km DOUBLE PRECISION NOT NULL,
  free_flow_speed_kmh DOUBLE PRECISION,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS traffic_observations (
  id BIGSERIAL PRIMARY KEY,
  road_id TEXT NOT NULL REFERENCES roads(id) ON DELETE CASCADE,
  city_slug TEXT NOT NULL,
  current_speed_kmh DOUBLE PRECISION,
  free_flow_speed_kmh DOUBLE PRECISION,
  delay_minutes DOUBLE PRECISION,
  traffic_level TEXT NOT NULL,
  provider TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_status TEXT NOT NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS weather_observations (
  id BIGSERIAL PRIMARY KEY,
  city_slug TEXT NOT NULL,
  coordinates GEOGRAPHY(Point, 4326) NOT NULL,
  temperature_c DOUBLE PRECISION,
  feels_like_c DOUBLE PRECISION,
  humidity_percent DOUBLE PRECISION,
  wind_speed_kmh DOUBLE PRECISION,
  cloud_cover_percent DOUBLE PRECISION,
  precipitation_mm DOUBLE PRECISION,
  snowfall_cm DOUBLE PRECISION,
  weather_code INTEGER,
  condition_label TEXT NOT NULL,
  provider TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS road_incidents (
  id TEXT PRIMARY KEY,
  city_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  incident_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  road_name TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  city_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  venue TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  start_date TIMESTAMPTZ NOT NULL,
  end_date TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  source_url TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT TRUE,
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
  issued_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ,
  status TEXT NOT NULL,
  summary TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS popularity_metrics (
  destination_id TEXT PRIMARY KEY REFERENCES destinations(id) ON DELETE CASCADE,
  search_frequency INTEGER NOT NULL DEFAULT 0,
  platform_interactions INTEGER NOT NULL DEFAULT 0,
  rating_score DOUBLE PRECISION,
  rating_source TEXT,
  visitation_metric INTEGER,
  visitation_source TEXT,
  ai_recommendation_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  explanation TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_recommendations (
  id BIGSERIAL PRIMARY KEY,
  city_slug TEXT NOT NULL,
  query_text TEXT NOT NULL,
  engine TEXT NOT NULL,
  tools_called JSONB NOT NULL DEFAULT '[]'::jsonb,
  success BOOLEAN NOT NULL DEFAULT TRUE,
  error_message TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_perspective TEXT NOT NULL DEFAULT 'aerial',
  units TEXT NOT NULL DEFAULT 'metric',
  theme_mode TEXT NOT NULL DEFAULT 'auto_solar',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saved_locations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, destination_id)
);

CREATE TABLE IF NOT EXISTS travel_itineraries (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  city_slug TEXT NOT NULL,
  title TEXT NOT NULL,
  days_count INTEGER NOT NULL,
  plan_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS data_source_metadata (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  refresh_interval_sec INTEGER NOT NULL DEFAULT 300,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_reports (
  id TEXT PRIMARY KEY,
  city_slug TEXT NOT NULL,
  location_name TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  status TEXT NOT NULL DEFAULT 'pending',
  submitted_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id TEXT PRIMARY KEY,
  city_slug TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL,
  engine TEXT NOT NULL,
  plan_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  result_summary TEXT,
  tools_called_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  validation_status TEXT NOT NULL DEFAULT 'pending',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  step_name TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city_slug TEXT NOT NULL,
  prompt TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL DEFAULT 60,
  n8n_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_approvals (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  resolved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pg_dest_location_gist ON destinations USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_pg_dest_city ON destinations (city_slug, category);
CREATE INDEX IF NOT EXISTS idx_pg_roads_gist ON roads USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_pg_boundaries_gist ON geographical_boundaries USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_pg_weather_obs ON weather_observations (city_slug, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_traffic_obs ON traffic_observations (road_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_agent_tasks_created ON agent_tasks (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_agent_runs_task ON agent_runs (task_id, created_at ASC);
`;

async function migrateAndSeedPostgres(): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;

  await pool.query(POSTGRES_DDL);

  const admin = getBootstrapAdmin();
  if (admin) {
    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, role)
       SELECT $1, $2, $3, $4, 'admin'
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE LOWER(email) = LOWER($2) AND id <> $1)
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, password_hash = EXCLUDED.password_hash, updated_at = NOW()
       WHERE $5::boolean`,
      ["user-admin-01", admin.email, "GeoVista Administrator", hashPgPassword(admin.password), Boolean(process.env.ADMIN_PASSWORD)]
    );
  }
  if (!isProductionRuntime()) {
    await pool.query(
      `INSERT INTO users (id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'user')
       ON CONFLICT DO NOTHING`,
      ["user-explorer-01", "explorer@geovista.ai", "Kashmir Explorer", hashPgPassword(DEVELOPMENT_EXPLORER_PASSWORD)]
    );
  }

  // Seed Countries
  for (const node of HIERARCHY_SEED.filter((n) => n.level === "country")) {
    await pool.query(
      `INSERT INTO countries (id, code, name, center, timezone, summary)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [node.id, node.countryCode, node.name, node.center[0], node.center[1], node.timezone, node.summary]
    );
  }
  await pool.query(
    `INSERT INTO countries (id, code, name, center, timezone, summary)
     VALUES ('country-gl', 'GL', 'Global', ST_SetSRID(ST_MakePoint(0, 0), 4326)::geography, 'UTC', 'Global fallback')
     ON CONFLICT (id) DO NOTHING`
  );

  // Seed States
  for (const node of HIERARCHY_SEED.filter((n) => n.level === "state")) {
    await pool.query(
      `INSERT INTO states (id, country_id, name, center, timezone, summary)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [node.id, node.parentId ?? "country-in", node.name, node.center[0], node.center[1], node.timezone, node.summary]
    );
  }

  // Seed Cities
  const parentCountryMap: Record<string, string> = {
    "region-kashmir-valley": "country-in",
    "state-hp": "country-in",
    "country-jp": "country-jp",
    "country-fr": "country-fr",
    "country-us": "country-us",
  };
  for (const node of HIERARCHY_SEED.filter((n) => n.level === "city")) {
    const countryId = parentCountryMap[node.parentId ?? ""] ?? "country-gl";
    const stateId = node.parentId?.startsWith("state-")
      ? node.parentId
      : node.slug === "srinagar"
        ? "state-jk"
        : null;
    await pool.query(
      `INSERT INTO cities (id, slug, state_id, country_id, name, region_name, center, elevation_meters, timezone, default_zoom, default_pitch, default_bearing, summary)
       VALUES ($1, $2, $3, $4, $5, $6, ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO NOTHING`,
      [
        node.id,
        node.slug,
        stateId,
        countryId,
        node.name,
        node.parentId,
        node.center[0],
        node.center[1],
        node.elevationMeters,
        node.timezone,
        node.defaultZoom,
        node.defaultPitch,
        node.defaultBearing,
        node.summary,
      ]
    );
  }

  // Seed Districts
  for (const node of HIERARCHY_SEED.filter((n) => n.level === "district")) {
    await pool.query(
      `INSERT INTO districts (id, city_id, name, center, summary)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6)
       ON CONFLICT (id) DO NOTHING`,
      [node.id, node.parentId ?? "city-srinagar", node.name, node.center[0], node.center[1], node.summary]
    );
  }

  // Seed Destinations, Landmarks & Popularity Metrics
  for (const d of DESTINATIONS_SEED) {
    await pool.query(
      `INSERT INTO destinations (
         id, slug, city_slug, district_name, name, category, lat, lng,
         location, elevation_meters, summary, description, tags,
         best_season, visiting_hours, provenance, coordinate_source, model_type, has_3d_twin
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ST_SetSRID(ST_MakePoint($8, $7), 4326)::geography, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, $18)
       ON CONFLICT (id) DO NOTHING`,
      [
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
        d.has3dTwin,
      ]
    );

    await pool.query(
      `INSERT INTO popularity_metrics (
         destination_id, search_frequency, platform_interactions,
         rating_score, rating_source, visitation_metric, visitation_source,
         ai_recommendation_score, explanation
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (destination_id) DO NOTHING`,
      [
        d.id,
        d.popularity.searchFrequency,
        d.popularity.platformInteractions,
        d.popularity.ratingScore,
        d.popularity.ratingSource,
        d.popularity.visitationMetric,
        d.popularity.visitationSource,
        d.popularity.aiRecommendationScore,
        d.popularity.explanation,
      ]
    );

    if (d.has3dTwin) {
      await pool.query(
        `INSERT INTO landmarks (id, destination_id, model_type, elevation_meters)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [`lm-${d.id}`, d.id, d.modelType ?? "urban_beacon", d.elevationMeters]
      );
    }
  }

  // Seed Srinagar Hydrological Geographical Boundaries in PostGIS
  for (const feat of SRINAGAR_HYDRO_GEOJSON.features) {
    const id = String(feat.properties?.id ?? "");
    const name = String(feat.properties?.name ?? "");
    const kind = String(feat.properties?.kind ?? "water");
    await pool.query(
      `INSERT INTO geographical_boundaries (id, entity_type, entity_id, name, geometry, provenance, source)
       VALUES ($1, $2, $3, $4, ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)::geography, 'real_geographical', 'OpenStreetMap / GeoVista')
       ON CONFLICT (id) DO NOTHING`,
      [id, kind, id, name, JSON.stringify(feat.geometry)]
    );
  }

  // Seed Roads
  for (const r of SRINAGAR_ROADS_SEED) {
    const lineGeoJson = JSON.stringify({ type: "LineString", coordinates: r.coordinates });
    await pool.query(
      `INSERT INTO roads (id, city_slug, name, road_class, geometry, coordinates_json, length_km, free_flow_speed_kmh, notes)
       VALUES ($1, $2, $3, $4, ST_SetSRID(ST_GeomFromGeoJSON($5), 4326)::geography, $6::jsonb, $7, $8, $9)
       ON CONFLICT (id) DO NOTHING`,
      [
        r.id,
        r.citySlug,
        r.name,
        r.roadClass,
        lineGeoJson,
        JSON.stringify(r.coordinates),
        r.lengthKm,
        r.freeFlowSpeedKmh,
        r.notes,
      ]
    );
  }

  // Seed Events & Public Advisories
  for (const e of VERIFIED_EVENTS_SEED) {
    await pool.query(
      `INSERT INTO events (id, city_slug, title, category, venue, location, start_date, end_date, status, source, source_url, verified, description)
       VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO NOTHING`,
      [e.id, e.citySlug, e.title, e.category, e.venue, e.lng, e.lat, e.startDate, e.endDate, e.status, e.source, e.sourceUrl, e.verified, e.description]
    );
  }

  for (const a of PUBLIC_ADVISORIES_SEED) {
    await pool.query(
      `INSERT INTO public_advisories (id, city_slug, title, category, severity, source, source_url, issued_at, valid_until, status, summary)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [a.id, a.citySlug, a.title, a.category, a.severity, a.source, a.sourceUrl, a.issuedAt, a.validUntil, a.status, a.summary]
    );
  }
}

export async function ensurePostgresReady(): Promise<boolean> {
  const pool = getPgPool();
  if (!pool) return false;
  try {
    if (!globalForPg.__geovistaPgMigrated) {
      globalForPg.__geovistaPgMigrated = migrateAndSeedPostgres();
    }
    await globalForPg.__geovistaPgMigrated;
    return true;
  } catch {
    globalForPg.__geovistaPgMigrated = undefined;
    return false;
  }
}

export async function pgCheckStatus(): Promise<{
  configured: boolean;
  connected: boolean;
  postgisVersion?: string;
  destinationsCount?: number;
  error?: string;
}> {
  const pool = getPgPool();
  if (!pool) return { configured: false, connected: false };
  try {
    await ensurePostgresReady();
    const pgis = await pool.query("SELECT PostGIS_Version() AS v");
    const cnt = await pool.query("SELECT COUNT(*)::int AS c FROM destinations");
    return {
      configured: true,
      connected: true,
      postgisVersion: String(pgis.rows[0]?.v ?? "enabled"),
      destinationsCount: Number(cnt.rows[0]?.c ?? 0),
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: redactDiagnosticError(err),
    };
  }
}

export async function pgFindNearbyDestinations(
  lat: number,
  lng: number,
  radiusKm = 10,
  limit = 12
): Promise<Array<DestinationRecord & { distanceKm: number }> | null> {
  const ready = await ensurePostgresReady();
  const pool = getPgPool();
  if (!ready || !pool) return null;
  try {
    const res = await pool.query(
      `SELECT d.*, p.search_frequency, p.platform_interactions, p.rating_score,
              p.rating_source, p.visitation_metric, p.visitation_source,
              p.ai_recommendation_score, p.explanation,
              ROUND((ST_Distance(d.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000.0)::numeric, 2) AS distance_km
       FROM destinations d
       LEFT JOIN popularity_metrics p ON p.destination_id = d.id
       WHERE ST_DWithin(d.location, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
       ORDER BY distance_km ASC
       LIMIT $4`,
      [lng, lat, radiusKm * 1000, limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      citySlug: String(r.city_slug),
      districtName: String(r.district_name),
      name: String(r.name),
      category: r.category as DestinationRecord["category"],
      lat: Number(r.lat),
      lng: Number(r.lng),
      elevationMeters: Number(r.elevation_meters),
      summary: String(r.summary),
      description: String(r.description),
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      bestSeason: String(r.best_season),
      visitingHours: String(r.visiting_hours),
      provenance: r.provenance as DestinationRecord["provenance"],
      coordinateSource: String(r.coordinate_source),
      modelType: (r.model_type ? String(r.model_type) : undefined) as DestinationRecord["modelType"],
      has3dTwin: Boolean(r.has_3d_twin),
      distanceKm: Number(r.distance_km),
      popularity: {
        searchFrequency: Number(r.search_frequency ?? 0),
        platformInteractions: Number(r.platform_interactions ?? 0),
        ratingScore: r.rating_score === null ? null : Number(r.rating_score),
        ratingSource: r.rating_source ? String(r.rating_source) : null,
        visitationMetric: r.visitation_metric === null ? null : Number(r.visitation_metric),
        visitationSource: r.visitation_source ? String(r.visitation_source) : null,
        aiRecommendationScore: Number(r.ai_recommendation_score ?? 0.5),
        explanation: String(r.explanation ?? ""),
      },
    }));
  } catch {
    return null;
  }
}

export async function pgRecordWeatherObservation(w: LiveWeatherIntelligence): Promise<void> {
  const pool = getPgPool();
  if (!pool || w.freshness === "unavailable") return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(
      `INSERT INTO weather_observations (
         city_slug, coordinates, temperature_c, feels_like_c, humidity_percent,
         wind_speed_kmh, cloud_cover_percent, precipitation_mm, snowfall_cm,
         weather_code, condition_label, provider, observed_at, data_status
       ) VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        w.citySlug,
        w.coordinates.lng,
        w.coordinates.lat,
        w.current.temperatureC,
        w.current.feelsLikeC,
        w.current.humidityPercent,
        w.current.windSpeedKmh,
        w.current.cloudCoverPercent,
        w.current.precipitationMm,
        w.current.snowfallCm,
        w.current.weatherCode,
        w.current.conditionLabel,
        w.provider,
        w.observedAt,
        w.freshness,
      ]
    );
  } catch {
    // Non-blocking telemetry log
  }
}

export async function pgRecordTrafficObservations(corridors: RoadCorridorFeature[]): Promise<void> {
  const pool = getPgPool();
  const liveOnes = corridors.filter((c) => c.trafficLevel !== "unknown" && !c.isSimulated && c.observedAt);
  if (!pool || liveOnes.length === 0) return;
  try {
    if (!(await ensurePostgresReady())) return;
    for (const c of liveOnes) {
      await pool.query(
        `INSERT INTO traffic_observations (
           road_id, city_slug, current_speed_kmh, free_flow_speed_kmh,
           delay_minutes, traffic_level, provider, observed_at, data_status, is_simulated
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE)`,
        [
          c.id,
          c.citySlug,
          c.currentSpeedKmh,
          c.freeFlowSpeedKmh,
          c.delayMinutes,
          c.trafficLevel,
          c.source,
          c.observedAt,
          c.freshness,
        ]
      );
    }
  } catch {
    // Non-blocking telemetry log
  }
}

export async function pgRecordAgentLog(entry: {
  citySlug: string;
  query: string;
  engine: string;
  toolsCalled: string[];
  success: boolean;
  errorMessage: string | null;
  durationMs: number;
}): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(
      `INSERT INTO ai_recommendations (city_slug, query_text, engine, tools_called, success, error_message, duration_ms)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
      [
        entry.citySlug,
        entry.query.slice(0, 500),
        entry.engine,
        JSON.stringify(entry.toolsCalled),
        entry.success,
        entry.errorMessage,
        entry.durationMs,
      ]
    );
  } catch {
    // Non-blocking log
  }
}

export async function pgUpsertAgentTask(task: {
  id: string;
  citySlug: string;
  goal: string;
  status: string;
  engine: string;
  plan: string[];
  resultSummary: string | null;
  toolsCalled: string[];
  validationStatus: string;
  durationMs: number;
}): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(
      `INSERT INTO agent_tasks (
         id, city_slug, goal, status, engine, plan_json, result_summary,
         tools_called_json, validation_status, duration_ms
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9, $10)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         engine = EXCLUDED.engine,
         plan_json = EXCLUDED.plan_json,
         result_summary = EXCLUDED.result_summary,
         tools_called_json = EXCLUDED.tools_called_json,
         validation_status = EXCLUDED.validation_status,
         duration_ms = EXCLUDED.duration_ms,
         updated_at = NOW()`,
      [
        task.id,
        task.citySlug,
        task.goal.slice(0, 600),
        task.status,
        task.engine,
        JSON.stringify(task.plan),
        task.resultSummary,
        JSON.stringify(task.toolsCalled),
        task.validationStatus,
        task.durationMs,
      ]
    );
  } catch {
    // Non-blocking automation sync
  }
}

export async function pgRecordAgentRunStep(step: {
  id: string;
  taskId: string;
  stepName: string;
  status: string;
  detail: string;
  durationMs: number;
}): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(
      `INSERT INTO agent_runs (id, task_id, step_name, status, detail, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [step.id, step.taskId, step.stepName, step.status, step.detail.slice(0, 500), step.durationMs]
    );
  } catch {
    // Non-blocking automation sync
  }
}

export async function pgUpsertAgentSchedule(schedule: {
  id: string;
  name: string;
  citySlug: string;
  prompt: string;
  intervalMinutes: number;
  n8nEnabled: boolean;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
}): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(
      `INSERT INTO agent_schedules (
         id, name, city_slug, prompt, interval_minutes, n8n_enabled, enabled, last_run_at, next_run_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         city_slug = EXCLUDED.city_slug,
         prompt = EXCLUDED.prompt,
         interval_minutes = EXCLUDED.interval_minutes,
         n8n_enabled = EXCLUDED.n8n_enabled,
         enabled = EXCLUDED.enabled,
         last_run_at = EXCLUDED.last_run_at,
         next_run_at = EXCLUDED.next_run_at`,
      [
        schedule.id,
        schedule.name,
        schedule.citySlug,
        schedule.prompt,
        schedule.intervalMinutes,
        schedule.n8nEnabled,
        schedule.enabled,
        schedule.lastRunAt,
        schedule.nextRunAt,
      ]
    );
  } catch {
    // Non-blocking automation sync
  }
}

export async function pgDeleteAgentSchedule(id: string): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(`DELETE FROM agent_schedules WHERE id = $1`, [id]);
  } catch {
    // Non-blocking automation sync
  }
}

export async function pgUpsertAgentApproval(approval: {
  id: string;
  taskId: string;
  actionType: string;
  payload: Record<string, unknown>;
  summary: string;
  status: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
}): Promise<void> {
  const pool = getPgPool();
  if (!pool) return;
  try {
    if (!(await ensurePostgresReady())) return;
    await pool.query(
      `INSERT INTO agent_approvals (
         id, task_id, action_type, payload_json, summary, status, resolved_by, resolved_at
       ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         resolved_by = EXCLUDED.resolved_by,
         resolved_at = EXCLUDED.resolved_at`,
      [
        approval.id,
        approval.taskId,
        approval.actionType,
        JSON.stringify(approval.payload),
        approval.summary,
        approval.status,
        approval.resolvedBy,
        approval.resolvedAt,
      ]
    );
  } catch {
    // Non-blocking automation sync
  }
}
