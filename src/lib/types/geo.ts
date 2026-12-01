export type HierarchyLevel =
  | "world"
  | "country"
  | "state"
  | "region"
  | "city"
  | "district"
  | "local_area"
  | "destination";

export type DataProvenance =
  | "real_geographical"
  | "osm_building_footprints"
  | "licensed_3d"
  | "procedural_3d"
  | "illustrative"
  | "simulated";

export type DataFreshnessStatus =
  | "live"
  | "recent"
  | "cached"
  | "delayed"
  | "unavailable"
  | "simulated";

export type CameraPerspective = "globe" | "aerial" | "terrain" | "city3d" | "satellite";

export interface HierarchyNode {
  id: string;
  slug: string;
  name: string;
  level: HierarchyLevel;
  parentId: string | null;
  countryCode: string;
  timezone: string;
  center: [number, number]; // [lng, lat]
  defaultZoom: number;
  defaultPitch: number;
  defaultBearing: number;
  elevationMeters: number;
  bbox?: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  summary: string;
  provenance: DataProvenance;
}

export type DestinationCategory =
  | "lake"
  | "river"
  | "mountain"
  | "garden"
  | "landmark"
  | "heritage"
  | "shrine"
  | "market"
  | "neighbourhood"
  | "bridge"
  | "road"
  | "restaurant"
  | "hotel"
  | "transport"
  | "emergency"
  | "park"
  | "viewpoint";

export interface OsmPoiRecord {
  id: string;
  name: string;
  category: string;
  group: "restaurant" | "hotel" | "market" | "attraction" | "cultural" | "transport" | "emergency";
  lat: number;
  lng: number;
  tags: Record<string, string>;
  source: string;
}

export interface PopularityBreakdown {
  searchFrequency: number;
  platformInteractions: number;
  ratingScore: number | null;
  ratingSource: string | null;
  visitationMetric: number | null;
  visitationSource: string | null;
  aiRecommendationScore: number;
  explanation: string;
}

export interface DestinationRecord {
  id: string;
  slug: string;
  citySlug: string;
  districtName: string;
  name: string;
  category: DestinationCategory;
  lat: number;
  lng: number;
  elevationMeters: number;
  summary: string;
  description: string;
  tags: string[];
  bestSeason: string;
  visitingHours: string;
  provenance: DataProvenance;
  coordinateSource: string;
  modelType?:
    | "shankaracharya_temple"
    | "hazratbal_shrine"
    | "pari_mahal"
    | "mughal_garden"
    | "clock_tower"
    | "houseboat_cluster"
    | "bridge_arch"
    | "urban_beacon";
  has3dTwin: boolean;
  popularity: PopularityBreakdown;
}

export interface WeatherHourlyPoint {
  time: string;
  temperatureC: number;
  precipitationMm: number;
  precipitationProbability: number | null;
  weatherCode: number;
  windSpeedKmh: number;
  snowfallCm: number;
}

export interface WeatherDailyPoint {
  date: string;
  tempMaxC: number;
  tempMinC: number;
  weatherCode: number;
  precipitationSumMm: number;
  snowfallSumCm: number;
  sunrise: string;
  sunset: string;
}

export interface WeatherAlert {
  id: string;
  title: string;
  severity: "advisory" | "watch" | "warning";
  description: string;
  source: string;
  validFrom: string;
  validUntil: string;
}

export interface LiveWeatherIntelligence {
  citySlug: string;
  coordinates: { lat: number; lng: number };
  elevationMeters: number;
  timezone: string;
  provider: string;
  freshness: DataFreshnessStatus;
  observedAt: string;
  fetchedAt: string;
  cacheTtlSeconds: number;
  current: {
    temperatureC: number | null;
    feelsLikeC: number | null;
    humidityPercent: number | null;
    windSpeedKmh: number;
    windDirectionDeg: number;
    cloudCoverPercent: number;
    visibilityMeters: number | null;
    precipitationMm: number;
    rainMm: number;
    snowfallCm: number;
    snowDepthMeters: number | null;
    weatherCode: number;
    conditionLabel: string;
    isDay: boolean;
  };
  sunrise: string | null;
  sunset: string | null;
  hourly: WeatherHourlyPoint[];
  daily: WeatherDailyPoint[];
  alerts: WeatherAlert[];
  atmosphereCue: {
    effect: "none" | "rain" | "snow" | "fog" | "overcast";
    intensity: number; // 0..1
    note: string;
  };
}

export type TrafficLevel =
  | "smooth"
  | "moderate"
  | "congested"
  | "severe"
  | "very_slow"
  | "closed"
  | "unknown";

export interface RoadCorridorFeature {
  id: string;
  citySlug: string;
  name: string;
  roadClass: "highway" | "arterial" | "boulevard" | "bridge" | "local";
  coordinates: [number, number][]; // [lng, lat][]
  lengthKm: number;
  freeFlowSpeedKmh: number | null;
  currentSpeedKmh: number | null;
  delayMinutes: number | null;
  trafficLevel: TrafficLevel;
  freshness: DataFreshnessStatus;
  isSimulated: boolean;
  source: string;
  observedAt: string | null;
  providerUpdatedAt?: string;
  confidence?: number;
  isClosed?: boolean;
  notes: string;
}

export interface RoadIncidentRecord {
  id: string;
  citySlug: string;
  title: string;
  type: "closure" | "construction" | "restriction" | "accident" | "weather_hazard";
  severity: "low" | "medium" | "high";
  roadName: string;
  lat: number;
  lng: number;
  source: string;
  sourceUrl?: string;
  status: "active" | "scheduled" | "unverified" | "resolved";
  freshness: DataFreshnessStatus;
  isSimulated: boolean;
  reportedAt: string | null;
  validFrom?: string;
  updatedAt?: string;
  fetchedAt?: string;
  validUntil: string | null;
  description: string;
}

