export type TruthClass = "OBSERVED" | "DERIVED" | "INFERRED" | "PREDICTED" | "SIMULATED";

export type BoundingBox = {
  min_lon: number;
  min_lat: number;
  max_lon: number;
  max_lat: number;
};

export type Observation = {
  id?: string;
  observation_id?: string;
  entity_id: string;
  canonical_name?: string;
  measure?: string;
  metric_name?: string;
  value?: number;
  value_numeric?: number;
  unit?: string;
  starts_at: string;
  ends_at?: string;
  observed_at?: string;
  truth_class?: TruthClass;
  confidence?: number;
  evidence_locator?: string;
  evidence_id?: string;
  point?: [number, number];
  coordinates?: [number, number];
  is_anomaly?: boolean;
  anomaly_score?: number;
  source_slug?: string;
  source_name?: string;
  evidence_content_hash?: string;
  properties?: Record<string, any>;
};

export type GeometryFeature = {
  id: string;
  entity_id: string;
  canonical_name: string;
  geometry_kind: string;
  geometry: GeoJSON.Geometry;
  evidence_id?: string;
  source_slug?: string;
  properties?: Record<string, any>;
};

export type EvidenceCitation = {
  evidence_id: string;
  source_id: string;
  source_slug: string;
  source_name: string;
  locator: string;
  retrieved_at: string;
  content_hash?: string | null;
  excerpt?: string | null;
};

export type Event = {
  id: string;
  event_id?: string;
  canonical_name?: string;
  title?: string;
  event_type?: string;
  kind?: string;
  category?: string;
  starts_at?: string;
  ends_at?: string;
  occurred_at?: string;
  time_precision?: string;
  magnitude?: number;
  confidence?: number;
  truth_class?: TruthClass;
  evidence_id?: string;
  evidence_locator?: string;
  evidence_content_hash?: string;
  attributes?: Record<string, any>;
  properties?: Record<string, any>;
  geometry?: GeoJSON.Geometry;
  coordinates?: [number, number]; // [longitude, latitude]
  point?: [number, number];
  source_slug?: string;
  source_name?: string;
};

export type LiveEventsResponse = {
  earthquakes: Event[];
  natural_events: Event[];
  sources: Record<string, { status: 'fresh' | 'stale' | 'unavailable'; retrieved_at?: string; count: number; error?: string }>;
  as_of: string;
};

export type LiveContextResponse = {
  news: Array<{ title: string; url: string; domain: string; published_at: string; language: string; source_country: string }>;
  climate: null | { period: string; global_temperature_anomaly_c: number; unit: string; baseline: string; measure: string; source: string; source_url: string; truth_class: TruthClass; cadence: string };
  sources: Record<string, { status: 'fresh' | 'stale' | 'unavailable'; retrieved_at?: string; count: number; error?: string }>;
  as_of: string;
};

export type AssistantContext = {
  selected_entity_id?: string;
  map_bounds?: BoundingBox;
  travel_preferences?: { pace?: 'relaxed' | 'balanced' | 'packed'; photo_interest?: string };
};

export type AssistantMapContext = {
  evidence: Array<{ evidence_id: string; source_name: string; retrieved_at: string }>;
  [key: string]: unknown;
};

export type SatelliteFilterSpec = {
  q?: string;
  country?: string;
  purpose?: string;
  orbit_tier?: string;
  label?: string;
  matchedNoradIds?: string[];
};

export type AssistantAction =
  | {
      type: 'set_layer_visibility';
      layer_id: string;
      visible: boolean;
    }
  | {
      type: 'fly_to';
      center: [number, number];
      zoom?: number;
    }
  | {
      type: 'select_entity';
      entity_type: 'aircraft' | 'satellite' | 'vessel' | 'event' | 'hazard' | 'camera';
      id: string;
      name?: string;
      coordinates?: [number, number];
      satellite_data?: SatelliteState;
    }
  | {
      type: 'discover_places';
      category?: PlaceCategory;
      query?: string;
      center?: [number, number];
    }
  | {
      type: 'filter_satellites';
      q?: string;
      country?: string;
      purpose?: string;
      orbit_tier?: string;
      label?: string;
      clear?: boolean;
      matched_norad_ids?: string[];
      matched_satellites?: SatelliteState[];
    };

export type PlaceCategory = 'stays' | 'food' | 'scenery' | 'nightlife';

export interface PlaceItem {
  id: string;
  name: string;
  category: PlaceCategory;
  latitude: number;
  longitude: number;
  rating?: number | null;
  user_rating_count?: number | null;
  price_level?: string | null;
  price_display?: string | null;
  formatted_address: string;
  summary: string;
  photos: string[];
  google_maps_url?: string | null;
  website_url?: string | null;
  aerial_view_url?: string | null;
  verified?: boolean;
}

export interface YouTubeTour {
  video_id: string;
  title: string;
  channel_title: string;
  thumbnail_url: string;
  video_url: string;
  published_at: string;
}

export interface AerialViewVideo {
  state: string;
  video_url?: string;
  landscape_uri?: string;
  portrait_uri?: string;
}

export type AirportInfo = {
  icao: string;
  iata: string;
  name: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  coordinates: [number, number];
};

export type AircraftState = {
  id: string;
  observation_id?: string;
  entity_id: string;
  canonical_name: string;
  measure?: string;
  value?: number;
  unit?: string;
  truth_class: TruthClass;
  observed_at: string;
  longitude: number;
  latitude: number;
  geometry?: GeoJSON.Geometry;
  evidence_locator?: string;
  evidence_content_hash?: string;
  source_slug: string;
  source_name: string;
  confidence?: number;
  attributes: {
    icao24?: string;
    /** Exact ICAO Doc 8643 type, only when a separate evidence-backed source supplies it. */
    icao_type_designator?: string | null;
    icao_type_model_name?: string | null;
    icao_type_registration?: string | null;
    icao_type_source?: string | null;
    icao_type_evidence_locator?: string | null;
    icao_type_verified?: boolean;
    icao_type_truth_class?: TruthClass | string;
    icao_type_status?: string;
    icao_type_conflict?: boolean;
    icao_type_conflicting_sources?: string[];
    callsign?: string | null;
    origin_country?: string;
    baro_altitude?: number | null;
    geo_altitude?: number | null;
    velocity?: number | null;
    true_track?: number | null;
    vertical_rate?: number | null;
    on_ground?: boolean | null;
    squawk?: string | null;
    position_source?: number;
    category?: number | null;
    departure_airport?: AirportInfo;
    destination_airport?: AirportInfo;
    departure_time?: string;
    departure_time_formatted?: string;
    estimated_arrival_time?: string;
    estimated_arrival_time_formatted?: string;
    flight_progress_pct?: number;
    flight_phase?: string;
    airline?: string;
    distance_flown_km?: number;
    remaining_distance_km?: number;
    total_distance_km?: number;
    is_international?: boolean;
    classification?: 'military' | 'commercial' | 'private';
  };
};

