import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BoundingBox,
  GeometryFeature,
  Event,
  LiveEventsResponse,
  LiveContextResponse,
  Observation,
  Alert,
  AircraftState,
  VesselState,
  SatelliteState,
  SatelliteFilterSpec,
  CameraEntity,
  ThermalAnomalyEvent,
  InfrastructureNode,
  TransitFeatureCollection,
  fetchTransitInfrastructure,
  TransitResponse,
  fetchTransitVehicles,
  AircraftTrackPoint,
  RoutePlanResponse,
  fetchWorldContext,
  fetchAlerts,
  fetchEvents,
  fetchLiveEvents,
  fetchLiveContext,
  fetchAircraftStates,
  fetchAircraftTrack,
  fetchMaritimeVessels,
  fetchSatellites,
  fetchSatelliteSearch,
  fetchSatelliteGroundTrack,
  fetchCameras,
  fetchThermalEvents,
  fetchInfrastructure,
  geometryFeatures,
  populationObservations,
  AssistantAction,
  PlaceItem,
  RoadRouteResponse,
  InboundFlightPlan,
  LiveRainfallData,
  TruthClass,
} from './api';
import { BasemapMode, INITIAL_LAYERS, LayerDefinition, LayerId } from './types/layers';
import { SelectedItemPayload } from './types/layers';
import {
  AtmosphereTelemetry,
  GraphicsQualityProfile,
  SunTimeOfDayMode,
} from './cesium/atmosphereEngine';
import { GlobeEngine3D } from './components/GlobeEngine3D';
import { useAdaptivePolling, mergeSnapshots } from './useAdaptivePolling';
import { readQualityPreference } from './cesium/performanceQuality';
import { HudBar } from './components/HudBar';
import { fetchFlightRoute, type FlightRoute } from './aircraftRoute';
import { LayerDock } from './components/LayerDock';
import { CommandPalette } from './components/CommandPalette';
import { EntityDetailsPanel } from './components/EntityDetailsPanel';
import { SourceHealthModal } from './components/SourceHealthModal';
import { RoutePlannerModal } from './components/RoutePlannerModal';
import { AssistantPanel } from './components/AssistantPanel';
import { PlaceDiscoveryDeck } from './components/PlaceDiscoveryDeck';
import { NavigationDeck } from './components/NavigationDeck';
import { LiveNavigationHUD } from './components/LiveNavigationHUD';
import { SearchHUD } from './components/SearchHUD';
import { RainfallHUD } from './components/RainfallHUD';
import { CockpitHUD } from './components/CockpitHUD';
import { SatelliteClouds, CloudBrightnessEstimate, CloudFrameInfo } from './components/SatelliteClouds';
import { useNavigationTracking } from './useNavigationTracking';
import './styles.css';

function withLiveFeedHealth(layers: LayerDefinition[], sources: LiveEventsResponse['sources']): LayerDefinition[] {
  const naturalFeeds = [sources.nasa_eonet, sources.gdacs];
  const unavailable = naturalFeeds.filter((source) => source.status === 'unavailable').length;
  const status = unavailable === naturalFeeds.length ? 'unavailable'
    : unavailable ? 'partial'
      : naturalFeeds.some((source) => source.status === 'stale') ? 'stale' : 'fresh';
  const timestamps = naturalFeeds.flatMap((source) => source.retrieved_at ? [source.retrieved_at] : []).sort().reverse();
  return layers.map((layer) => {
    if (layer.id === 'earthquake-events') {
      const source = sources.usgs;
      return { ...layer, error: source.status === 'unavailable' ? 'Feed unavailable' : undefined, feedStatus: source.status, lastUpdated: source.retrieved_at };
    }
    if (layer.id === 'natural-hazards') {
      return {
        ...layer,
        error: unavailable ? 'One or more hazard feeds unavailable' : undefined,
        feedStatus: status,
        lastUpdated: timestamps[0],
      };
    }
    return layer;
  });
}

function withSatelliteFeedHealth(layers: LayerDefinition[], states: SatelliteState[] | null, error?: string): LayerDefinition[] {
  const first = states?.[0];
  const status = first?.attributes?.element_set_status;
  return layers.map((layer) => layer.id === 'space-satellites'
    ? {
        ...layer,
        error,
        feedStatus: error ? 'unavailable' : status === 'stale' ? 'stale' : states?.length ? 'fresh' : undefined,
        lastUpdated: first?.attributes?.elements_retrieved_at,
      }
    : layer);
}

function withSnapshotFeedHealth(
  layers: LayerDefinition[],
  layerId: 'aircraft-states' | 'maritime-vessels',
  observedAt: string[],
  staleAfterMs: number,
  unavailableMessage: string,
  truthClasses?: Array<string | undefined>,
  sourceNames?: Array<string | undefined>,
): LayerDefinition[] {
  const timestamps = observedAt.map(Date.parse).filter(Number.isFinite);
  const newest = timestamps.length ? Math.max(...timestamps) : undefined;
  const freshCount = timestamps.filter((timestamp) => Date.now() - timestamp <= staleAfterMs).length;
  const hasRecords = Boolean(truthClasses && truthClasses.length > 0);
  const allSimulated =
    hasRecords && truthClasses!.every((tc) => String(tc || '').toUpperCase() === 'SIMULATED');
  const resolvedTruth: TruthClass | undefined = hasRecords
    ? allSimulated
      ? 'SIMULATED'
      : 'OBSERVED'
    : undefined;
  const activeSource = sourceNames?.find((name) => Boolean(name && name.trim()))?.trim();
  const status = allSimulated ? 'partial' : !timestamps.length ? 'unavailable' : freshCount === timestamps.length ? 'fresh' : freshCount ? 'partial' : 'stale';
  return layers.map((layer) => layer.id === layerId
    ? {
        ...layer,
        source: activeSource ? activeSource : layer.source,
        truthClass: resolvedTruth ?? layer.truthClass,
        feedStatus: status,
        lastUpdated: newest === undefined ? undefined : new Date(newest).toISOString(),
        error:
          status === 'unavailable'
            ? unavailableMessage
            : allSimulated
            ? 'Live feed unavailable · displaying simulated corridor demo (not live positions)'
            : undefined,
      }
    : layer);
}

// Sample corridors are only visible when explicitly requested for demonstrations.
const showAircraftDemo = new URLSearchParams(window.location.search).get('aircraftDemo') === '1';

const EMPTY_TRANSIT_VEHICLES: TransitResponse['vehicles'] = [];