export interface TrafficIntelligenceBundle {
  citySlug: string;
  provider: string;
  coverageStatus: "live" | "partial" | "unavailable" | "simulated";
  freshness: DataFreshnessStatus;
  isSimulated: boolean;
  fetchedAt: string;
  explanation: string;
  corridors: RoadCorridorFeature[];
  incidents: RoadIncidentRecord[];
  incidentCoverage?: "reported" | "empty_response" | "unavailable" | "simulated";
  incidentSource?: string;
  incidentFetchedAt?: string;
}

export interface LocalEventRecord {
  id: string;
  citySlug: string;
  title: string;
  category: "festival" | "cultural" | "seasonal" | "exhibition" | "civic" | "tourism";
  venue: string;
  lat: number;
  lng: number;
  startDate: string;
  endDate: string;
  status: "ongoing" | "upcoming" | "seasonal_active";
  source: string;
  sourceUrl: string;
  verified: boolean;
  description: string;
}

export interface PublicAdvisoryRecord {
  id: string;
  citySlug: string;
  title: string;
  category: "weather" | "road_disruption" | "tourist" | "seasonal" | "emergency";
  severity: "info" | "caution" | "warning";
  source: string;
  sourceUrl: string;
  issuedAt: string;
  validUntil: string | null;
  status: "active" | "advisory_check_official";
  summary: string;
}

export type RouteMode = "driving" | "walking" | "cycling" | "transit";
export interface RouteWaypoint { name: string; lat: number; lng: number }

export interface RouteResult {
  mode?: RouteMode;
  waypoints?: RouteWaypoint[];
  trafficDelayMinutes?: number;
  fetchedAt?: string;
  origin: { name: string; lat: number; lng: number };
  destination: { name: string; lat: number; lng: number };
  distanceKm: number;
  durationMinutes: number;
  trafficAdjustedMinutes: number | null;
  trafficStatus: TrafficLevel | "baseline_free_flow";
  geometry: [number, number][]; // [lng, lat][]
  alternatives?: RouteResult[];
  incidents?: string[];
  steps: { instruction: string; distanceMeters: number; durationSeconds: number }[];
  source: string;
  freshness: DataFreshnessStatus;
  note: string;
}

export interface MapUIAction {
  type: "flyTo" | "openPopup" | "showRoute" | "highlightMarkers" | "toggleLayer";
  payload: Record<string, unknown>;
}

export interface AgentToolExecution {
  tool: string;
  input: Record<string, unknown>;
  summary: string;
  source: string;
  freshness: DataFreshnessStatus;
  durationMs: number;
}

export interface PlaceImageInfo {
  imageUrl: string;
  thumbnailUrl?: string;
  isNearby?: boolean;
  title: string;
  extract?: string;
  sourceUrl: string;
  attribution: string;
}

export interface AgentResponsePayload {
  reply: string;
  engine: "gemini" | "openai" | "deterministic_tool_orchestrator";
  model: string;
  toolExecutions: AgentToolExecution[];
  mapActions: MapUIAction[];
  referencedDestinations: DestinationRecord[];
  placeImage?: PlaceImageInfo | null;
  activeRoute?: RouteResult | null;
  requiresConfirmation?: {
    actionType: "save_itinerary" | "share_location" | "booking_inquiry";
    label: string;
    payload: Record<string, unknown>;
  } | null;
  timestamp: string;
}

export interface DataSourceHealth {
  id: string;
  name: string;
  category: "weather" | "traffic" | "routing" | "geocoding" | "tiles" | "ai" | "events";
  configured: boolean;
  status: "healthy" | "degraded" | "unconfigured" | "error";
  lastSuccessAt: string | null;
  lastError: string | null;
  refreshIntervalSec: number;
  requestsCount: number;
  cacheHitsCount: number;
}

export type WeatherSimulationCondition = "off" | "clear" | "rain" | "snow" | "fog";

export interface LayerToggles {
  // Terrain
  terrain3d: boolean;
  elevationLabels: boolean;
  mountainShading: boolean;
  // City
  buildings3d: boolean;
  landmarks3d: boolean;
  roads: boolean;
  bridges: boolean;
  // Hydrography
  lakes: boolean;
  rivers: boolean;
  waterBodies: boolean;
  hydrology: boolean;
  // Live Intelligence
  traffic: boolean;
  trafficIncidents: boolean;
  weatherFx: boolean;
  rainfall: boolean;
  cloudCoverage: boolean;
  // Discovery
  showAttractions: boolean;
  showRestaurants: boolean;
  showHotels: boolean;
  showMarkets: boolean;
  showCultural: boolean;
  // Simulation
  dayNightAuto: boolean;
  forceNight: boolean;
  simulationMode: boolean;
  weatherSimulation: WeatherSimulationCondition;
}

export const DEFAULT_LAYER_TOGGLES: LayerToggles = {
  terrain3d: true,
  elevationLabels: true,
  mountainShading: true,
  buildings3d: true,
  landmarks3d: true,
  roads: true,
  bridges: true,
  lakes: true,
  rivers: true,
  waterBodies: true,
  hydrology: true,
  traffic: true,
  trafficIncidents: true,
  weatherFx: true,
  rainfall: true,
  cloudCoverage: true,
  showAttractions: true,
  showRestaurants: false,
  showHotels: false,
  showMarkets: true,
  showCultural: true,
  dayNightAuto: true,
  forceNight: false,
  simulationMode: false,
  weatherSimulation: "off",
};