export type VesselState = {
  id?: string;
  observation_id?: string;
  entity_id: string;
  canonical_name: string;
  measure?: string;
  value?: number; // sog_knots
  unit?: string;
  truth_class: TruthClass;
  observed_at: string;
  longitude: number;
  latitude: number;
  geometry?: GeoJSON.Geometry;
  evidence_locator?: string;
  evidence_content_hash?: string;
  source_slug: string;
  source_name: string;
  confidence?: number;
  attributes: {
    mmsi: string;
    imo?: string | null;
    callsign?: string | null;
    flag: string;
    ship_type: string;
    sog_knots?: number;
    sog?: number;
    cog_degrees?: number | null;
    cog?: number | null;
    heading_degrees?: number | null;
    heading?: number | null;
    draft_meters?: number | null;
    draft?: number | null;
    destination: string;
    eta?: string | null;
    nav_status: string;
  };
};

export type SatelliteState = {
  id?: string;
  observation_id?: string;
  entity_id: string;
  canonical_name: string;
  measure?: string;
  value?: number; // altitude_km
  unit?: string;
  truth_class: TruthClass;
  observed_at: string;
  longitude: number;
  latitude: number;
  geometry?: GeoJSON.Geometry;
  evidence_locator?: string;
  evidence_content_hash?: string;
  source_slug: string;
  source_name: string;
  confidence?: number;
  attributes: {
    norad_id: string;
    designator: string;
    category: string;
    operator: string;
    launch_date?: string;
    country_code?: string;
    country?: string;
    mission_purpose?: string;
    ops_status?: string;
    launch_site?: string;
    tags?: string[];
    altitude_km: number;
    velocity_kms: number;
    apogee_km: number;
    perigee_km: number;
    inclination_deg: number;
    period_min: number;
    eccentricity: number;
    ground_track?: [number, number][];
    calculation_method?: string;
    derivation_class?: string;
    element_set_status?: 'fresh' | 'stale' | 'sample';
    elements_retrieved_at?: string;
    elements_epoch?: string;
    elements_age_hours?: number;
    position_calculated_at?: string;
  };
};

export type CameraEntity = {
  id?: string;
  observation_id?: string;
  entity_id: string;
  canonical_name: string;
  measure?: string;
  value?: number;
  unit?: string;
  truth_class: TruthClass;
  observed_at: string;
  longitude: number;
  latitude: number;
  geometry?: GeoJSON.Geometry;
  evidence_locator?: string;
  evidence_content_hash?: string;
  source_slug: string;
  source_name: string;
  confidence?: number;
  attributes: {
    camera_id: string;
    region: string;
    operator: string;
    status: string;
    stream_type: string;
    snapshot_url: string;
    stream_url: string;
    view_direction: string;
    resolution: string;
  };
};

export type ThermalAnomalyEvent = {
  id?: string;
  observation_id?: string;
  entity_id: string;
  canonical_name: string;
  measure?: string;
  value?: number; // FRP in MW
  unit?: string;
  truth_class: TruthClass;
  observed_at: string;
  longitude: number;
  latitude: number;
  geometry?: GeoJSON.Geometry;
  evidence_locator?: string;
  evidence_content_hash?: string;
  source_slug: string;
  source_name: string;
  confidence?: number;
  attributes: {
    fire_id: string;
    region: string;
    brightness_kelvin: number;
    frp_mw: number;
    confidence_level: string;
    satellite: string;
    instrument: string;
    daynight: string;
  };
};

export type InfrastructureNode = {
  id?: string;
  observation_id?: string;
  entity_id: string;
  canonical_name: string;
  measure?: string;
  value?: number;
  unit?: string;
  truth_class: TruthClass;
  observed_at: string;
  longitude: number;
  latitude: number;
  geometry?: GeoJSON.Geometry;
  evidence_locator?: string;
  evidence_content_hash?: string;
  source_slug: string;
  source_name: string;
  confidence?: number;
  attributes: {
    node_id: string;
    node_type: "airport" | "port" | "spaceport";
    country: string;
    elevation_m: number;
    operator: string;
    status: string;
    primary_code: string;
    secondary_code?: string | null;
    capabilities: string[];
  };
};

export type AircraftTrackPoint = {
  observation_id: string;
  entity_id: string;
  canonical_name: string;
  measure: string;
  value: number;
  unit: string;
  observed_at: string;
  longitude: number;
  latitude: number;
  evidence_locator: string;
  evidence_content_hash?: string;
  source_slug: string;
  attributes: Record<string, any>;
};

export type SourceHealth = {
  source_slug: string;
  source_name: string;
  publisher?: string;
  last_run_status?: string | null;
  last_successful_ingest?: string | null;
  freshness_observed_at?: string | null;
  total_runs?: number;
  total_records_persisted?: number;
  is_healthy?: boolean;
  status?: 'healthy' | 'degraded' | 'unhealthy';
  source_kind?: string;
  last_polled_at?: string | null;
  last_observation_at?: string | null;
  records_count?: number;
};

export type Alert = {
  id: string;
  rule_id: string;
  rule_name?: string;
  event_id?: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  status: "ACTIVE" | "ACKNOWLEDGED" | "RESOLVED" | "SUPPRESSED";
  title?: string;
  summary?: string;
  context_summary?: Record<string, any>;
  created_at: string;
  evidence_id?: string;
  point?: [number, number];
  truth_class?: TruthClass;
  source?: string;
  description?: string;
};

export type WorldContext = {
  query_scope: {
    spatial?: { bounding_box?: BoundingBox; filter_type?: string };
    temporal?: { valid_at?: string; starts_at?: string; ends_at?: string; precision?: string };
    entity_ids?: string[];
    entity_kind?: string;
    limit?: number;
  };
  entities: Array<{
    id: string;
    canonical_name: string;
    entity_kind: string;
    attributes?: Record<string, any>;
  }>;
  observations: Observation[];
  events: Event[];
  geometries: GeometryFeature[];
  relationships: Array<{
    id: string;
    subject_entity_id: string;
    predicate: string;
    object_entity_id: string;
    confidence?: number;
    evidence_id?: string;
  }>;
  claims: Array<{
    id: string;
    entity_id: string;
    claim_type: string;
    truth_class: TruthClass;
    content: string;
    confidence?: number;
  }>;
  evidence: EvidenceCitation[];
  assumptions_or_limitations: string[];
};

export type AnomalyFindingSummary = {
  id: string;
  entity_id: string;
  entity_name: string;
  metric: string;
  unit: string;
  observed_value: number;
  observed_at: string;
  expected_value: number | null;
  deviation: number;
  anomaly_score: number;
  detection_method: string;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  status: "NEW" | "ACTIVE" | "RESOLVED" | "SUPPRESSED";
  explanation: string;
  evidence_references?: string[];
};

