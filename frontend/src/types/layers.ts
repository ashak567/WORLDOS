import { TruthClass } from '../api';

export type LayerId =
  | 'country-boundaries'
  | 'population-observations'
  | 'aircraft-states'
  | 'maritime-vessels'
  | 'space-satellites'
  | 'railway-infrastructure'
  | 'bus-stops'
  | 'live-trains'
  | 'live-buses'
  | 'surveillance-cameras'
  | 'earthquake-events'
  | 'natural-hazards'
  | 'thermal-fires'
  | 'weather-radar'
  | 'wind-streamlines'
  | 'live-clouds'
  | 'density-heatmap';

export type LayerCategory =
  | 'geography'
  | 'aviation'
  | 'maritime'
  | 'space'
  | 'transit'
  | 'surveillance'
  | 'disasters'
  | 'weather';

export type BasemapMode = 'dark-tactical' | 'satellite-hybrid' | 'streets' | 'oceanic' | 'google-3d';

export interface SelectedItemPayload {
  type:
    | 'geometry'
    | 'event'
    | 'observation'
    | 'alert'
    | 'aircraft'
    | 'vessel'
    | 'satellite'
    | 'camera'
    | 'fire'
    | 'infrastructure'
    | 'transit'
    | 'place';
  data: any;
}

export interface LayerDefinition {
  id: LayerId;
  name: string;
  category: LayerCategory;
  description: string;
  source: string;
  color: string;
  enabled: boolean;
  count: number;
  lastUpdated?: string;
  truthClass: TruthClass;
  loading: boolean;
  error?: string;
  feedStatus?: 'fresh' | 'stale' | 'partial' | 'unavailable';
}