export default function App() {
  const [basemapMode, setBasemapMode] = useState<BasemapMode>('satellite-hybrid');
  const [layers, setLayers] = useState<LayerDefinition[]>(INITIAL_LAYERS);
  const [viewportBbox, setViewportBbox] = useState<BoundingBox | null>(null);
  const [viewportZoom, setViewportZoom] = useState(0);

  // Multi-domain intelligence collections
  const [geometries, setGeometries] = useState<GeometryFeature[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [naturalEvents, setNaturalEvents] = useState<Event[]>([]);
  const [liveContext, setLiveContext] = useState<LiveContextResponse | null>(null);
  const [liveContextError, setLiveContextError] = useState(false);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [aircraft, setAircraft] = useState<AircraftState[]>([]);
  const [vessels, setVessels] = useState<VesselState[]>([]);
  const [satellites, setSatellites] = useState<SatelliteState[]>([]);
  const [cameras, setCameras] = useState<CameraEntity[]>([]);
  const [thermalEvents, setThermalEvents] = useState<ThermalAnomalyEvent[]>([]);
  const [infrastructure, setInfrastructure] = useState<InfrastructureNode[]>([]);
  const [transitFeatures, setTransitFeatures] = useState<TransitFeatureCollection | null>(null);
  const [liveTransit, setLiveTransit] = useState<TransitResponse | null>(null);
  const [transitError, setTransitError] = useState<string | null>(null);
  const transitLiveOn = layers.some((layer) => (layer.id === 'live-trains' || layer.id === 'live-buses') && layer.enabled);
  const transitInfrastructureOn = layers.some((layer) => (layer.id === 'railway-infrastructure' || layer.id === 'bus-stops') && layer.enabled);
  const [selectedTrack, setSelectedTrack] = useState<AircraftTrackPoint[] | null>(null);
  const [qualityProfile, setQualityProfile] = useState<GraphicsQualityProfile>(readQualityPreference);
  useEffect(() => { try { localStorage.setItem('worldos.graphicsQuality', qualityProfile); } catch {} }, [qualityProfile]);
  const [sunTimeMode, setSunTimeMode] = useState<SunTimeOfDayMode>('live');
  const [osmBuildingsEnabled, setOsmBuildingsEnabled] = useState<boolean>(true);
  const [bathymetryEnabled, setBathymetryEnabled] = useState<boolean>(false);
  const [contoursEnabled, setContoursEnabled] = useState<boolean>(false);
  const [atmosphereTelemetry, setAtmosphereTelemetry] = useState<AtmosphereTelemetry | null>(null);
  const [replayPoint, setReplayPoint] = useState<{ latitude: number; longitude: number; altitudeMeters?: number; label?: string } | null>(null);

  // UI state
  const [selectedItem, setSelectedItem] = useState<SelectedItemPayload | null>(null);
  const [targetLocation, setTargetLocation] = useState<{ center: [number, number]; zoom?: number } | null>(null);
  const [isCommandOpen, setIsCommandOpen] = useState(false);
  const [isSourceHealthOpen, setIsSourceHealthOpen] = useState(false);
  const [isRoutePlannerOpen, setIsRoutePlannerOpen] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [activeRoute, setActiveRoute] = useState<RoutePlanResponse | null>(null);
  const [isDockCollapsed, setIsDockCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return /Android/i.test(navigator.userAgent) || window.innerWidth <= 768;
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isPlacesDeckOpen, setIsPlacesDeckOpen] = useState(false);
  const [isNavigationOpen, setIsNavigationOpen] = useState(false);
  const [activeRoadRoute, setActiveRoadRoute] = useState<RoadRouteResponse | null>(null);
  const [activeFlightPlan, setActiveFlightPlan] = useState<InboundFlightPlan | null>(null);
  const [navigationDestination, setNavigationDestination] = useState<string>('Tokyo');
  const [selectedPlace, setSelectedPlace] = useState<PlaceItem | null>(null);
  const [discoveredPlaces, setDiscoveredPlaces] = useState<PlaceItem[]>([]);
  const [satelliteFilter, setSatelliteFilter] = useState<SatelliteFilterSpec | null>(null);
  const [searchHUD, setSearchHUD] = useState<{ active: boolean; platform: string; query: string }>({
    active: false,
    platform: 'reddit',
    query: '',
  });

  // Live Rainfall Detection & Tactical 3D Weather FX
  const [rainfallData, setRainfallData] = useState<LiveRainfallData | null>(null);
  const [isRainZoomedIn, setIsRainZoomedIn] = useState<boolean>(false);
  const [rainFxEnabled, setRainFxEnabled] = useState<boolean>(false);
  const [isRainHudDismissed, setIsRainHudDismissed] = useState<boolean>(false);
  const [activeCloudFrame, setActiveCloudFrame] = useState<CloudFrameInfo | null>(null);
  const [cloudTileErrorCount, setCloudTileErrorCount] = useState<number>(0);
  const [cockpitCloudEstimate, setCockpitCloudEstimate] = useState<CloudBrightnessEstimate | null>(null);
  const handleRainfallUpdate = useCallback((data: LiveRainfallData, isZoomed: boolean) => {
    setRainfallData(data);
    setIsRainZoomedIn(isZoomed);
  }, []);

  // First-Person Live Aircraft Cockpit Mode
  const [cockpitAircraft, setCockpitAircraft] = useState<AircraftState | null>(null);
  const focusedPlane: AircraftState | null = cockpitAircraft ?? (selectedItem?.type === 'aircraft' ? selectedItem.data : null);
  const flightHex = focusedPlane?.source_slug === 'planedata' && focusedPlane.truth_class === 'OBSERVED'
    ? focusedPlane.attributes.icao24 : undefined;
  const flightCall = focusedPlane?.attributes.callsign?.trim() || '';
  const flightKey = flightHex ? flightHex + '/' + flightCall : '';
  const [routeResult, setRouteResult] = useState<{ key: string; route: FlightRoute } | null>(null);
  useEffect(() => {
    setRouteResult(null);
    if (!flightHex) return;
    let closed = false;
    let timer: number;
    let controller: AbortController;
    const refresh = async () => {
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      const route = await fetchFlightRoute(flightHex, flightCall, controller.signal)
        .catch(() => ({ route_status: 'unavailable' } as const));
      window.clearTimeout(timeout);
      if (closed) return;
      setRouteResult({ key: flightKey, route });
      timer = window.setTimeout(refresh, 60000);
    };
    void refresh();
    return () => { closed = true; controller.abort(); window.clearTimeout(timer); };
  }, [flightHex, flightCall, flightKey]);
  const routedPlane = useMemo(() => {
    if (!focusedPlane || !flightKey) return focusedPlane;
    const route = routeResult?.key === flightKey ? routeResult.route : { route_status: 'loading' };
    return { ...focusedPlane, attributes: { ...focusedPlane.attributes, is_international: undefined, ...route } };
  }, [focusedPlane, flightKey, routeResult]);
  const routedItem = useMemo(() => selectedItem?.type === 'aircraft' && routedPlane
    ? { ...selectedItem, data: routedPlane } : selectedItem, [selectedItem, routedPlane]);
  const handleExitCockpit = useCallback(() => {
    if (cockpitAircraft) {
      const lon = cockpitAircraft.longitude;
      const lat = cockpitAircraft.latitude;
      if (typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon) && Number.isFinite(lat)) {
        setTargetLocation({ center: [lon, lat], zoom: 7 });
      }
    }
    setCockpitAircraft(null);
    setSelectedItem(null);
    setSelectedTrack(null);
  }, [cockpitAircraft]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cockpitAircraft) {
        handleExitCockpit();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cockpitAircraft, handleExitCockpit]);

  // Live Google Maps-Style Navigation Tracking Engine
  const {
    navState,
    startNavigation,
    stopNavigation,
    setSimSpeed,
    toggleCameraFollow,
    recenterCamera,
    toggleSimulate,
    onUserPannedCamera,
  } = useNavigationTracking(activeRoadRoute);

  // Mutually exclusive right-dock drawers (Assistant, Stays/Places, Navigation, Details)
  const handleToggleAssistant = useCallback(() => {
    setIsAssistantOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsPlacesDeckOpen(false);
        setIsNavigationOpen(false);
        setSelectedItem(null);
      }
      return next;
    });
  }, []);

  const handleTogglePlacesDeck = useCallback(() => {
    setIsPlacesDeckOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsAssistantOpen(false);
        setIsNavigationOpen(false);
        setSelectedItem(null);
      }
      return next;
    });
  }, []);

  const handleToggleNavigation = useCallback(() => {
    setIsNavigationOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsAssistantOpen(false);
        setIsPlacesDeckOpen(false);
        setSelectedItem(null);
      }
      return next;
    });
  }, []);

  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Toggle layer visibility
  const handleToggleLayer = useCallback((id: LayerId) => {
    setLayers((prev) =>
      prev.map((layer) => {
        if (layer.id === id) {
          const next = !layer.enabled;
          if (id === 'weather-radar' && next) {
            setIsRainHudDismissed(false);
          }
          return { ...layer, enabled: next };
        }
        return layer;
      })
    );
  }, []);


  useEffect(() => {
    const refreshSnapshotHealth = () => {
      setLayers((prev) => withSnapshotFeedHealth(prev, 'aircraft-states', aircraft.map((a) => a.observed_at), 5 * 60_000, 'No current aircraft observations. Retrying the aircraft feeds automatically.', aircraft.map((a) => a.truth_class), aircraft.map((a) => a.source_name)));
      setLayers((prev) => withSnapshotFeedHealth(prev, 'maritime-vessels', vessels.map((v) => v.observed_at), 10 * 60_000, 'No current AIS observations. Retrying automatically.', vessels.map((v) => v.truth_class), vessels.map((v) => v.source_name)));
    };
    const interval = setInterval(refreshSnapshotHealth, 60_000);
    return () => clearInterval(interval);
  }, [aircraft, vessels]);

  const visibleSatellites = useMemo(() => {
    if (!satelliteFilter) return satellites;
    if (satelliteFilter.matchedNoradIds) {
      const idSet = new Set(satelliteFilter.matchedNoradIds.map(String));
      return satellites.filter((s) => idSet.has(String(s.attributes?.norad_id)));
    }
    const cNorm = satelliteFilter.country?.trim().toLowerCase();
    const pNorm = satelliteFilter.purpose?.trim().toLowerCase();
    const qNorm = satelliteFilter.q?.trim().toLowerCase();
    return satellites.filter((s) => {
      const attr = s.attributes;
      if (cNorm) {
        const matchC =
          attr?.country?.toLowerCase().includes(cNorm) ||
          attr?.country_code?.toLowerCase() === cNorm ||
          (cNorm === 'india' && attr?.country_code === 'IND') ||
          attr?.operator?.toLowerCase().includes(cNorm);
        if (!matchC) return false;
      }
      if (pNorm) {
        const hay = `${attr?.category || ''} ${attr?.mission_purpose || ''} ${(attr?.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(pNorm)) return false;
      }
      if (qNorm) {
        const hay = `${s.canonical_name} ${attr?.norad_id || ''} ${attr?.mission_purpose || ''} ${attr?.country || ''}`.toLowerCase();
        if (!hay.includes(qNorm)) return false;
      }
      return true;
    });
  }, [satellites, satelliteFilter]);

  const applySatelliteFilterPreset = useCallback(
    async (preset: { country?: string; purpose?: string; q?: string; orbit_tier?: string; label?: string } | null) => {
      if (!preset) {
        setSatelliteFilter(null);
        return;
      }
      setLayers((prev) => prev.map((l) => (l.id === 'space-satellites' ? { ...l, enabled: true } : l)));
      setSatelliteFilter({ ...preset });
      try {
        const res = await fetchSatelliteSearch({
          country: preset.country,
          purpose: preset.purpose,
          q: preset.q,
          orbit_tier: preset.orbit_tier,
          limit: 200,
        });
        if (res.satellites.length > 0) {
          setSatellites((prev) => {
            const seen = new Set(prev.map((x) => String(x.attributes?.norad_id || x.entity_id)));
            const extras = res.satellites.filter((x) => !seen.has(String(x.attributes?.norad_id || x.entity_id)));
            return extras.length ? [...prev, ...extras] : prev;
          });
        }
        setSatelliteFilter({
          ...preset,
          matchedNoradIds: res.satellites.map((s) => String(s.attributes?.norad_id)),
        });
      } catch {
        // Fallback attribute filter remains active if search endpoint is unreachable
      }
    },
    []
  );

  // Update real-time counts on all layers
  useEffect(() => {
    setLayers((prev) =>
      prev.map((l) => {
        if (l.id === 'country-boundaries') return { ...l, count: geometries.length };
        if (l.id === 'earthquake-events') return { ...l, count: events.filter((event) => event.event_type === 'earthquake' || event.kind === 'earthquake' || event.source_slug === 'usgs-earthquakes').length };
        if (l.id === 'natural-hazards') return { ...l, count: naturalEvents.length };
        if (l.id === 'population-observations') return { ...l, count: observations.length };
        if (l.id === 'aircraft-states') return { ...l, count: aircraft.length };
        if (l.id === 'maritime-vessels') return { ...l, count: vessels.length };
        if (l.id === 'space-satellites') return { ...l, count: visibleSatellites.length };
        if (l.id === 'surveillance-cameras') return { ...l, count: cameras.length };
        if (l.id === 'thermal-fires') return { ...l, count: thermalEvents.length };
        if (l.id === 'density-heatmap') {
          return {
            ...l,
            count:
              aircraft.length +
              vessels.length +
              (liveTransit?.vehicles.length ?? 0) +
              thermalEvents.length +
              naturalEvents.length,
          };
        }
        return l;
      })
    );
  }, [
    geometries,
    events,
    naturalEvents,
    observations,
    alerts,
    aircraft,
    vessels,
    visibleSatellites,
    cameras,
    thermalEvents,
    liveTransit,
  ]);

  // Initial load of global geometries and multi-domain feeds
  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);

    Promise.allSettled([
      geometryFeatures(),
      populationObservations(),
      fetchEvents(100),
      fetchLiveEvents(),
      fetchAlerts(undefined, undefined, 30),
      fetchCameras(undefined, 100),
      fetchInfrastructure(undefined, 100),
    ]).then(
      ([
        geoRes,
        popRes,
        evRes,
        liveRes,
        alRes,
        camRes,
        infRes,
      ]) => {
        if (!isMounted) return;
        if (geoRes.status === 'fulfilled' && geoRes.value) setGeometries(geoRes.value);
        if (popRes.status === 'fulfilled' && popRes.value) setObservations(popRes.value);
        if (evRes.status === 'fulfilled' && evRes.value) setEvents(evRes.value);
        if (liveRes.status === 'fulfilled') {
          setEvents((current) => {
            const stored = evRes.status === 'fulfilled' ? evRes.value : current;
            return [...liveRes.value.earthquakes, ...stored.filter((event) => event.source_slug !== 'usgs-earthquakes')];
          });
          setNaturalEvents(liveRes.value.natural_events);
          setLayers((prev) => withLiveFeedHealth(prev, liveRes.value.sources));
        } else {
          setLayers((prev) => prev.map((layer) =>
            layer.id === 'earthquake-events' || layer.id === 'natural-hazards'
              ? { ...layer, error: 'Live event feeds unavailable', feedStatus: 'unavailable' }
              : layer
          ));
        }
        if (alRes.status === 'fulfilled' && alRes.value) setAlerts(alRes.value);
        if (camRes.status === 'fulfilled' && camRes.value) setCameras(camRes.value);
        if (infRes.status === 'fulfilled' && infRes.value) setInfrastructure(infRes.value);
        setIsLoading(false);
      }
    );

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!viewportBbox || !transitInfrastructureOn) return;
    const width = viewportBbox.max_lon - viewportBbox.min_lon;
    const height = viewportBbox.max_lat - viewportBbox.min_lat;
    if (width > 2 || height > 2) {
      setTransitFeatures(null);
      setLayers((prev) => prev.map((layer) => layer.id === 'railway-infrastructure' || layer.id === 'bus-stops' ? { ...layer, loading: false, feedStatus: 'partial', count: 0, error: 'Zoom in to load transit infrastructure (view must be at most 2° across).' } : layer));
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      setLayers((prev) => prev.map((layer) => layer.id === 'railway-infrastructure' || layer.id === 'bus-stops' ? { ...layer, loading: true, error: undefined } : layer));
      try {
        const data = await fetchTransitInfrastructure(viewportBbox);
        if (!active) return;
        setTransitFeatures(data);
        setLayers((prev) => prev.map((layer) => {
          const kind = layer.id === 'railway-infrastructure' ? ['railway', 'railway_track'] : layer.id === 'bus-stops' ? ['bus_stop'] : null;
          return kind ? { ...layer, loading: false, count: data.features.filter((f) => kind.includes(f.properties.kind)).length, lastUpdated: data.retrieved_at, feedStatus: data.status, error: undefined } : layer;
        }));
      } catch (error) {
        if (!active) return;
        setTransitFeatures(null);
        setLayers((prev) => prev.map((layer) => layer.id === 'railway-infrastructure' || layer.id === 'bus-stops' ? { ...layer, loading: false, feedStatus: 'unavailable', error: error instanceof Error ? error.message : 'Transit data unavailable' } : layer));
      }
    }, 500);
    return () => { active = false; window.clearTimeout(timer); };
  }, [viewportBbox, transitInfrastructureOn]);

  useEffect(() => {
    if (!transitLiveOn) return;
    const controller = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const data = await fetchTransitVehicles(controller.signal);
        if (controller.signal.aborted) return;
        setLiveTransit(data);
        setTransitError(null);
        setLayers((prev) => prev.map((layer) => {
          const mode = layer.id === 'live-trains' ? 'train' : layer.id === 'live-buses' ? 'bus' : null;
          if (!mode) return layer;
          const feeds = data.feeds.filter((f) => f.mode === mode);
          const statuses = feeds.map((f) => f.status);
          const feedStatus = statuses.every((s) => s === 'fresh') ? 'fresh' : statuses.every((s) => s === 'unavailable') ? 'unavailable' : statuses.every((s) => s === 'stale') ? 'stale' : 'partial';
          const retrieved = feeds.map((f) => f.latest_observed_at || f.retrieved_at).filter((value): value is string => Boolean(value)).sort();
          return { ...layer, loading: false, count: data.vehicles.filter((v) => v.mode === mode).length, feedStatus, lastUpdated: retrieved.at(-1), error: feedStatus === 'unavailable' ? 'No current operator positions; see feed coverage.' : undefined };
        }));
        setSelectedItem((selected) => selected?.type === 'transit' ? (() => {
          const updated = data.vehicles.find((v) => v.id === selected.data.id);
          return updated ? { type: 'transit', data: updated } : null;
        })() : selected);
      } catch (error) {
        if (controller.signal.aborted) return;
        setLiveTransit(null);
        setTransitError(error instanceof Error ? error.message : 'Transit unavailable');
        setSelectedItem((selected) => selected?.type === 'transit' ? null : selected);
        setLayers((prev) => prev.map((layer) => layer.id === 'live-trains' || layer.id === 'live-buses' ? { ...layer, loading: false, count: 0, feedStatus: 'unavailable', error: 'Transit positions unavailable' } : layer));
      } finally { busy = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [transitLiveOn]);

  const aircraftOn = layers.some(l => l.id === 'aircraft-states' && l.enabled);
  const vesselsOn = layers.some(l => l.id === 'maritime-vessels' && l.enabled);
  const satellitesOn = layers.some(l => l.id === 'space-satellites' && l.enabled);
  const thermalOn = layers.some(l => l.id === 'thermal-fires' && l.enabled);
  const [feedBbox, setFeedBbox] = useState<BoundingBox | undefined>();
  const [regionalBbox, setRegionalBbox] = useState<BoundingBox | undefined>();
  useEffect(() => {
    const timer = setTimeout(() => {
      if (viewportZoom >= 4 && viewportBbox) {
        setFeedBbox(viewportBbox);
        // Quantize traffic queries into padded 30x30 deg regional tiles so city-level pans never abort aircraft/vessel polls.
        const midLon = (viewportBbox.min_lon + viewportBbox.max_lon) * 0.5;
        const midLat = (viewportBbox.min_lat + viewportBbox.max_lat) * 0.5;
        const cellLon = Math.floor(midLon / 10) * 10;
        const cellLat = Math.floor(midLat / 10) * 10;
        setRegionalBbox({
          min_lon: Math.max(-180, cellLon - 10),
          max_lon: Math.min(180, cellLon + 20),
          min_lat: Math.max(-85, cellLat - 10),
          max_lat: Math.min(85, cellLat + 20),
        });
      } else {
        setFeedBbox(undefined);
        setRegionalBbox(undefined);
      }
    }, 650);
    return () => clearTimeout(timer);
  }, [viewportBbox, viewportZoom]);
  const feedScope = feedBbox ? Object.values(feedBbox).map(v => v.toFixed(2)).join(':') : 'global';
  const regionalScope = regionalBbox ? `${regionalBbox.min_lon}:${regionalBbox.min_lat}` : 'global';

  useAdaptivePolling(aircraftOn, regionalScope, regionalBbox ? 20_000 : 30_000, async signal => {
    const incoming = await fetchAircraftStates(regionalBbox, 5_000, signal);
    const rows = showAircraftDemo ? incoming : incoming.filter(row => row.truth_class === 'OBSERVED');
    if (signal.aborted) return;
    setAircraft(prev => (regionalBbox ? mergeSnapshots(prev, rows) : rows));
    if (rows.length > 0 || !regionalBbox) {
      setLayers(prev => withSnapshotFeedHealth(prev, 'aircraft-states', rows.map(a => a.observed_at), 5 * 60_000, 'No current aircraft observations. Retrying the aircraft feeds automatically.', rows.map(a => a.truth_class), rows.map(a => a.source_name)));
    }
  });
  useAdaptivePolling(vesselsOn, regionalScope, regionalBbox ? 30_000 : 45_000, async signal => {
    const rows = await fetchMaritimeVessels(regionalBbox, 1000, signal);
    if (signal.aborted) return;
    setVessels(prev => (regionalBbox ? mergeSnapshots(prev, rows) : rows));
    if (rows.length > 0 || !regionalBbox) {
      setLayers(prev => withSnapshotFeedHealth(prev, 'maritime-vessels', rows.map(v => v.observed_at), 10 * 60_000, 'No current AIS observations. Retrying automatically.', rows.map(v => v.truth_class), rows.map(v => v.source_name)));
    }
  });
  // The satellite API has no spatial filter. Keep its complete catalogue for orbit/search
  // instead of pretending a surface rectangle covers satellites visible above the horizon.
  useAdaptivePolling(satellitesOn, 'catalogue', selectedItem?.type === 'satellite' || satelliteFilter ? 15_000 : 45_000, async signal => {
    try {
      const rows = await fetchSatellites(20_000, signal);
      if (signal.aborted) return;
      setSatellites(rows); setLayers(prev => withSatelliteFeedHealth(prev, rows));
    } catch (error) {
      if (!signal.aborted) setLayers(prev => withSatelliteFeedHealth(prev, null, 'Satellite feed unavailable'));
      throw error;
    }
  });
  useAdaptivePolling(thermalOn, feedScope, 120_000, async signal => {
    const rows = await fetchThermalEvents(feedBbox, 1000, signal);
    if (!signal.aborted) setThermalEvents(rows);
  });

  useEffect(() => {
    let mounted = true;
    const refresh = () => fetchLiveContext().then((value) => {
      if (mounted) { setLiveContext(value); setLiveContextError(false); }
    }).catch(() => { if (mounted) setLiveContextError(true); });
    refresh();
    const interval = setInterval(refresh, 5 * 60_000);
    return () => { mounted = false; clearInterval(interval); };
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      fetchLiveEvents().then((live) => {
        setEvents((current) => [...live.earthquakes, ...current.filter((event) => event.source_slug !== 'usgs-earthquakes')]);
        setNaturalEvents(live.natural_events);
        setLayers((prev) => withLiveFeedHealth(prev, live.sources));
      }).catch(() => setLayers((prev) => prev.map((layer) =>
        layer.id === 'earthquake-events' || layer.id === 'natural-hazards'
          ? { ...layer, error: 'Live event feeds unavailable', feedStatus: 'unavailable' }
          : layer
      )));
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  // Handle entity selection and automatic historical track lookup
  const handleSelectItem = useCallback((item: SelectedItemPayload) => {
    setSelectedItem(item);
    setSelectedTrack(null);
    setIsAssistantOpen(false);
    setIsPlacesDeckOpen(false);
    setIsNavigationOpen(false);

    const coords = item.data?.point || item.data?.coordinates || item.data?.geometry?.coordinates;
    const longitude = item.data?.longitude ?? (Array.isArray(coords) ? coords[0] : undefined);
    const latitude = item.data?.latitude ?? (Array.isArray(coords) ? coords[1] : undefined);
    if (item.type !== 'satellite') {
      if (typeof longitude === 'number' && Number.isFinite(longitude) &&
        typeof latitude === 'number' && Number.isFinite(latitude)) {
        setTargetLocation({
          center: [longitude, latitude],
          zoom: item.type === 'camera' ? 15.5 : 9,
        });
      }
    }

    // If an aircraft is selected, query its historical observation track
    if (item.type === 'aircraft') {
      const icao24 =
        item.data?.attributes?.icao24 ||
        item.data?.source_key ||
        item.data?.canonical_name;
      if (icao24) {
        fetchAircraftTrack(icao24, 100)
          .then((trackPoints) => {
            if (trackPoints && trackPoints.length > 0) {
              setSelectedTrack(trackPoints);
            }
          })
          .catch(() => {});
      }
    }
    if (item.type === 'satellite') {
      const noradId = item.data?.attributes?.norad_id;
      if (noradId) fetchSatelliteGroundTrack(String(noradId)).then((groundTrack) => {
        setSelectedItem((current) => current?.type === 'satellite' && current.data?.attributes?.norad_id === noradId
          ? { ...current, data: { ...current.data, attributes: { ...current.data.attributes, ground_track: groundTrack } } }
          : current);
      }).catch(() => {});
    }
  }, []);

  const handleAssistantAction = useCallback((action: AssistantAction) => {
    if (action.type === 'set_layer_visibility') {
      if (!INITIAL_LAYERS.some((layer) => layer.id === action.layer_id)) return;
      setLayers((prev) => prev.map((layer) => layer.id === action.layer_id ? { ...layer, enabled: action.visible } : layer));
    } else if (action.type === 'fly_to') {
      setTargetLocation({
        center: action.center,
        zoom: action.zoom ?? 12,
      });
    } else if (action.type === 'select_entity') {
      const q = action.id.toLowerCase();
      let matchedItem: SelectedItemPayload | null = null;
      if (action.entity_type === 'aircraft') {
        const found = aircraft.find((a) => a.id?.toLowerCase() === q || a.attributes?.callsign?.toLowerCase() === q || a.attributes?.icao24?.toLowerCase() === q || a.canonical_name?.toLowerCase().includes(q));
        if (found) matchedItem = { type: 'aircraft', data: found };
      } else if (action.entity_type === 'satellite') {
        setLayers((prev) => prev.map((l) => (l.id === 'space-satellites' ? { ...l, enabled: true } : l)));
        const found = satellites.find((s) => String(s.attributes?.norad_id) === q || s.id?.toLowerCase() === q || s.canonical_name?.toLowerCase().includes(q));
        if (found) {
          matchedItem = { type: 'satellite', data: found };
        } else if (action.satellite_data) {
          setSatellites((prev) => [...prev, action.satellite_data!]);
          matchedItem = { type: 'satellite', data: action.satellite_data };
        }
      } else if (action.entity_type === 'vessel') {
        const found = vessels.find((v) => v.id?.toLowerCase() === q || String(v.attributes?.mmsi) === q || v.canonical_name?.toLowerCase().includes(q));
        if (found) matchedItem = { type: 'vessel', data: found };
      } else if (action.entity_type === 'camera') {
        const found = cameras.find((c) => c.id?.toLowerCase() === q || c.canonical_name?.toLowerCase().includes(q));
        if (found) matchedItem = { type: 'camera', data: found };
      } else if (action.entity_type === 'event' || action.entity_type === 'hazard') {
        const found = naturalEvents.find((e) => e.id?.toLowerCase() === q || e.canonical_name?.toLowerCase().includes(q));
        if (found) matchedItem = { type: 'event', data: found };
      }

      if (!matchedItem && action.coordinates) {
        matchedItem = {
          type: action.entity_type === 'hazard' ? 'event' : (action.entity_type as any),
          data: {
            id: action.id,
            canonical_name: action.name || action.id,
            longitude: action.coordinates[0],
            latitude: action.coordinates[1],
            attributes: {},
          },
        };
      }

      if (matchedItem) {
        handleSelectItem(matchedItem);
      } else if (action.coordinates) {
        setTargetLocation({ center: action.coordinates, zoom: 12 });
      }
    } else if (action.type === 'discover_places') {
      setIsPlacesDeckOpen(true);
      setIsAssistantOpen(false);
      setIsNavigationOpen(false);
      if (action.center) {
        setTargetLocation({ center: action.center, zoom: 15 });
      }
    } else if (action.type === 'filter_satellites') {
      if (action.clear) {
        setSatelliteFilter(null);
        return;
      }
      setLayers((prev) => prev.map((l) => (l.id === 'space-satellites' ? { ...l, enabled: true } : l)));
      if (action.matched_satellites && action.matched_satellites.length > 0) {
        setSatellites((prev) => {
          const seen = new Set(prev.map((x) => String(x.attributes?.norad_id || x.entity_id)));
          const extras = action.matched_satellites!.filter((x) => !seen.has(String(x.attributes?.norad_id || x.entity_id)));
          return extras.length ? [...prev, ...extras] : prev;
        });
      }
      setSatelliteFilter({
        q: action.q,
        country: action.country,
        purpose: action.purpose,
        orbit_tier: action.orbit_tier,
        label: action.label,
        matchedNoradIds: action.matched_norad_ids,
      });
    }
  }, [aircraft, satellites, vessels, cameras, naturalEvents, handleSelectItem]);

  // Viewport-aware context querying with debouncing
  const handleViewportChange = useCallback((bbox: BoundingBox, zoom?: number) => {
    setViewportBbox(bbox);
    if (zoom !== undefined) setViewportZoom(zoom);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(async () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      try {
        setIsLoading(true);
        const signal = abortControllerRef.current.signal;
        const context = await fetchWorldContext({ bbox, limit: 200, signal });


        if (context) {
          if (context.geometries && context.geometries.length > 0) {
            const boundaryGeoms = context.geometries.filter(
              (g) =>
                (g.geometry_kind === 'country_boundary' || g.geometry_kind === 'sovereign_state') &&
                (g.geometry && (g.geometry.type === 'Polygon' || g.geometry.type === 'MultiPolygon'))
            );
            if (boundaryGeoms.length > 0) {
              setGeometries((prev) => {
                const map = new Map(prev.map((g) => [g.id, g]));
                for (const bg of boundaryGeoms) {
                  map.set(bg.id, bg);
                }
                return Array.from(map.values());
              });
            }
          }
          if (context.events && context.events.length > 0) {
            setEvents(context.events);
          }
          if (context.observations && context.observations.length > 0) {
            setObservations(context.observations);
          }
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          // Keep existing data on error
        }
      } finally {
        setIsLoading(false);
      }
    }, 450);
  }, []);

  // Global keydown handler for palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Jump to specific street camera and open its live feed
  const handleJumpToCamera = useCallback((camera: CameraEntity) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === 'surveillance-cameras' ? { ...l, enabled: true } : l))
    );
    setTargetLocation({ center: [camera.longitude, camera.latitude], zoom: 15.5 });
    setSelectedItem({ type: 'camera', data: camera });
    setSelectedTrack(null);
  }, []);

  const handleGlobeSelectPlace = useCallback((place: PlaceItem) => {
    setSelectedPlace(place); setSelectedItem({ type: 'place', data: place });
  }, []);

  return (
    <div className="worldos-app">
      {/* Background Tactical Grid (Hidden during Cockpit Mode for clean canopy view) */}
      {!cockpitAircraft && <div className="tactical-grid-bg" />}

      {/* Mission Control HUD Bar (Hidden during Cockpit Mode for clean canopy view) */}
      {!cockpitAircraft && (
        <HudBar
          basemapMode={basemapMode}
          onSetBasemapMode={setBasemapMode}
          viewportBbox={viewportBbox}
          isLoading={isLoading}
          onOpenCommandPalette={() => setIsCommandOpen(true)}
          onOpenSourceHealth={() => setIsSourceHealthOpen(true)}
          onOpenRoutePlanner={() => setIsRoutePlannerOpen(true)}
          onOpenAssistant={handleToggleAssistant}
          isAssistantOpen={isAssistantOpen}
          onTogglePlacesDeck={handleTogglePlacesDeck}
          isPlacesDeckOpen={isPlacesDeckOpen}
          onToggleNavigation={handleToggleNavigation}
          isNavigationOpen={isNavigationOpen}
          isNavActive={activeRoadRoute !== null || activeFlightPlan !== null}
          isRouteActive={activeRoute !== null}
          isDockCollapsed={isDockCollapsed}
          onToggleDock={() => setIsDockCollapsed((prev) => !prev)}
          aircraftCount={aircraft.length}
          vesselCount={vessels.length}
          satelliteCount={visibleSatellites.length}
          cameraCount={cameras.length}
          fireCount={thermalEvents.length}
          infraCount={infrastructure.length}
          cameras={cameras}
          onJumpToCamera={handleJumpToCamera}
          qualityProfile={qualityProfile}
          onChangeQualityProfile={setQualityProfile}
          sunTimeMode={sunTimeMode}
          onChangeSunTimeMode={setSunTimeMode}
          osmBuildingsEnabled={osmBuildingsEnabled}
          onToggleOsmBuildings={() => setOsmBuildingsEnabled((prev) => !prev)}
          bathymetryEnabled={bathymetryEnabled}
          onToggleBathymetry={() => setBathymetryEnabled((prev) => !prev)}
          contoursEnabled={contoursEnabled}
          onToggleContours={() => setContoursEnabled((prev) => !prev)}
          atmosphereTelemetry={atmosphereTelemetry}
        />
      )}

      {/* Master Geospatial Viewport Stage */}
      <main className="viewport-stage" aria-label="Geospatial Tactical Viewport">
        <GlobeEngine3D
          layers={layers}
          basemapMode={basemapMode}
          geometries={geometries}
          events={events}
          naturalEvents={naturalEvents}
          observations={observations}
          alerts={alerts}
          aircraft={aircraft}
          vessels={vessels}
          satellites={visibleSatellites}
          cameras={cameras}
          thermalEvents={thermalEvents}
          infrastructure={infrastructure}
          transitFeatures={transitFeatures}
          transitVehicles={liveTransit?.vehicles ?? EMPTY_TRANSIT_VEHICLES}
          selectedTrack={selectedTrack}
          activeRoute={activeRoute}
          activeRoadRoute={activeRoadRoute}
          activeFlightPlan={activeFlightPlan}
          discoveredPlaces={discoveredPlaces}
          selectedPlace={selectedPlace}
          onSelectPlace={handleGlobeSelectPlace}
          targetLocation={targetLocation}
          selectedItem={routedItem}
          userNavState={navState}
          onUserPannedCamera={onUserPannedCamera}
          rainFxEnabled={rainFxEnabled}
          onRainfallUpdate={handleRainfallUpdate}
          cloudFrame={activeCloudFrame}
          onCloudTileErrorChange={setCloudTileErrorCount}
          onCockpitCloudEstimate={setCockpitCloudEstimate}
          qualityProfile={qualityProfile}
          sunTimeMode={sunTimeMode}
          osmBuildingsEnabled={osmBuildingsEnabled}
          bathymetryEnabled={bathymetryEnabled}
          contoursEnabled={contoursEnabled}
          replayPoint={replayPoint}
          onAtmosphereTelemetry={setAtmosphereTelemetry}
          cockpitAircraft={cockpitAircraft}
          onExitCockpit={handleExitCockpit}
          onViewportChange={handleViewportChange}
          onSelectItem={handleSelectItem}
        />
      </main>

      {/* EUMETSAT 3-Hourly Infrared Satellite Clouds HUD */}
      <SatelliteClouds
        enabled={Boolean(layers.find((l) => l.id === 'live-clouds')?.enabled)}
        inCockpit={Boolean(cockpitAircraft)}
        tileErrorCount={cloudTileErrorCount}
        activeFrame={activeCloudFrame}
        onActiveFrameChange={setActiveCloudFrame}
      />

      {/* Floating Tactical Layer Dock (Hidden during Cockpit Mode) */}
      {!cockpitAircraft && (
        <LayerDock
          layers={layers}
          liveContext={liveContext}
          contextError={liveContextError}
          liveTransit={liveTransit}
          transitError={transitError}
          onFocusTransit={(center) => setTargetLocation({ center, zoom: 10 })}
          onSelectTransit={(vehicle) => {
            handleSelectItem({ type: 'transit', data: vehicle });
            setTargetLocation({ center: [vehicle.longitude, vehicle.latitude], zoom: 14 });
          }}
          onToggleLayer={handleToggleLayer}
          isCollapsed={isDockCollapsed}
          onToggleCollapse={() => setIsDockCollapsed((prev) => !prev)}
          satelliteFilter={satelliteFilter}
          onSelectSatellitePreset={(spec) => void applySatelliteFilterPreset(spec)}
        />
      )}

      {!cockpitAircraft && (
        <AssistantPanel
          isOpen={isAssistantOpen}
          context={{
            ...(selectedItem?.data?.entity_id ? { selected_entity_id: String(selectedItem.data.entity_id) } : {}),
            ...(viewportBbox ? { map_bounds: viewportBbox } : {}),
          }}
          onWake={() => setIsAssistantOpen(true)}
          onClose={() => setIsAssistantOpen(false)}
          onAction={handleAssistantAction}
          onSearchStatusChange={setSearchHUD}
          onOpenNavigation={(dest) => {
            if (dest) setNavigationDestination(dest);
            setIsNavigationOpen(true);
            setIsAssistantOpen(false);
            setIsPlacesDeckOpen(false);
          }}
        />
      )}

      {/* 13 by 4 Frosted Glassroom Brick Search HUD */}
      {!cockpitAircraft && (
        <SearchHUD
          active={searchHUD.active}
          platform={searchHUD.platform}
          query={searchHUD.query}
          onDismiss={() => setSearchHUD((prev) => ({ ...prev, active: false }))}
        />
      )}

      {/* Multimodal Places & Stays Discovery Deck (Google Places, Aerial View, YouTube) */}
      {!cockpitAircraft && (
        <PlaceDiscoveryDeck
          currentCoordinates={
            targetLocation?.center ||
            (viewportBbox
              ? [(viewportBbox.min_lon + viewportBbox.max_lon) / 2, (viewportBbox.min_lat + viewportBbox.max_lat) / 2]
              : [139.6917, 35.6895])
          }
          isOpen={isPlacesDeckOpen}
          onToggle={handleTogglePlacesDeck}
          onPlacesLoaded={(places) => {
            setDiscoveredPlaces(places);
          }}
          onFlyToPlace={(lon, lat) => {
            setTargetLocation({ center: [lon, lat], zoom: 17 });
          }}
          onSelectPlace={(place) => {
            setSelectedPlace(place);
            setSelectedItem({ type: 'place', data: place });
            setTargetLocation({ center: [place.longitude, place.latitude], zoom: 17 });
          }}
          onAddToRoute={(place) => {
            if (place) setNavigationDestination(place.name);
            setIsNavigationOpen(true);
            setIsPlacesDeckOpen(false);
            setIsAssistantOpen(false);
          }}
          selectedPlace={selectedPlace}
        />
      )}

      {/* Entity & Event Details Dossier Drawer (Hidden during Cockpit Mode) */}
      {!cockpitAircraft && (
        <EntityDetailsPanel
          selectedItem={routedItem}
          track={selectedTrack}
          onReplayPointChange={setReplayPoint}
          onClose={() => {
            setSelectedItem(null);
            setSelectedTrack(null);
            setReplayPoint(null);
          }}
          onEnterCockpit={(aircraft) => {
            setCockpitAircraft(focusedPlane ?? aircraft);
            setSelectedItem(null);
            setSelectedTrack(null);
          }}
          onFlyTo={(coords, zoom) => {
            if (selectedItem?.type === 'satellite') {
              setSelectedItem({ ...selectedItem });
            } else {
              setTargetLocation({ center: coords, zoom: zoom || 14 });
            }
          }}
        />
      )}

      {/* Keyboard-Accessible Command Palette (cmdk) */}
      <CommandPalette
        isOpen={isCommandOpen}
        onClose={() => setIsCommandOpen(false)}
        layers={layers}
        onToggleLayer={handleToggleLayer}
        onOpenSourceHealth={() => setIsSourceHealthOpen(true)}
        onOpenRoutePlanner={() => setIsRoutePlannerOpen(true)}
        onToggleDock={() => setIsDockCollapsed((prev) => !prev)}
        onJumpToRegion={(coords, zoom) => setTargetLocation({ center: coords, zoom })}
        cameras={cameras}
        onSelectCamera={handleJumpToCamera}
        satellites={satellites}
        onSelectSatellite={(sat) => {
          setLayers((prev) => prev.map((l) => (l.id === 'space-satellites' ? { ...l, enabled: true } : l)));
          handleSelectItem({ type: 'satellite', data: sat });
        }}
        onFilterSatellites={(spec) => void applySatelliteFilterPreset(spec)}
      />

      {/* Data Source Health & Freshness Modal */}
      <SourceHealthModal
        isOpen={isSourceHealthOpen}
        onClose={() => setIsSourceHealthOpen(false)}
      />

      {/* World Navigation & Transit Deck (Inbound Flights & Turn-by-Turn Road Route) */}
      <NavigationDeck
        isOpen={isNavigationOpen}
        onClose={() => setIsNavigationOpen(false)}
        activeRoadRoute={activeRoadRoute}
        onSelectRoadRoute={setActiveRoadRoute}
        activeFlightPlan={activeFlightPlan}
        onSelectFlightPlan={setActiveFlightPlan}
        onFlyToCoordinates={(coords, zoom) => setTargetLocation({ center: coords, zoom: zoom || 13 })}
        initialDestination={navigationDestination}
        currentCenter={
          viewportBbox
            ? [(viewportBbox.min_lon + viewportBbox.max_lon) / 2, (viewportBbox.min_lat + viewportBbox.max_lat) / 2]
            : undefined
        }
        onStartNavigation={(mode) => {
          setIsNavigationOpen(false);
          startNavigation(mode);
        }}
        userNavActive={navState?.isActive}
      />

      {/* Live Turn-by-Turn Driving Navigation HUD (Google Maps Style) */}
      {navState && navState.isActive && activeRoadRoute && (
        <LiveNavigationHUD
          userNavState={navState}
          activeRoadRoute={activeRoadRoute}
          onExitNavigation={stopNavigation}
          onToggleCameraFollow={toggleCameraFollow}
          onToggleSimulate={toggleSimulate}
          onChangeSimSpeed={setSimSpeed}
          onRecenter={recenterCamera}
        />
      )}

      {/* Live Atmospheric Rainfall Tactical HUD (Suppressed during entity inspection & cockpit view to prevent blocking cards) */}
      {rainfallData && !isRainHudDismissed && !selectedItem && !cockpitAircraft && (layers.find((l) => l.id === 'weather-radar')?.enabled || rainfallData.precipitation_mm_h > 0) && (
        <RainfallHUD
          rainfallData={rainfallData}
          isZoomedIn={isRainZoomedIn}
          rainFxEnabled={rainFxEnabled}
          onToggleRainFx={() => setRainFxEnabled((prev) => !prev)}
          onDismiss={() => setIsRainHudDismissed(true)}
          hasRightPanelOpen={Boolean(selectedItem || isAssistantOpen || isPlacesDeckOpen || isNavigationOpen)}
        />
      )}

      {/* Live First-Person Aircraft Cockpit Mode */}
      {cockpitAircraft && (
        <CockpitHUD
          aircraft={routedPlane ?? cockpitAircraft}
          allAircraft={aircraft}
          cloudEstimate={cockpitCloudEstimate}
          onExitCockpit={handleExitCockpit}
        />
      )}

      {/* Strategic Multi-Modal Route Planner (Phase 1) */}
      <RoutePlannerModal
        isOpen={isRoutePlannerOpen}
        onClose={() => setIsRoutePlannerOpen(false)}
        activeRoute={activeRoute}
        onSelectRoute={setActiveRoute}
        onFlyToRoute={(coords, zoom) => setTargetLocation({ center: coords, zoom: zoom || 5 })}
      />
    </div>
  );
}