export type PredictionPointSummary = {
  id: string;
  step_index: number;
  forecast_timestamp: string;
  predicted_value: number;
  lower_bound: number | null;
  upper_bound: number | null;
  confidence_level: number | null;
  method: string;
  truth_class: string;
};

export type PredictionRunSummary = {
  id: string;
  entity_id: string;
  metric: string;
  unit: string;
  status: "CREATED" | "RUNNING" | "COMPLETED" | "FAILED" | "INSUFFICIENT_DATA";
  selected_method: string;
  observations_count: number;
  trajectory_points_count: number;
  created_at: string;
};

const apiBase = import.meta.env.VITE_WORLDOS_API?.trim().replace(/\/$/, "") || (import.meta.env.DEV ? "http://localhost:8000" : "https://worldos-api.onrender.com");
export const API_BASE = apiBase.replace(/\/+$/, "");

export async function populationObservations(): Promise<Observation[]> {
  const response = await fetch(`${apiBase}/observations?measure=population.total`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function geometryFeatures(geometryKind: string = "country_boundary"): Promise<GeometryFeature[]> {
  const query = geometryKind ? `?geometry_kind=${encodeURIComponent(geometryKind)}` : "";
  const response = await fetch(`${apiBase}/geometries${query}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function fetchWorldContext(params: {
  bbox?: BoundingBox;
  valid_at?: string;
  start?: string;
  end?: string;
  entity_kind?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<WorldContext> {
  // Handle antimeridian-crossing bounds (min_lon > max_lon) across 180th meridian
  if (params.bbox && params.bbox.min_lon > params.bbox.max_lon) {
    const boxA: BoundingBox = {
      min_lon: params.bbox.min_lon,
      min_lat: params.bbox.min_lat,
      max_lon: 180,
      max_lat: params.bbox.max_lat,
    };
    const boxB: BoundingBox = {
      min_lon: -180,
      min_lat: params.bbox.min_lat,
      max_lon: params.bbox.max_lon,
      max_lat: params.bbox.max_lat,
    };
    const [resA, resB] = await Promise.all([
      fetchWorldContext({ ...params, bbox: boxA }),
      fetchWorldContext({ ...params, bbox: boxB }),
    ]);

    const dedupe = <T extends Record<string, any>>(listA: T[] = [], listB: T[] = []): T[] => {
      const seen = new Set<string>();
      const out: T[] = [];
      for (const item of [...listA, ...listB]) {
        const key = item.id || item.entity_id || item.evidence_id || item.claim_id || item.geometry_id || JSON.stringify(item);
        if (!seen.has(key)) {
          seen.add(key);
          out.push(item);
        }
      }
      return out;
    };

    return {
      query_scope: resA.query_scope,
      entities: dedupe(resA.entities, resB.entities),
      observations: dedupe(resA.observations, resB.observations),
      events: dedupe(resA.events, resB.events),
      geometries: dedupe(resA.geometries, resB.geometries),
      relationships: dedupe(resA.relationships, resB.relationships),
      claims: dedupe(resA.claims, resB.claims),
      evidence: dedupe(resA.evidence, resB.evidence),
      assumptions_or_limitations: Array.from(new Set([...(resA.assumptions_or_limitations || []), ...(resB.assumptions_or_limitations || [])])),
    };
  }

  const searchParams = new URLSearchParams();
  if (params.bbox) {
    searchParams.set("min_lon", params.bbox.min_lon.toFixed(5));
    searchParams.set("min_lat", params.bbox.min_lat.toFixed(5));
    searchParams.set("max_lon", params.bbox.max_lon.toFixed(5));
    searchParams.set("max_lat", params.bbox.max_lat.toFixed(5));
  }
  if (params.valid_at) searchParams.set("valid_at", params.valid_at);
  if (params.start) searchParams.set("start", params.start);
  if (params.end) searchParams.set("end", params.end);
  if (params.entity_kind) searchParams.set("entity_kind", params.entity_kind);
  if (params.limit) searchParams.set("limit", String(params.limit));

  const query = searchParams.toString() ? `?${searchParams.toString()}` : "";
  const response = await fetch(`${apiBase}/context${query}`, { signal: params.signal });
  if (!response.ok) throw new Error(`API error ${response.status} fetching context`);
  return response.json();
}

export async function fetchSourceHealth(): Promise<SourceHealth[]> {
  const response = await fetch(`${apiBase}/sources/health`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching source health`);
  return response.json();
}

export async function fetchAlerts(status?: string, severity?: string, limit: number = 50): Promise<Alert[]> {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (severity) params.set("severity", severity);
  params.set("limit", String(limit));
  const response = await fetch(`${apiBase}/alerts?${params.toString()}`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching alerts`);
  return response.json();
}

export async function fetchEvents(limit: number = 100): Promise<Event[]> {
  const response = await fetch(`${apiBase}/events?limit=${limit}`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching events`);
  return response.json();
}

export async function fetchLiveEvents(): Promise<LiveEventsResponse> {
  const response = await fetch(`${apiBase}/events/live`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching live events`);
  return response.json();
}

export async function fetchLiveContext(): Promise<LiveContextResponse> {
  const response = await fetch(`${apiBase}/context/live`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching live context`);
  return response.json();
}

export type AssistantSessionResponse = {
  signedUrl?: string;
  conversationToken?: string;
};

export async function getAssistantSession(): Promise<AssistantSessionResponse> {
  const response = await fetch(`${apiBase}/assistant/elevenlabs/session`, { method: 'POST' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || `Voice assistant unavailable (${response.status})`);
  const signedUrl = typeof body.signed_url === 'string' && body.signed_url.trim() ? body.signed_url.trim() : undefined;
  const conversationToken = typeof body.conversation_token === 'string' && body.conversation_token.trim() ? body.conversation_token.trim() : undefined;
  if (!signedUrl && !conversationToken) {
    throw new Error('Voice assistant returned an invalid session token or signed URL');
  }
  return { signedUrl, conversationToken };
}

export async function getAssistantSessionToken(): Promise<string> {
  const session = await getAssistantSession();
  return session.signedUrl || session.conversationToken || '';
}

export async function fetchAssistantMapContext(context: AssistantContext): Promise<AssistantMapContext> {
  const response = await fetch(`${apiBase}/assistant/map-context`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(context),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Map context unavailable (${response.status})`);
  }
  return response.json();
}

export interface TravelActivityItem {
  time_of_day: string;
  title: string;
  description: string;
  location_name: string;
  lat: number;
  lon: number;
  rating?: number;
  type?: 'sight' | 'food' | 'scenic' | 'hidden_gem';
}

export interface TravelDayItem {
  day_number: number;
  theme: string;
  activities: TravelActivityItem[];
}

export interface TravelHighlightItem {
  name: string;
  summary: string;
  lat: number;
  lon: number;
  rating?: number;
  type?: string;
  address?: string;
}

export interface TravelPlanResponse {
  status: string;
  destination: string;
  country: string;
  summary: string;
  center: [number, number];
  zoom: number;
  days: TravelDayItem[];
  famous_attractions: TravelHighlightItem[];
  local_food_recommendations: TravelHighlightItem[];
  pro_tips: string[];
  social_intelligence?: Array<{ platform: string; title: string; url: string; snippet?: string }>;
  web_intelligence?: Array<{ platform: string; title: string; url: string; snippet?: string; source?: string }>;
  spoken_summary: string;
  source: string;
}

export interface IntelligenceSearchResult {
  platform: string;
  title: string;
  url: string;
  snippet?: string;
  source?: string;
}

export interface IntelligenceSearchResponse {
  status: string;
  query: string;
  platform: string;
  count: number;
  results: IntelligenceSearchResult[];
}

export async function fetchIntelligenceSearch(
  query: string,
  platform: string = 'auto',
  limit: number = 5
): Promise<IntelligenceSearchResponse> {
  const params = new URLSearchParams({
    q: query,
    platform,
    limit: String(limit),
  });
  const response = await fetch(`${apiBase}/intelligence/search?${params.toString()}`);
  if (!response.ok) throw new Error(`API error ${response.status} searching intelligence`);
  return response.json();
}

export async function fetchTravelPlan(
  destination: string,
  days: number = 3,
  pace: string = 'balanced',
  interest: string = ''
): Promise<TravelPlanResponse> {
  const params = new URLSearchParams({
    destination,
    days: String(days),
    pace,
    interest,
  });
  const response = await fetch(`${apiBase}/assistant/travel-plan?${params.toString()}`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching travel plan`);
  return response.json();
}

// ----------------------------------------------------------------------------
// Navigation & Flight Plans API
// ----------------------------------------------------------------------------

export interface RoadRouteStep {
  step_number: number;
  instruction: string;
  maneuver_type: string;
  street_name: string;
  distance_m: number;
  distance_formatted: string;
  duration_s: number;
  duration_formatted: string;
  coordinates: [number, number]; // [lon, lat]
}

export interface RoadRouteResponse {
  route_id: string;
  origin_name: string;
  origin_coords: [number, number];
  destination_name: string;
  destination_coords: [number, number];
  total_distance_km: number;
  total_distance_formatted: string;
  total_duration_min: number;
  total_duration_formatted: string;
  primary_roads: string[];
  summary: string;
  steps: RoadRouteStep[];
  polyline: [number, number][]; // [[lon, lat], ...]
  is_estimated?: boolean;
  routing_provider?: string;
  external_directions_url?: string | null;
  limitation_note?: string | null;
}

export interface UserNavigationState {
  isActive: boolean;
  isSimulating: boolean;
  simulationSpeed: number; // 1, 2, 4, 8
  currentCoords: [number, number]; // [lon, lat]
  heading: number; // 0-360 degrees
  speed_kmh: number;
  altitude_m: number;
  currentStepIndex: number;
  distanceToNextStep_m: number;
  remainingDistance_m: number;
  remainingDuration_s: number;
  isCameraFollowing: boolean;
  hasArrived: boolean;
  accuracy_m?: number;
}

export function computeDistanceMeters(
  coords1: [number, number],
  coords2: [number, number]
): number {
  const R = 6371000;
  const dLat = ((coords2[1] - coords1[1]) * Math.PI) / 180;
  const dLon = ((coords2[0] - coords1[0]) * Math.PI) / 180;
  const lat1 = (coords1[1] * Math.PI) / 180;
  const lat2 = (coords2[1] * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(lat1) * Math.cos(lat2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function computeBearingDegrees(
  from: [number, number],
  to: [number, number]
): number {
  const lon1 = (from[0] * Math.PI) / 180;
  const lat1 = (from[1] * Math.PI) / 180;
  const lon2 = (to[0] * Math.PI) / 180;
  const lat2 = (to[1] * Math.PI) / 180;

  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

export interface AirportSummary {
  icao: string;
  iata: string;
  name: string;
  city: string;
  country: string;
  latitude: number;
  longitude: number;
}

export interface InboundFlightPlan {
  flight_id: string;
  airline: string;
  airline_code: string;
  flight_number: string;
  origin_country: string;
  origin_country_code: string;
  origin_city: string;
  origin_airport: AirportSummary;
  destination_city: string;
  destination_airport: AirportSummary;
  aircraft_type: string;
  departure_time_schedule: string;
  duration_hours: number;
  duration_formatted: string;
  distance_km: number;
  frequency: string;
  is_direct: boolean;
  waypoints_3d: [number, number, number][]; // [lon, lat, alt_m]
}

export interface FlightPlansResponse {
  destination: string;
  destination_city: string;
  destination_airport: AirportSummary;
  total_inbound_flights: number;
  origin_countries: string[];
  flights: InboundFlightPlan[];
}

export async function fetchAirports(query: string = '', limit: number = 30): Promise<AirportSummary[]> {
  const params = new URLSearchParams();
  if (query) params.append('query', query);
  if (limit) params.append('limit', String(limit));
  const response = await fetch(`${apiBase}/navigation/airports?${params.toString()}`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching airports`);
  return response.json();
}

export async function fetchInboundFlightPlans(
  destination: string,
  origin?: string,
  originCountry?: string
): Promise<FlightPlansResponse> {
  const params = new URLSearchParams({ destination });
  if (origin && origin.trim() && origin.trim().toUpperCase() !== 'ALL') {
    params.append('origin', origin.trim());
  }
  if (originCountry && originCountry !== 'ALL') {
    params.append('origin_country', originCountry);
  }
  const response = await fetch(`${apiBase}/navigation/flight-plans?${params.toString()}`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching flight plans`);
  return response.json();
}

export interface GeocodeResult {
  query: string;
  name: string;
  latitude: number;
  longitude: number;
  formatted_address: string;
}

export async function geocodeLocation(query: string): Promise<GeocodeResult | null> {
  if (!query || query.trim().length < 2) return null;
  const params = new URLSearchParams({ query: query.trim() });
  try {
    const response = await fetch(`${apiBase}/navigation/geocode?${params.toString()}`);
    if (!response.ok) return null;
    return response.json();
  } catch (err) {
    console.warn('Geocoding request failed:', err);
    return null;
  }
}

export async function fetchRoadRoute(
  originLat: number,
  originLon: number,
  destLat: number,
  destLon: number,
  originName: string = '',
  destName: string = ''
): Promise<RoadRouteResponse> {
  const params = new URLSearchParams({
    origin_lat: String(originLat),
    origin_lon: String(originLon),
    dest_lat: String(destLat),
    dest_lon: String(destLon),
    origin_name: originName,
    dest_name: destName,
  });
  const response = await fetch(`${apiBase}/navigation/road-route?${params.toString()}`);
  if (!response.ok) throw new Error(`API error ${response.status} calculating road route`);
  return response.json();
}

export async function fetchEntityContext(entityId: string): Promise<WorldContext> {
  const response = await fetch(`${apiBase}/entities/${encodeURIComponent(entityId)}/context`);
  if (!response.ok) throw new Error(`API error ${response.status} fetching entity context`);
  return response.json();
}

export async function anomalyFindings(metric?: string): Promise<AnomalyFindingSummary[]> {
  const query = metric ? `?metric=${encodeURIComponent(metric)}` : "";
  const response = await fetch(`${apiBase}/anomalies/findings${query}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function predictionRuns(metric?: string): Promise<PredictionRunSummary[]> {
  const query = metric ? `?metric=${encodeURIComponent(metric)}` : "";
  const response = await fetch(`${apiBase}/predictions/runs${query}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function fetchDecisions(limit: number = 50): Promise<any[]> {
  const response = await fetch(`${apiBase}/decisions?limit=${limit}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function fetchScenarios(limit: number = 50): Promise<any[]> {
  const response = await fetch(`${apiBase}/scenarios?limit=${limit}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function fetchSimulations(limit: number = 50): Promise<any[]> {
  const response = await fetch(`${apiBase}/simulations?limit=${limit}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function fetchClaims(limit: number = 50): Promise<any[]> {
  const response = await fetch(`${apiBase}/claims?limit=${limit}`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}


export async function predictionTrajectory(runId: string): Promise<PredictionPointSummary[]> {
  const response = await fetch(`${apiBase}/predictions/runs/${encodeURIComponent(runId)}/trajectory`);
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  return response.json();
}

export async function fetchAircraftStates(
  bbox?: BoundingBox,
  limit: number = 20_000,
  signal?: AbortSignal
): Promise<AircraftState[]> {
  if (bbox && bbox.min_lon > bbox.max_lon) {
    const parts = await Promise.all([
      fetchAircraftStates({ ...bbox, max_lon: 180 }, limit, signal),
      fetchAircraftStates({ ...bbox, min_lon: -180 }, limit, signal),
    ]);
    return [...new Map(parts.flat().map(row => [row.entity_id || row.id, row])).values()];
  }
  const params = new URLSearchParams();
  if (bbox) {
    params.set("min_lon", bbox.min_lon.toFixed(4));
    params.set("min_lat", bbox.min_lat.toFixed(4));
    params.set("max_lon", bbox.max_lon.toFixed(4));
    params.set("max_lat", bbox.max_lat.toFixed(4));
  }
  params.set("limit", String(limit));
  const response = await fetch(`${apiBase}/aircraft/states?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`API returned ${response.status} fetching aircraft states`);
  return response.json();
}

export async function fetchAircraftTrack(icao24: string, limit: number = 100): Promise<AircraftTrackPoint[]> {
  const response = await fetch(`${apiBase}/aircraft/states/${encodeURIComponent(icao24)}/track?limit=${limit}`);
  if (!response.ok) throw new Error(`API returned ${response.status} fetching aircraft track`);
  return response.json();
}

export async function fetchMaritimeVessels(
  bbox?: BoundingBox,
  limit: number = 200,
  signal?: AbortSignal
): Promise<VesselState[]> {
  if (bbox && bbox.min_lon > bbox.max_lon) {
    const parts = await Promise.all([
      fetchMaritimeVessels({ ...bbox, max_lon: 180 }, limit, signal),
      fetchMaritimeVessels({ ...bbox, min_lon: -180 }, limit, signal),
    ]);
    return [...new Map(parts.flat().map(row => [row.entity_id || row.id, row])).values()];
  }
  const params = new URLSearchParams();
  if (bbox) {
    params.set("min_lon", bbox.min_lon.toFixed(4));
    params.set("min_lat", bbox.min_lat.toFixed(4));
    params.set("max_lon", bbox.max_lon.toFixed(4));
    params.set("max_lat", bbox.max_lat.toFixed(4));
  }
  params.set("limit", String(limit));
  const response = await fetch(`${apiBase}/maritime/vessels?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`API returned ${response.status} fetching maritime vessels`);
  return response.json();
}

export async function fetchSatellites(
  limit: number = 20_000,
  signal?: AbortSignal
): Promise<SatelliteState[]> {
  const response = await fetch(`${apiBase}/space/satellites?limit=${limit}`, { signal });
  if (!response.ok) throw new Error(`API returned ${response.status} fetching satellites`);
  return response.json();
}

export async function fetchSatelliteGroundTrack(noradId: string): Promise<[number, number][]> {
  const response = await fetch(`${apiBase}/space/satellites/${encodeURIComponent(noradId)}/ground-track`);
  if (!response.ok) throw new Error(`API returned ${response.status} fetching satellite ground track`);
  const payload: { points: [number, number][] } = await response.json();
  return payload.points;
}

export type SatelliteSearchResponse = {
  count: number;
  total_catalog: number;
  filters: {
    q?: string | null;
    country?: string | null;
    purpose?: string | null;
    orbit_tier?: string | null;
  };
  satellites: SatelliteState[];
};

export async function fetchSatelliteSearch(params: {
  q?: string;
  country?: string;
  purpose?: string;
  orbit_tier?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<SatelliteSearchResponse> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.country) qs.set('country', params.country);
  if (params.purpose) qs.set('purpose', params.purpose);
  if (params.orbit_tier) qs.set('orbit_tier', params.orbit_tier);
  qs.set('limit', String(params.limit ?? 100));
  const response = await fetch(`${apiBase}/space/satellites/search?${qs.toString()}`, { signal: params.signal });
  if (!response.ok) throw new Error(`API returned ${response.status} searching satellites`);
  return response.json();
}

export function splitTrackAtAntimeridian(track: [number, number][]): [number, number][][] {
  const segments: [number, number][][] = [];
  let segment: [number, number][] = [];
  for (const point of track) {
    if (segment.length && Math.abs(point[0] - segment[segment.length - 1][0]) > 180) {
      if (segment.length > 1) segments.push(segment);
      segment = [];
    }
    segment.push(point);
  }
  if (segment.length > 1) segments.push(segment);
  return segments;
}

export async function fetchCameras(bbox?: BoundingBox, limit: number = 100): Promise<CameraEntity[]> {
  const params = new URLSearchParams();
  if (bbox) {
    params.set("min_lon", bbox.min_lon.toFixed(4));
    params.set("min_lat", bbox.min_lat.toFixed(4));
    params.set("max_lon", bbox.max_lon.toFixed(4));
    params.set("max_lat", bbox.max_lat.toFixed(4));
  }
  params.set("limit", String(limit));
  const response = await fetch(`${apiBase}/cameras?${params.toString()}`);
  if (!response.ok) throw new Error(`API returned ${response.status} fetching cameras`);
  return response.json();
}

export interface CameraLiveStreamResponse {
  video_id: string;
  title: string;
  channel_title: string;
  video_url: string;
  embed_url: string;
  is_live: boolean;
  source: string;
}

export async function fetchCameraLiveStream(query: string, cameraId: string = ''): Promise<CameraLiveStreamResponse> {
  const params = new URLSearchParams();
  params.set("query", query);
  if (cameraId) params.set("camera_id", cameraId);

  try {
    const response = await fetch(`${apiBase}/cameras/live-stream?${params.toString()}`);
    if (response.ok) {
      return await response.json();
    }
  } catch (err) {
    console.warn("Backend live stream search failed, trying client YouTube API:", err);
  }

  // Fallback to client-side YouTube search if API key is present in client
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY || import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (apiKey) {
    try {
      const q = encodeURIComponent(`${query} live stream cam`);
      const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&eventType=live&type=video&maxResults=2&q=${q}&key=${apiKey}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.items && data.items.length > 0) {
          const item = data.items[0];
          const vid = item.id?.videoId;
          if (vid) {
            return {
              video_id: vid,
              title: item.snippet?.title || `${query} Live Cam`,
              channel_title: item.snippet?.channelTitle || 'YouTube Live',
              video_url: `https://www.youtube.com/watch?v=${vid}`,
              embed_url: `https://www.youtube.com/embed/${vid}?autoplay=1&mute=1&playsinline=1`,
              is_live: true,
              source: 'client_youtube_live_api',
            };
          }
        }
      }
    } catch (e) {
      console.warn("Client-side YouTube live query failed:", e);
    }
  }

  return {
    video_id: "KHy_n-EMWY8",
    title: `${query} Live Optical Feed`,
    channel_title: "Curated Live Network",
    video_url: "https://www.youtube.com/watch?v=KHy_n-EMWY8",
    embed_url: "https://www.youtube.com/embed/KHy_n-EMWY8?autoplay=1&mute=1&playsinline=1",
    is_live: true,
    source: "curated_fallback",
  };
}

export async function fetchThermalEvents(bbox?: BoundingBox, limit: number = 200, signal?: AbortSignal): Promise<ThermalAnomalyEvent[]> {
  const params = new URLSearchParams();
  if (bbox) {
    params.set("min_lon", bbox.min_lon.toFixed(4));
    params.set("min_lat", bbox.min_lat.toFixed(4));
    params.set("max_lon", bbox.max_lon.toFixed(4));
    params.set("max_lat", bbox.max_lat.toFixed(4));
  }
  params.set("limit", String(limit));
  const response = await fetch(`${apiBase}/events/thermal?${params.toString()}`, { signal });
  if (!response.ok) throw new Error(`API returned ${response.status} fetching thermal events`);
  return response.json();
}

export async function fetchInfrastructure(nodeType?: string, limit: number = 100): Promise<InfrastructureNode[]> {
  const params = new URLSearchParams();
  if (nodeType) params.set("node_type", nodeType);
  params.set("limit", String(limit));
  const response = await fetch(`${apiBase}/infrastructure?${params.toString()}`);
  if (!response.ok) throw new Error(`API returned ${response.status} fetching infrastructure`);
  return response.json();
}

export type TransitFeatureCollection = {
  type: 'FeatureCollection';
  features: Array<{ type: 'Feature'; id: string; geometry: GeoJSON.Geometry; properties: Record<string, any> }>;
  source: string;
  source_url: string;
  retrieved_at: string;
  status: 'fresh' | 'partial';
};

export async function fetchTransitInfrastructure(bbox: BoundingBox): Promise<TransitFeatureCollection> {
  const params = new URLSearchParams(Object.entries(bbox).map(([key, value]) => [key, String(value)]));
  const response = await fetch(`${apiBase}/transit/infrastructure?${params}`);
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || `API returned ${response.status} fetching transit infrastructure`);
  return response.json();
}

export type TransitVehicle = {
  id: string; entity_id: string; evidence_id: string; feed_id: string;
  mode: 'train' | 'bus'; canonical_name: string; vehicle_id: string;
  route_id: string | null; trip_id: string | null;
  latitude: number; longitude: number; bearing: number | null; speed_mps: number | null;
  observed_at: string; retrieved_at: string; timestamp_basis: 'vehicle' | 'feed_header';
  source_name: string; evidence_locator: string; evidence_content_hash: string;
  truth_class: 'OBSERVED'; age_seconds: number; freshness: 'fresh' | 'stale' | 'partial';
};

export type TransitFeedHealth = {
  id: string; name: string; mode: 'train' | 'bus'; region: string;
  documentation_url: string; attribution: string; license_url: string; center: [number, number];
  status: 'fresh' | 'stale' | 'partial' | 'unavailable'; count: number; stale_count: number;
  unknown_fix_time_count: number; expired_count: number; rejected_count: number;
  latest_observed_at?: string | null; retrieved_at: string | null; next_attempt_at: string | null; error: string | null;
  limitations?: string;
};

export type TransitResponse = {
  status: 'fresh' | 'partial' | 'unavailable'; feeds: TransitFeedHealth[]; vehicles: TransitVehicle[];
  total_matched: number; truncated: boolean; as_of: string; enabled: boolean;
};

export async function fetchTransitVehicles(signal?: AbortSignal): Promise<TransitResponse> {
  const response = await fetch(`${apiBase}/transit/vehicles`, { signal });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail || 'Transit positions unavailable');
  return response.json();
}

export type JourneyStopStatus = 'completed' | 'upcoming' | 'delayed' | 'cancelled' | 'skipped' | 'unknown';

export type JourneyStop = {
  sequence: number;
  stop_id?: string | null;
  stop_name: string;
  city_or_municipality?: string | null;
  state_or_region?: string | null;
  country?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  scheduled_arrival?: string | null;
  actual_arrival?: string | null;
  estimated_arrival?: string | null;
  scheduled_departure?: string | null;
  actual_departure?: string | null;
  estimated_departure?: string | null;
  status: JourneyStopStatus;
  delay_seconds?: number | null;
  track_or_platform?: string | null;
};

export type TransportJourney = {
  id: string;
  mode: 'train' | 'bus' | 'ship';
  vehicle_id: string;
  operator: string;
  service_number?: string | null;
  route_id?: string | null;
  route_name?: string | null;
  trip_id?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  bearing?: number | null;
  speed_mps?: number | null;
  observed_at?: string | null;
  retrieved_at?: string | null;
  source_name: string;
  freshness: string;
  truth_class: TruthClass;
  origin?: string | null;
  destination?: string | null;
  scheduled_departure?: string | null;
  actual_departure?: string | null;
  estimated_departure?: string | null;
  scheduled_arrival?: string | null;
  actual_arrival?: string | null;
  estimated_arrival?: string | null;
  journey_status: string;
  stops: JourneyStop[];
  observed_track: Array<{ observed_at?: string; latitude: number; longitude: number; sog_knots?: number; cog_degrees?: number }>;
  schedule_source_name?: string | null;
  schedule_source_url?: string | null;
  unknown_fields: string[];
  limitations: string[];
};

export async function fetchTransportJourney(
  mode: 'train' | 'bus' | 'ship',
  id: string,
  signal?: AbortSignal,
): Promise<TransportJourney> {
  const params = new URLSearchParams({ mode, id });
  const response = await fetch(`${apiBase}/transport/journey?${params}`, { signal });
  if (!response.ok) {
    throw new Error((await response.json().catch(() => null))?.detail || `Journey unavailable (${response.status})`);
  }
  return response.json();
}

export type IndiaOperatorStatus = {
  id: string;
  operator: string;
  scope: string;
  mode: 'train' | 'bus';
  access_status: 'configured' | 'authorization_required' | 'credentials_required' | 'agreement_required';
  available: boolean;
  vehicle_count: number;
  position_type: 'gps' | 'station_events' | 'mixed';
  provider_to_contact: string;
  agreement_required: string;
  required_env_vars: string[];
  documentation_url: string;
  limitation_note: string;
};

export type IndiaTransitStatusResponse = {
  country: 'IN';
  as_of: string;
  live_authorized_feeds: number;
  operators: IndiaOperatorStatus[];
};

export async function fetchIndiaTransitStatus(signal?: AbortSignal): Promise<IndiaTransitStatusResponse> {
  const response = await fetch(`${apiBase}/transit/india/status`, { signal });
  if (!response.ok) throw new Error(`India transit status unavailable (${response.status})`);
  return response.json();
}

// -----------------------------------------------------------------------------
// Strategic Multi-Modal Route Planning (Phase 1)
// -----------------------------------------------------------------------------

export interface HubLocation {
  id: string;
  name: string;
  code: string;
  category: 'airport' | 'seaport' | 'intermodal';
  city: string;
  country: string;
  latitude: number;
  longitude: number;
  runway_or_draft_info?: string;
}

export interface ConflictZone {
  id: string;
  name: string;
  category: string;
  threat_level: 'LOW' | 'ELEVATED' | 'HIGH' | 'CRITICAL';
  description: string;
  active: boolean;
  polygon: [number, number][];
}

export interface RoutePoint {
  lat: number;
  lon: number;
  altitude_m: number;
  distance_km: number;
  distance_nm: number;
  segment_note?: string;
}

export interface RoutePlanRequest {
  origin_id: string;
  destination_id: string;
  mode: 'air' | 'sea' | 'multimodal';
  avoid_conflict_zones?: boolean;
  cruise_speed_kts?: number;
}

export interface RoutePlanResponse {
  route_id: string;
  mode: 'air' | 'sea' | 'multimodal';
  origin: HubLocation;
  destination: HubLocation;
  total_distance_km: number;
  total_distance_nm: number;
  estimated_duration_hours: number;
  estimated_duration_formatted: string;
  fuel_estimate_tons: number;
  co2_estimate_tons: number;
  threat_level: 'LOW' | 'ELEVATED' | 'HIGH' | 'CRITICAL';
  conflict_zones_avoided: string[];
  waypoints: RoutePoint[];
  altitude_profile: { dist_km: number; alt_m: number; lat: number; lon: number }[];
  geojson: any;
  summary: string;
}

export async function fetchRoutingHubs(): Promise<{ airports: HubLocation[]; seaports: HubLocation[] }> {
  const response = await fetch(`${apiBase}/routing/hubs`);
  if (!response.ok) throw new Error(`API returned ${response.status} fetching routing hubs`);
  return response.json();
}

export async function fetchConflictZones(): Promise<ConflictZone[]> {
  const response = await fetch(`${apiBase}/routing/conflict-zones`);
  if (!response.ok) throw new Error(`API returned ${response.status} fetching conflict zones`);
  return response.json();
}

export async function planStrategicRoute(req: RoutePlanRequest): Promise<RoutePlanResponse> {
  const response = await fetch(`${apiBase}/routing/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({ detail: 'Failed to plan route' }));
    throw new Error(err.detail || `Route planning error (${response.status})`);
  }
  return response.json();
}

export async function fetchDiscoveredPlaces(params: {
  latitude: number;
  longitude: number;
  category?: PlaceCategory;
  query?: string;
  radius_meters?: number;
  limit?: number;
}): Promise<PlaceItem[]> {
  const query = new URLSearchParams();
  query.set('latitude', params.latitude.toString());
  query.set('longitude', params.longitude.toString());
  if (params.category) query.set('category', params.category);
  if (params.query) query.set('query', params.query);
  if (params.radius_meters) query.set('radius_meters', params.radius_meters.toString());
  if (params.limit) query.set('limit', params.limit.toString());

  // Tier 1: Try backend /places/discover
  try {
    const response = await fetch(`${apiBase}/places/discover?${query.toString()}`);
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data.places) && data.places.length > 0) {
        return data.places;
      }
    }
  } catch (err) {
    console.warn('Backend /places/discover unavailable; falling back to direct Places API query:', err);
  }

  // Tier 2: Direct browser client call using Google Places API (New)
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (apiKey) {
    try {
      const nearbyTypes: Record<string, string[]> = {
        stays: ['hotel', 'resort_hotel', 'lodging', 'bed_and_breakfast', 'inn', 'motel'],
        food: ['restaurant', 'cafe', 'fine_dining_restaurant', 'bar', 'bakery'],
        scenery: ['tourist_attraction', 'historical_landmark', 'museum', 'park', 'art_gallery'],
        nightlife: ['bar', 'night_club', 'cocktail_bar', 'lounge_bar', 'pub'],
      };

      const rad = params.radius_meters || 25000;
      let url = 'https://places.googleapis.com/v1/places:searchNearby';
      let payload: Record<string, any>;

      if (params.query) {
        url = 'https://places.googleapis.com/v1/places:searchText';
        const dLat = rad / 111320;
        const dLon = rad / Math.max(0.001, 111320 * Math.cos((params.latitude * Math.PI) / 180));
        payload = {
          textQuery: params.query,
          maxResultCount: Math.min(params.limit || 10, 20),
          locationRestriction: {
            rectangle: {
              low: { latitude: Math.max(-90, params.latitude - dLat), longitude: Math.max(-180, params.longitude - dLon) },
              high: { latitude: Math.min(90, params.latitude + dLat), longitude: Math.min(180, params.longitude + dLon) },
            },
          },
        };
      } else {
        payload = {
          includedTypes: nearbyTypes[params.category || 'stays'] || ['hotel', 'lodging'],
          maxResultCount: Math.min(params.limit || 10, 20),
          locationRestriction: {
            circle: {
              center: { latitude: params.latitude, longitude: params.longitude },
              radius: rad,
            },
          },
        };
      }

      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': (
            'places.id,places.displayName,places.formattedAddress,places.location,' +
            'places.rating,places.userRatingCount,places.priceLevel,places.editorialSummary,' +
            'places.googleMapsUri,places.websiteUri,places.photos'
          ),
        },
        body: JSON.stringify(payload),
      });

      if (resp.ok) {
        const data = await resp.json();
        const rawPlaces = data.places || [];
        return rawPlaces.map((p: any, idx: number) => {
          const loc = p.location || {};
          const photosList = (p.photos || []).slice(0, 4).map((ph: any) =>
            `https://places.googleapis.com/v1/${ph.name}/media?maxHeightPx=600&maxWidthPx=900&key=${apiKey}`
          );
          return {
            id: p.id || `place_${idx}`,
            name: p.displayName?.text || 'Featured Destination',
            category: params.category || 'stays',
            latitude: loc.latitude ?? params.latitude,
            longitude: loc.longitude ?? params.longitude,
            rating: typeof p.rating === 'number' ? p.rating : null,
            user_rating_count: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
            price_level: p.priceLevel === 'PRICE_LEVEL_VERY_EXPENSIVE' ? '$$$$' : p.priceLevel === 'PRICE_LEVEL_EXPENSIVE' ? '$$$' : p.priceLevel === 'PRICE_LEVEL_MODERATE' ? '$$' : p.priceLevel === 'PRICE_LEVEL_INEXPENSIVE' ? '$' : null,
            price_display: p.priceLevel ? String(p.priceLevel).replace('PRICE_LEVEL_', '').toLowerCase() : null,
            formatted_address: p.formattedAddress || 'Metropolitan District',
            summary: p.editorialSummary?.text || 'Prime architectural destination renowned for celebrated hospitality and skyline views.',
            photos: photosList.length > 0 ? photosList : ['https://images.unsplash.com/photo-1566073771259-6a8506099945?w=600'],
            google_maps_url: p.googleMapsUri || null,
            website_url: p.websiteUri || null,
            aerial_view_url: null,
            verified: true,
          };
        });
      }
    } catch (clientErr) {
      console.warn('Client-side Google Places API query failed:', clientErr);
    }
  }

  return [];
}