export const INITIAL_LAYERS: LayerDefinition[] = [
  {
    id: 'live-trains', name: 'Live Train Positions', category: 'transit',
    description: 'Operator-reported positions from Finland and KTMB Malaysia. Coverage and GPS timestamp quality vary by feed.',
    source: 'Fintraffic · KTMB / data.gov.my · CC BY 4.0', color: '#fbbf24', enabled: true, count: 0,
    truthClass: 'OBSERVED', loading: true,
  },
  {
    id: 'live-buses', name: 'Live Bus Positions', category: 'transit',
    description: 'Rapid KL and Rapid Penang operator-reported bus positions. Old reports expire after 15 minutes.',
    source: 'Prasarana / data.gov.my · CC BY 4.0', color: '#a78bfa', enabled: true, count: 0,
    truthClass: 'OBSERVED', loading: true,
  },
  {
    id: 'railway-infrastructure', name: 'Railways & Stations', category: 'transit',
    description: 'OpenStreetMap railway tracks and stations for the current view; zoom in for coverage.',
    source: 'OpenStreetMap · viewport query', color: '#fbbf24', enabled: false, count: 0,
    truthClass: 'OBSERVED', loading: false,
  },
  {
    id: 'bus-stops', name: 'Bus Stops', category: 'transit',
    description: 'OpenStreetMap bus stops and stations for the current view; this is infrastructure, not live buses.',
    source: 'OpenStreetMap · viewport query', color: '#a78bfa', enabled: false, count: 0,
    truthClass: 'OBSERVED', loading: false,
  },
  {
    id: 'country-boundaries',
    name: 'Sovereign Boundaries',
    category: 'geography',
    description: 'PostGIS global sovereign state and territorial boundaries.',
    source: 'Natural Earth v5.1.2 / PostGIS',
    color: '#3d8bff', // Blue
    enabled: true,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'population-observations',
    name: 'Demographic Densities',
    category: 'geography',
    description: 'Sovereign and regional population metrics and historical census series.',
    source: 'World Bank Open Data (SP.POP.TOTL)',
    color: '#2bf0c8', // Cyan green
    enabled: false,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'aircraft-states',
    name: 'Aircraft (ADS-B)',
    category: 'aviation',
    description: 'Stored OpenSky state-vector snapshots; age is shown and old coordinates are not extrapolated.',
    source: 'OpenSky Network · authenticated ingestion snapshots',
    color: '#38bdf8', // Sky blue
    enabled: true,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'maritime-vessels',
    name: 'Maritime Vessels (AIS)',
    category: 'maritime',
    description: 'Stored AIS positions; demo records are excluded. A free AISStream key is required for live vessel updates.',
    source: 'AISStream · live key required',
    color: '#06b6d4', // Cyan
    enabled: true,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'space-satellites',
    name: 'Satellites & Orbit Tracks',
    category: 'space',
    description: 'Active CelesTrak catalog positions propagated from current orbital elements; selected satellite ground track is computed on demand.',
    source: 'CelesTrak Active GP Elements · SGP4',
    color: '#00e5ff', // Electric Cyan Solar Array
    enabled: true,
    count: 0,
    truthClass: 'DERIVED',
    loading: false,
  },
  {
    id: 'surveillance-cameras',
    name: 'Street & Traffic Cameras',
    category: 'surveillance',
    description: 'Real-time global street & traffic camera network with 24/7 YouTube live streams and municipal feeds.',
    source: 'Global Street & Traffic Cameras · YouTube 24/7 Live',
    color: '#10b981', // Emerald green
    enabled: true,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'earthquake-events',
    name: 'Seismic Events (USGS)',
    category: 'disasters',
    description: 'USGS magnitude 2.5+ earthquake events from the past 24 hours, including the publisher tsunami flag where present.',
    source: 'USGS Real-Time GeoJSON Feed',
    color: '#f97316', // Orange
    enabled: false,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'natural-hazards',
    name: 'Global Hazards & Alerts',
    category: 'disasters',
    description: 'NASA EONET point events and track endpoints plus GDACS alerts, including cyclones, tsunami alerts, volcanoes, floods, and wildfires.',
    source: 'NASA EONET · GDACS',
    color: '#fb7185',
    enabled: false,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'thermal-fires',
    name: 'Active Fires (NASA FIRMS)',
    category: 'disasters',
    description: 'NASA FIRMS satellite thermal anomalies with Fire Radiative Power and brightness; requires a free FIRMS map key. Keyless wildfire events are in Global Hazards & Alerts.',
    source: 'NASA FIRMS (VIIRS / MODIS) · key required',
    color: '#ef4444', // Red
    enabled: false,
    count: 0,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'weather-radar',
    name: 'Live Doppler Radar (RainViewer)',
    category: 'weather',
    description: 'Real-time global weather radar composite showing live precipitation, storm cells, rain, and snow coverage.',
    source: 'RainViewer Live Radar API (No key required)',
    color: '#38bdf8', // Sky blue
    enabled: true,
    count: 1,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'wind-streamlines',
    name: 'Prevailing Wind Model (Illustrative)',
    category: 'weather',
    description: 'Illustrative atmospheric circulation model showing prevailing trade winds, mid-latitude westerlies, and polar easterlies (not live meteorological measurements).',
    source: 'Illustrative Prevailing Wind Circulation Model',
    color: '#a78bfa', // Purple / Violet
    enabled: true,
    count: 1,
    truthClass: 'SIMULATED',
    loading: false,
  },
  {
    id: 'live-clouds',
    name: 'Satellite Infrared Clouds (EUMETSAT)',
    category: 'weather',
    description: '3-hourly global infrared satellite cloud mosaic from EUMETSAT Multimission (mumi:worldcloudmap_ir108) with 3-frame playback. Cockpit 3D cloud shapes are brightness-based estimates.',
    source: 'EUMETSAT · Multimission Infrared (IR 10.8 μm)',
    color: '#e2e8f0', // Crisp Cloud White
    enabled: true,
    count: 1,
    truthClass: 'OBSERVED',
    loading: false,
  },
  {
    id: 'density-heatmap',
    name: 'Global Activity Density Heatmap',
    category: 'geography',
    description: 'Deterministic 2° binned spatial density visualization aggregated from currently tracked flights, ships, transit vehicles, wildfires, and seismic events.',
    source: 'WORLDOS Aggregated Observations (2° Grid)',
    color: '#fbbf24', // Amber Density
    enabled: false,
    count: 0,
    truthClass: 'DERIVED',
    loading: false,
  },
];
