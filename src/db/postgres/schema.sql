-- GeoVista AI — Production PostgreSQL + PostGIS Spatial Schema
-- Supports global multi-city digital twins, live telemetry provenance,
-- user preferences, RBAC, and configurable data retention policies.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users & RBAC
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'moderator', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Geographical Hierarchy: Countries -> States -> Cities -> Districts -> Neighbourhoods
CREATE TABLE IF NOT EXISTS countries (
  id TEXT PRIMARY KEY,
  code CHAR(2) UNIQUE NOT NULL,
  name TEXT NOT NULL,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  timezone TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS states (
  id TEXT PRIMARY KEY,
  country_id TEXT NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  center GEOGRAPHY(Point, 4326) NOT NULL,
  timezone TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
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
  entity_type TEXT NOT NULL CHECK (entity_type IN ('country', 'state', 'city', 'district', 'neighbourhood', 'water', 'terrain')),
  entity_id TEXT NOT NULL,
  name TEXT NOT NULL,
  geometry GEOGRAPHY(Geometry, 4326) NOT NULL,
  provenance TEXT NOT NULL DEFAULT 'real_geographical',
  source TEXT NOT NULL
);

-- 3. Destinations & Landmarks
CREATE TABLE IF NOT EXISTS destinations (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  district_id TEXT REFERENCES districts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  elevation_meters DOUBLE PRECISION NOT NULL DEFAULT 0,
  summary TEXT NOT NULL,
  description TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  best_season TEXT NOT NULL DEFAULT 'Year-round',
  visiting_hours TEXT NOT NULL DEFAULT 'Open access',
  provenance TEXT NOT NULL DEFAULT 'real_geographical',
  coordinate_source TEXT NOT NULL DEFAULT 'OpenStreetMap',
  has_3d_twin BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS landmarks (
  id TEXT PRIMARY KEY,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  architectural_era TEXT,
  model_type TEXT,
  height_meters DOUBLE PRECISION,
  footprint GEOGRAPHY(Polygon, 4326)
);

CREATE TABLE IF NOT EXISTS three_d_assets (
  id TEXT PRIMARY KEY,
  destination_id TEXT REFERENCES destinations(id) ON DELETE CASCADE,
  city_id TEXT REFERENCES cities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  asset_type TEXT NOT NULL CHECK (asset_type IN ('gltf', 'procedural_3d', 'osm_extrusion', 'photogrammetry')),
  asset_url TEXT,
  provenance TEXT NOT NULL,
  license TEXT NOT NULL DEFAULT 'GeoVista Procedural / OSM',
  lod_levels INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Roads & Real-Time Observations
CREATE TABLE IF NOT EXISTS roads (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  road_class TEXT NOT NULL,
  geometry GEOGRAPHY(LineString, 4326) NOT NULL,
  length_km DOUBLE PRECISION NOT NULL,
  free_flow_speed_kmh DOUBLE PRECISION,
  source TEXT NOT NULL DEFAULT 'OpenStreetMap'
);

CREATE TABLE IF NOT EXISTS traffic_observations (
  id BIGSERIAL PRIMARY KEY,
  road_id TEXT NOT NULL REFERENCES roads(id) ON DELETE CASCADE,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  current_speed_kmh DOUBLE PRECISION,
  free_flow_speed_kmh DOUBLE PRECISION,
  delay_minutes DOUBLE PRECISION,
  traffic_level TEXT NOT NULL CHECK (traffic_level IN ('smooth', 'moderate', 'congested', 'closed', 'unknown')),
  provider TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_status TEXT NOT NULL,
  confidence DOUBLE PRECISION,
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS weather_observations (
  id BIGSERIAL PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  coordinates GEOGRAPHY(Point, 4326) NOT NULL,
  temperature_c DOUBLE PRECISION NOT NULL,
  feels_like_c DOUBLE PRECISION,
  humidity_percent DOUBLE PRECISION,
  wind_speed_kmh DOUBLE PRECISION,
  wind_direction_deg DOUBLE PRECISION,
  cloud_cover_percent DOUBLE PRECISION,
  visibility_meters DOUBLE PRECISION,
  precipitation_mm DOUBLE PRECISION,
  snowfall_cm DOUBLE PRECISION,
  weather_code INTEGER,
  condition_label TEXT NOT NULL,
  provider TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data_status TEXT NOT NULL,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS road_incidents (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  incident_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  road_name TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  provider TEXT NOT NULL,
  source_url TEXT,
  status TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL
);

-- 5. Events, Public Advisories & Popularity Signals
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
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
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  destination_id TEXT REFERENCES destinations(id) ON DELETE SET NULL,
  query_text TEXT NOT NULL,
  recommendation_summary TEXT NOT NULL,
  basis JSONB NOT NULL DEFAULT '{}'::jsonb,
  engine TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. User Personalization & Itineraries
CREATE TABLE IF NOT EXISTS user_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_perspective TEXT NOT NULL DEFAULT 'aerial',
  units TEXT NOT NULL DEFAULT 'metric',
  theme_mode TEXT NOT NULL DEFAULT 'auto_solar',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saved_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  destination_id TEXT NOT NULL REFERENCES destinations(id) ON DELETE CASCADE,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, destination_id)
);

CREATE TABLE IF NOT EXISTS travel_itineraries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  city_id TEXT NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  days_count INTEGER NOT NULL,
  plan_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS booking_requests (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  city_slug TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hotel', 'restaurant', 'activity', 'transport')),
  provider TEXT NOT NULL,
  property_name TEXT NOT NULL,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  estimated_total_inr DOUBLE PRECISION,
  confirmation_ref TEXT,
  booking_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'awaiting_approval', 'referred', 'confirmed', 'cancelled', 'unavailable')),
  requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rescue_reports (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  city_slug TEXT NOT NULL,
  category TEXT NOT NULL,
  animal_type TEXT NOT NULL,
  description TEXT NOT NULL,
  urgency TEXT NOT NULL CHECK (urgency IN ('critical', 'urgent', 'standard')),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  location_label TEXT NOT NULL,
  organization_id TEXT,
  organization_name TEXT,
  organization_phone TEXT,
  reporter_contact_redacted TEXT,
  consent_given BOOLEAN NOT NULL DEFAULT FALSE,
  ai_classification_note TEXT,
  safety_guidance TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'awaiting_confirmation', 'submitted', 'acknowledged', 'in_progress', 'resolved', 'unable_to_contact')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Data Source Metadata & Health
CREATE TABLE IF NOT EXISTS data_source_metadata (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  is_configured BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'unconfigured',
  refresh_interval_sec INTEGER NOT NULL DEFAULT 300,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  requests_count BIGINT NOT NULL DEFAULT 0,
  cache_hits_count BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Spatial & Lookup Indexes
CREATE INDEX IF NOT EXISTS idx_destinations_location_gist ON destinations USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_destinations_city_cat ON destinations (city_id, category);
CREATE INDEX IF NOT EXISTS idx_roads_geometry_gist ON roads USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_boundaries_geometry_gist ON geographical_boundaries USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_weather_city_obs ON weather_observations (city_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_traffic_road_obs ON traffic_observations (road_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_city_dates ON events (city_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_incidents_city_status ON road_incidents (city_id, status);