export async function fetchPlaceYouTubeTours(placeName: string, cityName = '', limit = 4): Promise<YouTubeTour[]> {
  const query = new URLSearchParams({ place_name: placeName, city_name: cityName, limit: limit.toString() });

  // Tier 1: Try backend
  try {
    const response = await fetch(`${apiBase}/places/youtube-tours?${query.toString()}`);
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data.tours) && data.tours.length > 0) {
        return data.tours;
      }
    }
  } catch (err) {
    console.warn('Backend YouTube search unavailable; using direct client search:', err);
  }

  // Tier 2: Direct browser client call using YouTube Data API v3
  const apiKey = import.meta.env.VITE_YOUTUBE_API_KEY || import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (apiKey) {
    try {
      const q = encodeURIComponent(`${placeName} ${cityName} hotel room tour vlog walking tour`.trim());
      const resp = await fetch(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=${Math.min(limit, 6)}&q=${q}&type=video&key=${apiKey}`
      );
      if (resp.ok) {
        const data = await resp.json();
        return (data.items || []).map((it: any) => {
          const id = it.id?.videoId || '';
          const snip = it.snippet || {};
          return {
            video_id: id,
            title: snip.title || placeName,
            channel_title: snip.channelTitle || 'Travel Guide',
            thumbnail_url: snip.thumbnails?.high?.url || snip.thumbnails?.medium?.url || '',
            video_url: `https://www.youtube.com/watch?v=${id}`,
            published_at: snip.publishedAt || '',
          };
        });
      }
    } catch (clientErr) {
      console.warn('Client-side YouTube API query failed:', clientErr);
    }
  }

  return [];
}

export async function fetchPlaceAerialView(address: string, lat = 0, lon = 0): Promise<AerialViewVideo | null> {
  const query = new URLSearchParams({ address, latitude: lat.toString(), longitude: lon.toString() });
  try {
    const response = await fetch(`${apiBase}/places/aerial-view?${query.toString()}`);
    if (response.ok) {
      const data = await response.json();
      return data.video ?? null;
    }
  } catch (err) {
    console.warn('Backend Aerial View unavailable:', err);
  }
  return null;
}

export interface LiveRainfallData {
  latitude: number;
  longitude: number;
  location_name?: string;
  precipitation_mm_h: number;
  precipitation_probability: number;
  weather_code: number;
  condition: string;
  danger_level: 'NONE' | 'LOW' | 'MODERATE' | 'DANGER';
  danger_label: string;
  danger_color: string;
}

export async function fetchLiveRainfall(lat: number, lon: number): Promise<LiveRainfallData> {
  const query = new URLSearchParams({ lat: lat.toFixed(4), lon: lon.toFixed(4) });
  try {
    const response = await fetch(`${apiBase}/weather/live?${query.toString()}`);
    if (response.ok) {
      return await response.json();
    }
  } catch (err) {
    console.warn('Backend live rainfall API error, falling back to Open-Meteo direct:', err);
  }

  // Resilient direct fallback to Open-Meteo public forecast endpoint
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=precipitation,rain,showers,weather_code&hourly=precipitation_probability&forecast_hours=1`
    );
    if (res.ok) {
      const data = await res.json();
      const current = data.current || {};
      const prec = Number(current.precipitation ?? current.rain ?? 0);
      const prob = Number(data.hourly?.precipitation_probability?.[0] ?? (prec > 0 ? 85 : 10));
      const code = Number(current.weather_code ?? 0);

      let dangerLevel: 'NONE' | 'LOW' | 'MODERATE' | 'DANGER' = 'NONE';
      let dangerLabel = 'CLEAR / NO RAINFALL';
      let dangerColor = '#94a3b8';
      let condition = 'Dry / Clear';

      if (prec >= 8.0) {
        dangerLevel = 'DANGER';
        dangerLabel = 'DANGER: HEAVY RAINFALL / FLASH FLOOD';
        dangerColor = '#ef4444';
        condition = 'Heavy Torrential Rain';
      } else if (prec >= 2.5) {
        dangerLevel = 'MODERATE';
        dangerLabel = 'MODERATE RAINFALL WATCH';
        dangerColor = '#f59e0b';
        condition = 'Moderate Steady Rain';
      } else if (prec > 0) {
        dangerLevel = 'LOW';
        dangerLabel = 'LIGHT PRECIPITATION';
        dangerColor = '#38bdf8';
        condition = 'Light Showers / Drizzle';
      }

      return {
        latitude: lat,
        longitude: lon,
        precipitation_mm_h: prec,
        precipitation_probability: prob,
        weather_code: code,
        condition,
        danger_level: dangerLevel,
        danger_label: dangerLabel,
        danger_color: dangerColor,
      };
    }
  } catch (directErr) {
    console.warn('Direct Open-Meteo fallback error:', directErr);
  }

  return {
    latitude: lat,
    longitude: lon,
    precipitation_mm_h: 0,
    precipitation_probability: 0,
    weather_code: 0,
    condition: 'Sensor Offline',
    danger_level: 'NONE',
    danger_label: 'NO RADAR ECHO',
    danger_color: '#64748b',
  };
}





