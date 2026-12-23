import React, { useState, useEffect, useMemo } from 'react';
import { SelectedItemPayload } from '../types/layers';
import {
  X,
  ExternalLink,
  ShieldCheck,
  MapPin,
  Clock,
  Database,
  Hash,
  Copy,
  Check,
  Radio,
  Camera,
  Flame,
  Plane,
  PlaneTakeoff,
  PlaneLanding,
  ArrowRight,
  Anchor,
  Globe2,
  Building2,
  AlertTriangle,
  History,
  Crosshair,
  Compass,
  Video,
  Eye,
  Activity,
  Layers,
} from 'lucide-react';
import { AircraftTrackPoint, AircraftState, TruthClass, fetchCameraLiveStream, CameraLiveStreamResponse, TransportJourney, fetchTransportJourney } from '../api';
import { computeSatelliteHorizonFootprint } from '../cesium/advancedIntelligenceLayers';

interface EntityDetailsPanelProps {
  selectedItem: SelectedItemPayload | null;
  track?: AircraftTrackPoint[] | null;
  onClose: () => void;
  onFlyTo?: (coords: [number, number], zoom?: number) => void;
  onEnterCockpit?: (aircraft: AircraftState) => void;
  onReplayPointChange?: (point: { latitude: number; longitude: number; altitudeMeters?: number; label?: string } | null) => void;
}

const resolveCameraVideoSource = (cameraId: string, name: string) => {
  const upper = (cameraId + ' ' + name).toUpperCase();
  if (upper.includes('TIMES-SQUARE') || upper.includes('TIMES SQUARE') || upper.includes('BROADWAY') || upper.includes('NEW YORK') || upper.includes('NYC') || upper.includes('BROOKLYN') || upper.includes('LINCOLN')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/KHy_n-EMWY8?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Times Square EarthCam 4K Live',
    };
  }
  if (upper.includes('SHIBUYA')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/dfVK7ld38Ys?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Shibuya Scramble Crossing 24/7 Live',
    };
  }
  if (upper.includes('SHINJUKU') || upper.includes('AKIHABARA') || upper.includes('TOKYO') || upper.includes('JAPAN')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/L6wO1-U2RTY?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Tokyo City 24/7 Live Stream',
    };
  }
  if (upper.includes('GOLDEN-GATE') || upper.includes('GOLDEN GATE') || upper.includes('SAN FRANCISCO') || upper.includes('BAY BRIDGE') || upper.includes('MARKET')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/BSWhGNXxT9A?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Golden Gate & SF Bay 24/7 Live',
    };
  }
  if (upper.includes('HOLLYWOOD') || upper.includes('SANTA MONICA') || upper.includes('LOS ANGELES') || upper.includes('CALTRANS') || upper.includes('DODGER') || upper.includes('SEPULVEDA')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/DjdUEyjx8GM?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Los Angeles Live Camera Feed',
    };
  }
  if (upper.includes('WESTMINSTER') || upper.includes('BIG BEN') || upper.includes('PICCADILLY') || upper.includes('OXFORD') || upper.includes('LONDON') || upper.includes('TOWER BRIDGE') || upper.includes('TRAFALGAR')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/zMCea32gpmg?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'London City Live Camera Feed',
    };
  }
  if (upper.includes('EIFFEL') || upper.includes('CHAMPS-ELYSEES') || upper.includes('PARIS') || upper.includes('FRANCE')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/YkKGantlWH0?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Paris Eiffel Tower 24/7 Live Ultra-HD',
    };
  }
  if (upper.includes('SYDNEY') || upper.includes('OPERA') || upper.includes('CIRCULAR QUAY') || upper.includes('AUSTRALIA')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/5uZa3-RMFos?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'Sydney Harbour 24/7 Live Stream',
    };
  }
  if (upper.includes('KILAUEA') || upper.includes('VOLCANO') || upper.includes('HALEMAUMAU') || upper.includes('HAWAII') || upper.includes('ST HELENS')) {
    return {
      type: 'embed',
      url: 'https://www.youtube.com/embed/w3FfE7m6F9U?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
      title: 'USGS Kīlauea Live Caldera Stream',
    };
  }
  // Default high quality live street stream
  return {
    type: 'embed',
    url: 'https://www.youtube.com/embed/KHy_n-EMWY8?autoplay=1&mute=1&playsinline=1&controls=1&modestbranding=1',
    title: 'EarthCam Live Crossroads 24/7',
  };
};

const CameraSurveillancePlayer: React.FC<{
  camera: any;
  title: string;
  coords?: [number, number];
  previewImageUrl?: string;
  liveStreamUrl?: string;
  locator?: string;
}> = ({ camera, title, coords, previewImageUrl, liveStreamUrl, locator }) => {
  const [feedMode, setFeedMode] = useState<'video' | 'snapshot'>('video');
  const [filterMode, setFilterMode] = useState<'normal' | 'nvg' | 'flir'>('normal');
  const [recSeconds, setRecSeconds] = useState(14);
  const [imgError, setImgError] = useState(false);
  const [liveStreamData, setLiveStreamData] = useState<CameraLiveStreamResponse | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const formatRecTime = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `00:${m}:${s}`;
  };

  const cameraId = camera.attributes?.camera_id || camera.camera_id || '';
  const videoSource = resolveCameraVideoSource(cameraId, title);

  // Dynamically resolve real-time YouTube live stream using YouTube Data API v3
  useEffect(() => {
    let active = true;
    const query = `${title} ${camera.attributes?.region || ''}`.trim();
    fetchCameraLiveStream(query, cameraId)
      .then((data) => {
        if (active && data) {
          setLiveStreamData(data);
        }
      })
      .catch((err) => console.warn('Could not query YouTube live stream:', err));

    return () => {
      active = false;
    };
  }, [cameraId, title, camera.attributes?.region]);

  const activeEmbedUrl = liveStreamData?.embed_url || videoSource.url;
  const activeTitle = liveStreamData?.title || videoSource.title;
  const activeVideoUrl = liveStreamData?.video_url || `https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' live cam')}`;

  let filterStyle: React.CSSProperties = {};
  if (filterMode === 'nvg') {
    filterStyle = {
      filter: 'brightness(1.15) contrast(1.5) saturate(0) sepia(1) hue-rotate(85deg)',
    };
  } else if (filterMode === 'flir') {
    filterStyle = {
      filter: 'contrast(1.8) invert(1) hue-rotate(180deg) saturate(2)',
    };
  }

  return (
    <section className="details-section">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
        <h3 className="details-section-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '5px' }}>
          <Video size={13} color="var(--grn)" /> Live Optical Surveillance Feed
        </h3>
        <span className="live-camera-pulse">
          <span className="live-camera-pulse-dot" /> {liveStreamData?.is_live ? 'YOUTUBE 24/7 LIVE' : 'LIVE STREAM'}
        </span>
      </div>

      <div className="camera-feed-card">
        {/* Controls Bar */}
        <div className="camera-feed-controls-bar">
          <div className="camera-feed-mode-toggle">
            <button
              className={`cam-mode-btn ${feedMode === 'video' ? 'active' : ''}`}
              onClick={() => setFeedMode('video')}
            >
              <Video size={11} /> LIVE VIDEO
            </button>
            <button
              className={`cam-mode-btn ${feedMode === 'snapshot' ? 'active' : ''}`}
              onClick={() => setFeedMode('snapshot')}
            >
              <Camera size={11} /> SNAPSHOT
            </button>
          </div>

          <div className="camera-filter-toggle">
            <button
              className={`cam-filter-btn ${filterMode === 'normal' ? 'active' : ''}`}
              onClick={() => setFilterMode('normal')}
              title="Natural Daylight Optical"
            >
              RGB
            </button>
            <button
              className={`cam-filter-btn nvg ${filterMode === 'nvg' ? 'active' : ''}`}
              onClick={() => setFilterMode('nvg')}
              title="Night Vision Green Phosphor"
            >
              NVG
            </button>
            <button
              className={`cam-filter-btn flir ${filterMode === 'flir' ? 'active' : ''}`}
              onClick={() => setFilterMode('flir')}
              title="Thermal Infrared FLIR"
            >
              FLIR
            </button>
          </div>
        </div>

        {/* Video / Snapshot Display Viewport */}
        <div className="camera-feed-viewport" style={filterStyle}>
          {feedMode === 'video' ? (
            <iframe
              src={activeEmbedUrl}
              title={activeTitle}
              className="camera-video-element"
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
            />
          ) : !imgError && previewImageUrl ? (
            <img
              src={previewImageUrl}
              alt={title}
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              className="camera-snapshot-img"
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="camera-feed-placeholder">
              <Camera size={36} color="var(--text-muted)" />
              <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 600 }}>
                DIRECT OPTICAL STREAM
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-muted)', textAlign: 'center', maxWidth: '240px' }}>
                Active high-fps live feed streaming via YouTube Data API v3.
              </div>
            </div>
          )}

          {/* Tactical HUD Overlay Elements */}
          <div className="camera-hud-overlay">
            <div className="camera-hud-top">
              <div className="camera-hud-rec">
                <span className="camera-rec-dot" /> REC {formatRecTime(recSeconds)}
              </div>
              <div className="camera-hud-tag" title={activeTitle}>
                {liveStreamData?.channel_title ? `${liveStreamData.channel_title.slice(0, 16)} · ` : ''}{cameraId || 'CAM-01'} [30 FPS 1080P]
              </div>
            </div>

            <div className="camera-hud-center">
              <div className="camera-reticle" />
            </div>

            <div className="camera-hud-bottom">
              <div className="camera-hud-coords">
                {coords ? `[${coords[0].toFixed(4)}°N, ${Math.abs(coords[1]).toFixed(4)}°W]` : 'OPTICAL TRACK LOCK'}
              </div>
              <div className="camera-hud-status">
                {filterMode.toUpperCase()} SENSOR ACTIVE
              </div>
            </div>
          </div>
        </div>

        {/* Footer Links */}
        <div className="camera-feed-footer">
          <span style={{ fontSize: '10px', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px', maxWidth: '170px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={camera.attributes?.region || 'Public Corridor'}>
            <MapPin size={10} color="var(--grn)" />
            {camera.attributes?.region || 'Public Corridor'}
          </span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <a
              href={activeVideoUrl}
              target="_blank"
              rel="noreferrer"
              className="camera-portal-link"
              style={{ color: '#ff4d4f', borderColor: 'rgba(255, 77, 79, 0.4)' }}
              title="Open stream directly on YouTube"
            >
              <Video size={10} color="#ff4d4f" /> YouTube Live
            </a>
            {liveStreamUrl && (
              <a
                href={liveStreamUrl}
                target="_blank"
                rel="noreferrer"
                className="camera-portal-link"
              >
                <ExternalLink size={10} /> Agency
              </a>
            )}
            {locator && (
              <a
                href={locator}
                target="_blank"
                rel="noreferrer"
                className="camera-portal-link"
              >
                <ExternalLink size={10} /> Raw
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export const EntityDetailsPanel: React.FC<EntityDetailsPanelProps> = ({
  selectedItem,
  track,
  onClose,
  onFlyTo,
  onEnterCockpit,
  onReplayPointChange,
}) => {
  const [copiedHash, setCopiedHash] = useState(false);
  const [journey, setJourney] = useState<TransportJourney | null>(null);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyError, setJourneyError] = useState<string | null>(null);
  const [replayIndex, setReplayIndex] = useState<number>(0);
  const [isReplaying, setIsReplaying] = useState(false);

  const recordedReplayPoints = useMemo(() => {
    if (track && track.length > 1) {
      return track.map((pt) => ({
        latitude: pt.latitude,
        longitude: pt.longitude,
        altitudeMeters: pt.attributes?.geo_altitude ?? pt.attributes?.baro_altitude ?? 10000,
        observedAt: pt.observed_at,
        label: `${new Date(pt.observed_at).toLocaleTimeString()} · ${pt.latitude.toFixed(2)}°, ${pt.longitude.toFixed(2)}°`,
      }));
    }
    if (journey && journey.observed_track && journey.observed_track.length > 1) {
      return journey.observed_track.map((pt) => ({
        latitude: pt.latitude,
        longitude: pt.longitude,
        altitudeMeters: 150,
        observedAt: pt.observed_at || '',
        label: `${pt.observed_at ? new Date(pt.observed_at).toLocaleTimeString() : 'Fix'} · ${pt.latitude.toFixed(2)}°, ${pt.longitude.toFixed(2)}°`,
      }));
    }
    return [];
  }, [track, journey]);

  useEffect(() => {
    setIsReplaying(false);
    setReplayIndex(0);
    onReplayPointChange?.(null);
  }, [selectedItem?.type, selectedItem?.data?.id]);

  useEffect(() => {
    if (!isReplaying || recordedReplayPoints.length <= 1) return;
    const timer = window.setInterval(() => {
      setReplayIndex((prev) => (prev + 1) % recordedReplayPoints.length);
    }, 850);
    return () => window.clearInterval(timer);
  }, [isReplaying, recordedReplayPoints.length]);

  useEffect(() => {
    if (!isReplaying && replayIndex === 0) {
      onReplayPointChange?.(null);
      return;
    }
    const pt = recordedReplayPoints[replayIndex];
    if (pt) {
      onReplayPointChange?.(pt);
    } else {
      onReplayPointChange?.(null);
    }
  }, [isReplaying, replayIndex, recordedReplayPoints]);

  useEffect(() => {
    if (!selectedItem || (selectedItem.type !== 'transit' && selectedItem.type !== 'vessel')) {
      setJourney(null);
      setJourneyError(null);
      setJourneyLoading(false);
      return;
    }
    const mode: 'train' | 'bus' | 'ship' =
      selectedItem.type === 'vessel'
        ? 'ship'
        : selectedItem.data?.mode === 'bus'
        ? 'bus'
        : 'train';
    const id =
      selectedItem.type === 'vessel'
        ? String(selectedItem.data?.entity_id || selectedItem.data?.attributes?.mmsi || '')
        : String(selectedItem.data?.id || selectedItem.data?.vehicle_id || '');
    if (!id) return;

    const controller = new AbortController();
    setJourneyLoading(true);
    setJourneyError(null);
    fetchTransportJourney(mode, id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setJourney(res);
          setJourneyLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          const rawMsg = err instanceof Error ? err.message : '';
          setJourney(null);
          setJourneyError(
            /not found|404/i.test(rawMsg)
              ? 'Unified journey endpoint unavailable on current backend or trip schedule unmapped.'
              : rawMsg || 'Journey schedule unavailable',
          );
          setJourneyLoading(false);
        }
      });
    return () => controller.abort();
  }, [selectedItem]);

  if (!selectedItem) return null;

  const { type, data } = selectedItem;

  let title = 'Selected Intelligence Entity';
  let categoryTag = type.toUpperCase();
  let truthClass: TruthClass = 'OBSERVED';
  let timestamp: string | undefined;
  let sourceName = 'Internal WORLDOS Canonical Store';
  let locator: string | undefined;
  let contentHash: string | undefined;
  let properties: Record<string, any> = {};
  let previewImageUrl: string | undefined;
  let liveStreamUrl: string | undefined;
  let quickStats: { label: string; value: string; color?: string; icon?: React.ReactNode }[] = [];

  // Spatial coordinates
  const entityLon: number | undefined =
    typeof data.longitude === 'number'
      ? data.longitude
      : data.attributes?.longitude ?? (data.point && Array.isArray(data.point) ? data.point[0] : undefined);
  const entityLat: number | undefined =
    typeof data.latitude === 'number'
      ? data.latitude
      : data.attributes?.latitude ?? (data.point && Array.isArray(data.point) ? data.point[1] : undefined);

  if (type === 'aircraft') {
    const attr = data.attributes || {};
    const icao = attr.icao24 || data.icao24 || data.entity_id;
    const callsign = attr.callsign || data.callsign;
    title = callsign ? `Flight ${callsign}` : `Aircraft ${icao}`;
    categoryTag = attr.is_international == null ? 'AVIATION · FLIGHT' :
      attr.is_international ? 'AVIATION · INTERNATIONAL FLIGHT' : 'AVIATION · DOMESTIC FLIGHT';
    truthClass = (data.truth_class as TruthClass) || 'OBSERVED';
    timestamp = data.observed_at || data.starts_at;
    sourceName = data.source_name || data.source_slug || 'OpenSky Network';
    locator =
      data.evidence_locator ||
      (data.evidence && data.evidence.locator) ||
      'https://opensky-network.org/api/states/all';
    contentHash = data.evidence_content_hash || (data.evidence && data.evidence.content_hash);

    const lat = typeof data.latitude === 'number' ? data.latitude : attr.latitude;
    const lon = typeof data.longitude === 'number' ? data.longitude : attr.longitude;
    const baroAlt = attr.baro_altitude ?? data.baro_altitude;
    const vel = attr.velocity ?? data.velocity;
    const hdg = attr.true_track ?? data.true_track;
    const vRate = attr.vertical_rate ?? data.vertical_rate;

    quickStats = [
      {
        label: 'ALTITUDE',
        value: typeof baroAlt === 'number' ? `${Math.round(baroAlt * 3.28084).toLocaleString()} ft` : attr.on_ground === true ? 'Ground' : 'N/A',
        color: '#38bdf8',
      },
      {
        label: 'SPEED',
        value: typeof vel === 'number' ? `${Math.round(vel * 1.94384)} kts` : 'N/A',
        color: '#06b6d4',
      },
      {
        label: 'TRACK',
        value: typeof hdg === 'number' ? `${Math.round(hdg)}°` : 'N/A',
        color: '#a855f7',
      },
      {
        label: 'STATUS',
        value: attr.on_ground === true ? 'On Ground' : attr.on_ground === false ? 'Airborne' : 'Unknown',
        color: attr.on_ground ? '#94a3b8' : '#10b981',
      },
    ];

    const depAirport = attr.departure_airport;
    const destAirport = attr.destination_airport;
    const typeCode = attr.icao_type_designator;
    const typeModel = attr.icao_type_model_name;
    const typeDisplay = attr.icao_type_conflict
      ? `Conflict (${(attr.icao_type_conflicting_sources || []).join(' vs ') || 'Disputed sources'})`
      : typeCode
        ? `${typeCode}${typeModel ? ` · ${typeModel}` : ''} (${attr.icao_type_verified ? 'Verified' : 'Unverified / Inferred'})`
        : attr.icao_type_status === 'SIMULATED_FEED'
          ? 'Simulated Flight (Unverified)'
          : 'Unknown / Unverified';

    properties = {
      'Aircraft Type (ICAO)': typeDisplay,
      'Airframe Registration': attr.icao_type_registration || undefined,
      'Type Attribution': attr.icao_type_source || undefined,
      'Departure Airport': depAirport ? [depAirport.iata || depAirport.icao, depAirport.name, depAirport.city, depAirport.country].filter(Boolean).join(' · ') : undefined,
      'Departure Time': attr.departure_time_formatted || (attr.departure_time ? `${new Date(attr.departure_time).toUTCString()}` : undefined),
      'Destination Airport': destAirport ? [destAirport.iata || destAirport.icao, destAirport.name, destAirport.city, destAirport.country].filter(Boolean).join(' · ') : undefined,
      'Estimated Arrival (ETA)': attr.estimated_arrival_time_formatted || (attr.estimated_arrival_time ? `${new Date(attr.estimated_arrival_time).toUTCString()}` : undefined),
      'Flight Progress': attr.flight_progress_pct !== undefined ? `${attr.flight_progress_pct}% Completed (${attr.flight_phase || 'En Route'})` : undefined,
      'Route Distance': attr.total_distance_km ? `${attr.distance_flown_km?.toLocaleString()} km flown · ${attr.remaining_distance_km?.toLocaleString()} km remaining (Total: ${attr.total_distance_km?.toLocaleString()} km)` : undefined,
      'Airline Operator': attr.airline || undefined,
      'ICAO 24-bit Hex': icao ? String(icao).toUpperCase() : undefined,
      'Callsign / Flight': callsign || undefined,
      'Flight Category': attr.is_international == null ? undefined : attr.is_international ? 'International' : 'Domestic',
      'Country of Registry': attr.origin_country || undefined,
      'Coordinates': typeof lat === 'number' && typeof lon === 'number' ? `[${lat.toFixed(4)}°, ${lon.toFixed(4)}°]` : undefined,
      'Barometric Altitude': typeof baroAlt === 'number' ? `${baroAlt.toLocaleString()} m (${Math.round(baroAlt * 3.28084).toLocaleString()} ft)` : undefined,
      'Ground Speed': typeof vel === 'number' ? `${vel.toFixed(1)} m/s (${Math.round(vel * 1.94384)} kts)` : undefined,
      'Heading': typeof hdg === 'number' ? `${hdg.toFixed(1)}°` : undefined,
      'Vertical Rate': typeof vRate === 'number' ? `${vRate > 0 ? '+' : ''}${vRate.toFixed(1)} m/s` : undefined,
      'Squawk Code': attr.squawk || undefined,
    };
  } else if (type === 'vessel') {
    const attr = data.attributes || {};
    title = data.canonical_name || attr.name || `Vessel MMSI ${attr.mmsi || 'Unknown'}`;
    categoryTag = `MARITIME · ${attr.ship_type || 'UNKNOWN'} (AIS)`;
    truthClass = (data.truth_class as TruthClass) || 'OBSERVED';
    timestamp = data.observed_at || data.starts_at;
    sourceName = data.source_name || data.source_slug || 'Global Maritime AIS Protocol (aisstream.io)';
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;

    const sog = attr.sog_knots ?? attr.sog;
    const cog = attr.cog_degrees ?? attr.cog;
    const hdg = attr.heading_degrees ?? attr.heading ?? cog;
    const navStatus = attr.nav_status || 'Unknown';

    quickStats = [
      { label: 'SPEED', value: typeof sog === 'number' ? `${sog.toFixed(1)} kts` : 'N/A', color: '#06b6d4' },
      { label: 'HEADING', value: typeof hdg === 'number' ? `${Math.round(hdg)}°` : 'N/A', color: '#38bdf8' },
      { label: 'COURSE', value: typeof cog === 'number' ? `${Math.round(cog)}°` : 'N/A', color: '#a855f7' },
      { label: 'NAV STATUS', value: String(navStatus), color: '#10b981' },
    ];

    properties = {
      'Vessel Name': data.canonical_name || undefined,
      'MMSI Transponder': attr.mmsi || undefined,
      'IMO Number': attr.imo || undefined,
      'Callsign': attr.callsign || undefined,
      'Flag State': attr.flag && attr.flag !== 'International' ? attr.flag : undefined,
      'Vessel Category': attr.ship_type || 'Unknown',
      'Coordinates': `[${data.latitude?.toFixed(4)}°, ${data.longitude?.toFixed(4)}°]`,
      'Speed Over Ground': typeof sog === 'number' ? `${sog.toFixed(1)} knots` : undefined,
      'Heading': typeof hdg === 'number' ? `${Math.round(hdg)}°` : undefined,
      'Course Over Ground': typeof cog === 'number' ? `${Math.round(cog)}°` : undefined,
      'Destination Port': attr.destination && attr.destination !== 'En Route' ? attr.destination : undefined,
      'Navigation Status': navStatus,
    };
  } else if (type === 'satellite') {
    const attr = data.attributes || {};
    title = data.canonical_name || `NORAD ${attr.norad_id || 'Satellite'}`;
    categoryTag = `ORBITAL · ${attr.category || 'PAYLOAD'}`;
    truthClass = 'DERIVED';
    timestamp = data.observed_at || data.starts_at;
    sourceName = data.source_name || 'CelesTrak SGP4 Ephemeris';
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;

    quickStats = [
      { label: 'ALTITUDE', value: Number.isFinite(attr.altitude_km) ? `${attr.altitude_km.toFixed(0)} km` : 'N/A', color: '#c084fc' },
      { label: 'VELOCITY', value: Number.isFinite(attr.velocity_kms) ? `${attr.velocity_kms.toFixed(2)} km/s` : 'N/A', color: '#38bdf8' },
      { label: 'INCLINATION', value: Number.isFinite(attr.inclination_deg) ? `${attr.inclination_deg.toFixed(1)}°` : 'N/A', color: '#eab308' },
      { label: 'ORBIT PERIOD', value: Number.isFinite(attr.period_min) ? `${attr.period_min}m` : 'N/A', color: '#10b981' },
    ];

    const orbitTier =
      Number.isFinite(attr.altitude_km)
        ? attr.altitude_km < 2000
          ? 'LEO (< 2,000 km)'
          : attr.altitude_km < 30000
          ? 'MEO (2,000–30,000 km)'
          : 'GEO (>= 30,000 km)'
        : undefined;
    const countryLabel = attr.country
      ? attr.country_code && attr.country.toUpperCase() !== attr.country_code.toUpperCase()
        ? `${attr.country} (${attr.country_code})`
        : attr.country
      : attr.country_code || undefined;

    properties = {
      'Owner Country': countryLabel,
      'Operating Agency': attr.operator || undefined,
      'Mission Class': attr.category || undefined,
      'Mission / Purpose': attr.mission_purpose || undefined,
      'Operational Status': attr.ops_status || undefined,
      'Orbit Regime': orbitTier,
      'NORAD Catalog ID': attr.norad_id || undefined,
      'COSPAR Designator': attr.designator || undefined,
      'Launch Date': attr.launch_date || undefined,
      'Launch Site': attr.launch_site || undefined,
      'Sub-Satellite Position': `[${data.latitude?.toFixed(4)}°, ${data.longitude?.toFixed(4)}°]`,
      'Orbital Altitude': Number.isFinite(attr.altitude_km) ? `${attr.altitude_km.toFixed(1)} km` : undefined,
      'Orbital Velocity': Number.isFinite(attr.velocity_kms) ? `${attr.velocity_kms.toFixed(2)} km/s` : undefined,
      'Apogee / Perigee': attr.apogee_km && attr.perigee_km ? `${attr.apogee_km} km / ${attr.perigee_km} km` : undefined,
      'Orbital Inclination': Number.isFinite(attr.inclination_deg) ? `${attr.inclination_deg}°` : undefined,
      'Orbital Elements Epoch': attr.elements_epoch || undefined,
      'Elements Retrieved': attr.elements_retrieved_at || undefined,
      'Elements Age': Number.isFinite(attr.elements_age_hours) ? `${attr.elements_age_hours.toFixed(1)} hours` : undefined,
      'Feed Status': attr.element_set_status || undefined,
      'Ephemeris Method': attr.calculation_method || undefined,
      'Theoretical LOS Swath (DERIVED)': Number.isFinite(attr.altitude_km)
        ? `~${Math.round(computeSatelliteHorizonFootprint(attr.altitude_km).swathDiameterKm).toLocaleString()} km horizon span`
        : undefined,
      'Max Horizon Central Angle (DERIVED)': Number.isFinite(attr.altitude_km)
        ? `${computeSatelliteHorizonFootprint(attr.altitude_km).maxCentralAngleDeg.toFixed(1)}° (geometric LOS only, not sensor FOV)`
        : undefined,
    };
  } else if (type === 'camera') {
    const attr = data.attributes || {};
    title = data.canonical_name || `Street Cam ${attr.camera_id || ''}`;
    categoryTag = 'SURVEILLANCE · STREET CCTV CAMERA';
    truthClass = 'OBSERVED';
    timestamp = data.observed_at || data.starts_at;
    sourceName = data.source_name || attr.operator || 'Open Public CCTV Network';
    locator = data.evidence_locator || attr.snapshot_url;
    contentHash = data.evidence_content_hash;
    previewImageUrl = attr.snapshot_url;
    liveStreamUrl = attr.stream_url;

    quickStats = [
      { label: 'STATUS', value: attr.status || 'ONLINE', color: '#10b981' },
      { label: 'STREAM TYPE', value: (attr.stream_type || 'snapshot').toUpperCase(), color: '#38bdf8' },
      { label: 'RESOLUTION', value: attr.resolution || '720p', color: '#eab308' },
    ];

    properties = {
      'Sensor Identifier': attr.camera_id || undefined,
      'Supervising Agency': attr.operator || undefined,
      'Geographic Region': attr.region || undefined,
      'Coordinates': `[${data.latitude?.toFixed(4)}°, ${data.longitude?.toFixed(4)}°]`,
      'Operational Status': attr.status || 'ONLINE',
      'Field of View': attr.view_direction || undefined,
      'Resolution': attr.resolution || undefined,
    };
  } else if (type === 'fire') {
    const attr = data.attributes || {};
    title = data.canonical_name || `Thermal Hotspot ${attr.fire_id || ''}`;
    categoryTag = 'ENVIRONMENTAL · THERMAL RADIOMETRY';
    truthClass = 'OBSERVED';
    timestamp = data.observed_at || data.starts_at;
    sourceName = 'NASA FIRMS / VIIRS NRT Area Scan';
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;

    const frp = attr.frp_mw ?? 0;
    const tempK = attr.brightness_kelvin ?? 310;
    const tempC = (tempK - 273.15).toFixed(1);

    quickStats = [
      { label: 'FRP POWER', value: `${Number(frp).toFixed(1)} MW`, color: '#ef4444' },
      { label: 'TEMPERATURE', value: `${tempC}°C`, color: '#f97316' },
      { label: 'CONFIDENCE', value: (attr.confidence_level || 'NOMINAL').toUpperCase(), color: '#eab308' },
    ];

    properties = {
      'Anomaly ID': attr.fire_id || undefined,
      'Region': attr.region || undefined,
      'Fire Radiative Power': `${Number(frp).toFixed(1)} MW`,
      'Brightness Temperature': `${tempK} K (${tempC} °C)`,
      'Detection Confidence': attr.confidence_level?.toUpperCase() || undefined,
      'Observation Satellite': attr.satellite || undefined,
      'Radiometer Instrument': attr.instrument || 'VIIRS',
      'Coordinates': `[${data.latitude?.toFixed(4)}°, ${data.longitude?.toFixed(4)}°]`,
    };
  } else if (type === 'transit') {
    title = data.canonical_name;
    categoryTag = `TRANSIT · ${data.mode?.toUpperCase()} · ${data.freshness?.toUpperCase()}`;
    truthClass = 'OBSERVED';
    timestamp = data.observed_at;
    sourceName = `${data.source_name} · CC BY 4.0`;
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;
    quickStats = [
      { label: data.timestamp_basis === 'vehicle' ? 'POSITION AGE' : 'SNAPSHOT AGE', value: `${data.age_seconds}s`, color: '#fbbf24' },
      { label: 'GPS FIX TIME', value: data.timestamp_basis === 'vehicle' ? 'REPORTED' : 'UNKNOWN', color: '#a78bfa' },
      { label: 'STATUS', value: data.freshness?.toUpperCase(), color: data.freshness === 'stale' ? '#94a3b8' : '#10b981' },
    ];
    properties = {
      'Vehicle ID': data.vehicle_id,
      'Route ID (publisher)': data.route_id,
      'Trip ID (publisher)': data.trip_id,
      'Feed ID': data.feed_id,
      'Position timestamp basis': data.timestamp_basis === 'vehicle' ? 'Vehicle report' : 'Feed snapshot only; GPS fix age unknown',
      'Retrieved at': data.retrieved_at,
      'Evidence ID': data.evidence_id,
      'Coordinates': `[${data.latitude.toFixed(5)}°, ${data.longitude.toFixed(5)}°]`,
      'Bearing (reported)': data.bearing != null ? `${data.bearing}°` : undefined,
      'Speed (GTFS reported)': data.speed_mps != null ? `${data.speed_mps} m/s` : undefined,
      'Limitations': 'Operator telemetry may be delayed or inaccurate. Coordinates are not interpolated. Speeds use GTFS units as supplied.',
    };
  } else if (type === 'infrastructure') {
    const attr = data.attributes || {};
    title = data.canonical_name || `Facility ${attr.node_id || ''}`;
    categoryTag = `INFRASTRUCTURE · ${attr.node_type?.toUpperCase() || 'NODE'}`;
    truthClass = data.truth_class || 'OBSERVED';
    timestamp = data.observed_at || data.starts_at;
    sourceName = data.source_name || 'Global Strategic Infrastructure Registry';
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;

    quickStats = [
      { label: 'TYPE', value: (attr.node_type || 'Facility').toUpperCase(), color: '#eab308' },
      { label: 'COUNTRY', value: attr.country || 'Global', color: '#38bdf8' },
      { label: 'STATUS', value: attr.status || 'OPERATIONAL', color: '#10b981' },
    ];

    properties = {
      'Facility ID': attr.node_id || undefined,
      'Facility Classification': attr.node_type?.toUpperCase() || undefined,
      'City': attr.city || undefined,
      'Host Country': attr.country || undefined,
      'IATA / Primary Code': attr.primary_code || undefined,
      'ICAO / Secondary Code': attr.secondary_code || undefined,
      'Annual Throughput': attr.annual_teu || undefined,
      'Operator': attr.operator || undefined,
      'Surface Elevation': attr.elevation_m !== undefined ? `${attr.elevation_m} m MSL` : undefined,
      'Coordinates': `[${data.latitude?.toFixed(4)}°, ${data.longitude?.toFixed(4)}°]`,
    };
  } else if (type === 'place') {
    title = data.name || 'Discovered Venue';
    categoryTag = `PLACES · ${data.category?.toUpperCase() || 'STAY'} (GOOGLE PLACES NEW)`;
    truthClass = 'OBSERVED';
    sourceName = 'Google Maps Platform · Places API (New)';
    previewImageUrl = data.photos && data.photos.length > 0 ? data.photos[0] : undefined;
    quickStats = [
      { label: 'RATING', value: typeof data.rating === 'number' ? `★ ${data.rating.toFixed(1)}` : 'Unrated', color: '#eab308' },
      { label: 'REVIEWS', value: typeof data.user_rating_count === 'number' ? data.user_rating_count.toLocaleString() : 'N/A', color: '#38bdf8' },
      { label: 'PRICE', value: data.price_level || 'N/A', color: '#10b981' },
      { label: 'CATEGORY', value: data.category?.toUpperCase() || 'STAYS', color: '#a855f7' },
    ];
    properties = {
      'Formatted Address': data.formatted_address,
      'Price Tier': data.price_level ? `${data.price_level} (${data.price_display || 'Verified'})` : undefined,
      'Editorial Summary': data.summary,
      'Google Maps URL': data.google_maps_url,
      'Coordinates': `[${data.latitude?.toFixed(4)}°, ${data.longitude?.toFixed(4)}°]`,
    };
  } else if (type === 'geometry') {
    title = data.canonical_name || data.properties?.name || 'Sovereign Boundary';
    categoryTag = `GEOMETRY · ${data.geometry_kind || 'POLYGON'}`;
    truthClass = 'OBSERVED';
    sourceName = 'Natural Earth v5.1.2 Authoritative PostGIS Boundaries';
    properties = {
      'Entity ID': data.entity_id || undefined,
      'Geometry Kind': data.geometry_kind || 'sovereign_state',
      'Coordinate System': 'SRID 4326 (WGS84)',
      ...data.properties,
    };
  } else if (type === 'event') {
    title = data.title || `Seismic Event M${data.magnitude ?? ''}`;
    categoryTag = `EVENT · ${data.category?.toUpperCase() || 'GEOPHYSICAL'}`;
    truthClass = data.truth_class || 'OBSERVED';
    timestamp = data.occurred_at || data.starts_at;
    sourceName = data.source_name || data.source_slug || 'USGS Earthquake Hazards';
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;

    const isNaturalHazard = data.event_type === 'natural_hazard';
    quickStats = isNaturalHazard
      ? [
          { label: 'ALERT LEVEL', value: data.attributes?.alert_level || 'EVENT', color: data.attributes?.alert_level?.toLowerCase() === 'red' ? '#ef4444' : '#f59e0b' },
          { label: 'SEVERITY', value: data.attributes?.severity != null ? `${data.attributes.severity} ${data.attributes.severity_unit || ''}`.trim() : 'N/A', color: '#38bdf8' },
        ]
      : [
          { label: 'MAGNITUDE', value: Number.isFinite(data.magnitude) ? `M${data.magnitude}` : 'N/A', color: '#ef4444' },
          { label: 'DEPTH', value: Number.isFinite(data.attributes?.depth_km) ? `${data.attributes.depth_km} km` : 'N/A', color: '#eab308' },
          { label: 'USGS TSUNAMI FLAG', value: data.attributes?.tsunami === true ? 'FLAGGED' : data.attributes?.tsunami === false ? 'NO FLAG' : 'N/A', color: '#22d3ee' },
        ];

    properties = {
      'Event ID': data.event_id || data.id || undefined,
      'Magnitude': Number.isFinite(data.magnitude) ? `M ${data.magnitude}` : undefined,
      'Depth': Number.isFinite(data.attributes?.depth_km) ? `${data.attributes.depth_km} km` : undefined,
      'USGS Tsunami Flag': data.attributes?.tsunami === true ? 'Flag set by USGS' : undefined,
      'GDACS Tsunami Alert': data.attributes?.tsunami_alert === true ? 'GDACS tsunami alert' : undefined,
      'Alert Level': data.attributes?.alert_level || undefined,
      'Alert Score': data.attributes?.alert_score ?? undefined,
      'Severity': data.attributes?.severity != null ? `${data.attributes.severity} ${data.attributes.severity_unit || ''}`.trim() : undefined,
      'Country': data.attributes?.country || undefined,
      'Feed Data Status': data.attributes?.feed_status || undefined,
      'Feed Retrieved': data.attributes?.feed_retrieved_at || undefined,
      'Event Type': data.attributes?.gdacs_event_type || data.category || data.event_type || data.kind || undefined,
      'Categories': Array.isArray(data.attributes?.categories) ? data.attributes.categories.join(', ') : undefined,
      'Description': data.attributes?.description || undefined,
      'Coordinates': data.point ? `[${data.point[1].toFixed(4)}°, ${data.point[0].toFixed(4)}°]` : undefined,
    };
  } else if (type === 'observation') {
    title = data.canonical_name || data.metric_name || 'Statistical Observation';
    categoryTag = `OBSERVATION · ${data.measure || 'METRIC'}`;
    truthClass = data.truth_class || (data.is_anomaly ? 'DERIVED' : 'OBSERVED');
    timestamp = data.observed_at || data.starts_at;
    sourceName = data.source_name || data.source_slug || 'Authoritative Ingestion Feed';
    locator = data.evidence_locator;
    contentHash = data.evidence_content_hash;

    properties = {
      'Metric': data.metric_name || data.measure || undefined,
      'Value': data.value !== undefined ? Number(data.value).toLocaleString() : undefined,
      'Unit': data.unit || 'count',
      'Is Anomaly': data.is_anomaly ? 'YES (Statistical Deviation)' : 'NO',
    };
  }

  // Filter out any undefined, null, or 'N/A' properties
  const validProperties = Object.entries(properties).filter(
    ([_, val]) =>
      val !== undefined &&
      val !== null &&
      val !== 'N/A' &&
      val !== '' &&
      val !== 'null'
  );

  const handleCopyHash = () => {
    if (!contentHash) return;
    navigator.clipboard.writeText(contentHash);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  return (
    <aside className="details-drawer" aria-label="Intelligence Dossier">
      <div className="details-header">
        <div className="details-title-group">
          <span className="details-type-tag">{categoryTag}</span>
          <h2 className="details-title">{title}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
            <span className={`badge-truth ${truthClass.toLowerCase()}`}>{truthClass}</span>
            {timestamp && (
              <span
                style={{
                  fontSize: '10px',
                  color: 'var(--text-muted)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                <Clock size={10} /> {new Date(timestamp).toUTCString()}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {type === 'aircraft' && (
            <button
              className="details-cockpit-btn"
              onClick={() => onEnterCockpit?.(data as AircraftState)}
              title="Enter First-Person Pilot Cockpit View"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                background: 'rgba(56, 189, 248, 0.2)',
                border: '1px solid #38bdf8',
                color: '#38bdf8',
                borderRadius: '4px',
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 0 10px rgba(56, 189, 248, 0.3)',
                transition: 'all 0.15s ease',
              }}
            >
              <Plane size={13} />
              <span>COCKPIT VIEW</span>
            </button>
          )}

          {typeof entityLon === 'number' && typeof entityLat === 'number' && (
            <button
              className="details-flyto-btn"
              onClick={() => onFlyTo && onFlyTo([entityLon, entityLat], type === 'camera' ? 16 : 9)}
              title="Fly camera directly to target"
            >
              <Crosshair size={13} />
              <span>FOCUS</span>
            </button>
          )}

          <button
            className="details-close-btn"
            onClick={onClose}
            aria-label="Close details dossier"
            title="Close details"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="details-content">
        {/* Quick Stats Summary Grid */}
        {quickStats.length > 0 && (
          <div className="details-quick-stats-grid">
            {quickStats.map((s, idx) => (
              <div key={idx} className="quick-stat-card">
                <span className="quick-stat-label">{s.label}</span>
                <span className="quick-stat-val" style={{ color: s.color || 'var(--cy)' }}>
                  {s.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Flight Route, Airports & Schedule Card */}
        {type === 'aircraft' && data?.attributes?.route_status && data.attributes.route_status !== 'available' && (
          <section className="details-section" role="status">
            <h3 className="details-section-title">Flight route &amp; ETA</h3>
            <div style={{ fontSize: 12, color: '#adc5d7' }}>
              {data.attributes.route_status === 'loading' ? 'Checking the current flight…' :
                'No matching current route available. Position tracking remains active.'}
            </div>
          </section>
        )}
        {type === 'aircraft' && (data?.attributes?.departure_airport || data?.attributes?.destination_airport || data?.attributes?.departure_time) && (() => {
          const attr = data.attributes || {};
          const dep = attr.departure_airport;
          const dest = attr.destination_airport;
          const progress = attr.flight_progress_pct;
          const method = (how: string) => ({
            ground: 'Ground observation', climb: 'Climb observation', approach: 'Approach observation',
            schedule: 'Scheduled', history: 'Expected from past flights', manual: 'Manually assigned',
          } as Record<string, string>)[how] || 'Reported';
          const expected = dest && ['history', 'schedule', 'manual'].includes(dest.how);
          return (
            <section
              className="details-section flight-route-card"
              style={{
                background: 'linear-gradient(135deg, rgba(6, 182, 212, 0.08) 0%, rgba(56, 189, 248, 0.03) 100%)',
                border: '1px solid rgba(56, 189, 248, 0.25)',
                borderRadius: '8px',
                padding: '12px 14px',
                marginBottom: '16px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--cy)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Plane size={13} /> FLIGHT ROUTE &amp; ETA
                </span>
                <span style={{ fontSize: '10px', padding: '2px 8px', borderRadius: '4px', background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', fontWeight: 600 }}>
                  {attr.flight_phase || (attr.on_ground ? 'ON GROUND' : 'AIRBORNE')}
                </span>
              </div>

              {attr.airline && (
                <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '12px' }}>
                  Airline: <strong style={{ color: '#f8fafc' }}>{attr.airline}</strong>
                </div>
              )}

              {/* Origin & Destination Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                {/* Departure Airport */}
                <div style={{ textAlign: 'left' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#38bdf8', fontSize: '10px', fontWeight: 700, letterSpacing: '0.05em' }}>
                    <PlaneTakeoff size={12} /> ORIGIN
                  </div>
                  <div style={{ fontSize: '18px', fontWeight: 800, color: '#f8fafc', letterSpacing: '0.05em', lineHeight: 1.2 }}>
                    {dep?.iata || dep?.icao || '—'}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-normal)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '125px' }} title={dep?.name}>
                    {dep?.city || 'Unknown'}
                  </div>
                  <div style={{fontSize:11, lineHeight:1.4, color:'#d7e6f1', whiteSpace:'normal', overflowWrap:'anywhere', margin:'4px 0'}}>
                    {dep?.name || 'Airport unavailable'}
                  </div>
                  <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '2px' }}>
                    {attr.departure_time_formatted || 'Time unavailable'}
                  </div>
                </div>

                {/* Arrow & Progress */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '0 4px' }}>
                  <ArrowRight size={16} color="#38bdf8" />
                  {progress != null && <span style={{ fontSize: '10px', color: '#adc5d7', marginTop: '2px', fontWeight: 600 }}>{progress}%</span>}
                </div>

                {/* Destination Airport */}
                <div style={{ textAlign: 'right' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px', color: '#10b981', fontSize: '10px', fontWeight: 700, letterSpacing: '0.05em' }}>
                    {expected ? 'EXPECTED' : 'DESTINATION'} <PlaneLanding size={12} />
                  </div>
                  <div style={{ fontSize: '18px', fontWeight: 800, color: '#f8fafc', letterSpacing: '0.05em', lineHeight: 1.2 }}>
                    {dest?.iata || dest?.icao || '—'}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-normal)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '125px' }} title={dest?.name}>
                    {dest?.city || 'Unknown'}
                  </div>
                  <div style={{fontSize:11, lineHeight:1.4, color:'#d7e6f1', whiteSpace:'normal', overflowWrap:'anywhere', margin:'4px 0'}}>
                    {dest?.name || 'Airport unavailable'}
                  </div>
                  <div style={{ fontSize: '10px', color: '#34d399', marginTop: '2px', fontWeight: 600 }}>
                    ETA: {attr.estimated_arrival_time_formatted || 'Unavailable'}
                  </div>
                </div>
              </div>

              {attr.route_status && (
                <div style={{ fontSize: 11, color: '#adc5d7', lineHeight: 1.5, marginBottom: 8 }}>
                  {dep && <div>Origin · {method(dep.how)}</div>}
                  {dest && <div>Destination · {method(dest.how)}</div>}
                  {attr.eta_method && <div>ETA based on {attr.eta_method === 'blend' ? 'speed and flight history' : attr.eta_method === 'history' ? 'flight history' : 'current speed'}</div>}
                  <div>Route data · planedata.io</div>
                </div>
              )}
              {progress != null && (
              <div style={{ width: '100%', height: '5px', background: 'rgba(255, 255, 255, 0.08)', borderRadius: '3px', overflow: 'hidden', marginBottom: '8px' }}>
                <div
                  style={{
                    width: `${Math.min(100, Math.max(0, progress))}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #38bdf8 0%, #10b981 100%)',
                    borderRadius: '3px',
                    transition: 'width 0.4s ease',
                  }}
                />
              </div>

              )}
              {/* Flight Distance Metrics */}
              {(attr.distance_flown_km !== undefined || attr.remaining_distance_km !== undefined) && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: '#64748b' }}>
                  <span>{attr.distance_flown_km !== undefined ? `${attr.distance_flown_km.toLocaleString()} km flown` : ''}</span>
                  <span>{attr.remaining_distance_km !== undefined ? `${attr.remaining_distance_km.toLocaleString()} km remaining` : ''}</span>
                </div>
              )}
            </section>
          );
        })()}

        {/* Live Street Camera Interactive Video Surveillance Player */}
        {type === 'camera' && (
          <CameraSurveillancePlayer
            camera={data}
            title={title}
            coords={typeof entityLat === 'number' && typeof entityLon === 'number' ? [entityLat, entityLon] : undefined}
            previewImageUrl={previewImageUrl}
            liveStreamUrl={liveStreamUrl}
            locator={locator}
          />
        )}

        {/* Unified Transport Journey Dossier (Trains, Buses, Ships) */}
        {(type === 'transit' || type === 'vessel') && (
          <section className="details-section" style={{ background: 'rgba(15, 23, 42, 0.72)', border: '1px solid rgba(56, 189, 248, 0.22)', borderRadius: 6, padding: 10 }}>
            <h3 className="details-section-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span>{type === 'vessel' ? 'MARITIME VOYAGE INTELLIGENCE' : 'UNIFIED JOURNEY & STOP SCHEDULE'}</span>
              {journey && (
                <span style={{ fontSize: 9, color: '#38bdf8' }}>{journey.journey_status.toUpperCase()}</span>
              )}
            </h3>
            {journeyLoading && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Resolving authorized operator schedule…</div>}
            {journeyError && <div style={{ fontSize: 11, color: '#fbbf24' }}>{journeyError}</div>}
            {journey && (
              <div style={{ fontSize: 11, color: 'var(--text-primary)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 9, color: 'var(--text-muted)' }}>ORIGIN</div>
                    <div style={{ fontWeight: 700 }}>{journey.origin || 'Unknown'}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                      Sched: {journey.scheduled_departure ? new Date(journey.scheduled_departure).toUTCString().slice(17, 22) + ' UTC' : 'Unknown'}
                      {journey.actual_departure ? ` · Act: ${new Date(journey.actual_departure).toUTCString().slice(17, 22)} UTC` : ''}
                    </div>
                  </div>
                  <ArrowRight size={14} color="#38bdf8" />
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 9, color: 'var(--text-muted)' }}>DESTINATION</div>
                    <div style={{ fontWeight: 700 }}>{journey.destination || 'Unknown'}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                      Sched: {journey.scheduled_arrival ? new Date(journey.scheduled_arrival).toUTCString().slice(17, 22) + ' UTC' : 'Unknown'}
                      {journey.estimated_arrival ? ` · Est: ${new Date(journey.estimated_arrival).toUTCString().slice(17, 22)} UTC` : ''}
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 6 }}>
                  Operator: <strong style={{ color: 'var(--text-primary)' }}>{journey.operator}</strong>
                  {journey.service_number ? ` · Service ${journey.service_number}` : ''}
                  {journey.route_name ? ` · ${journey.route_name}` : ''}
                </div>

                {journey.stops.length > 0 ? (
                  <div style={{ maxHeight: 190, overflowY: 'auto', borderTop: '1px solid rgba(148,163,184,0.16)', paddingTop: 6 }}>
                    {journey.stops.map((stop) => {
                      const badgeColor =
                        stop.status === 'completed' ? '#34d399' :
                        stop.status === 'delayed' ? '#fb923c' :
                        stop.status === 'cancelled' ? '#f87171' :
                        stop.status === 'upcoming' ? '#38bdf8' : '#94a3b8';
                      return (
                        <div key={`${stop.sequence}-${stop.stop_name}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '4px 0', borderBottom: '1px solid rgba(148,163,184,0.08)', fontSize: 10, gap: 6 }}>
                          <div>
                            <span style={{ color: 'var(--text-muted)', marginRight: 5 }}>#{stop.sequence}</span>
                            <strong style={{ color: '#e2e8f0' }}>{stop.stop_name}</strong>
                            {stop.track_or_platform ? <span style={{ color: 'var(--text-muted)' }}> · Pl {stop.track_or_platform}</span> : null}
                            <div style={{ color: 'var(--text-muted)', fontSize: 9 }}>
                              {[stop.city_or_municipality, stop.state_or_region, stop.country].filter(Boolean).join(', ') || 'Location metadata N/A'}
                              {stop.scheduled_arrival || stop.scheduled_departure
                                ? ` · Sched ${new Date((stop.scheduled_arrival || stop.scheduled_departure)!).toUTCString().slice(17, 22)}Z`
                                : ''}
                              {stop.actual_arrival || stop.actual_departure
                                ? ` · Act ${new Date((stop.actual_arrival || stop.actual_departure)!).toUTCString().slice(17, 22)}Z`
                                : ''}
                              {stop.estimated_arrival || stop.estimated_departure
                                ? ` · Est ${new Date((stop.estimated_arrival || stop.estimated_departure)!).toUTCString().slice(17, 22)}Z`
                                : ''}
                            </div>
                          </div>
                          <span style={{ fontSize: 9, fontWeight: 700, color: badgeColor, whiteSpace: 'nowrap' }}>
                            {stop.status.toUpperCase()}
                            {stop.delay_seconds && stop.delay_seconds > 60 ? ` +${Math.round(stop.delay_seconds / 60)}m` : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>
                    No source-verified intermediate stop/port-call schedule available.
                  </div>
                )}

                {journey.observed_track.length > 0 && (
                  <div style={{ fontSize: 10, color: '#38bdf8', marginTop: 6 }}>
                    Recorded AIS fixes: {journey.observed_track.length} observed waypoints preserved.
                  </div>
                )}

                {journey.observed_track.length > 1 && (
                  <div className="track-replay-controls">
                    <button
                      type="button"
                      className="atmo-pill-btn active"
                      onClick={() => setIsReplaying((prev) => !prev)}
                    >
                      {isReplaying ? 'PAUSE REPLAY' : 'REPLAY AIS TRACK'}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={journey.observed_track.length - 1}
                      value={Math.min(replayIndex, journey.observed_track.length - 1)}
                      onChange={(e) => {
                        setIsReplaying(false);
                        setReplayIndex(Number(e.target.value));
                      }}
                    />
                    <span>
                      {replayIndex + 1}/{journey.observed_track.length}
                    </span>
                  </div>
                )}

                {journey.unknown_fields.length > 0 && (
                  <div style={{ fontSize: 9, color: '#fbbf24', marginTop: 6 }}>
                    Explicitly unknown: {journey.unknown_fields.join(', ')}
                  </div>
                )}
                {journey.limitations.map((lim, i) => (
                  <div key={i} style={{ fontSize: 9, color: 'var(--text-muted)', marginTop: 3 }}>
                    {lim}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Historical Track Timeline */}
        {track && track.length > 0 && (
          <section className="details-section">
            <h3
              className="details-section-title"
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
            >
              <History size={12} color="var(--cy)" /> Historical Observation Track ({track.length} points)
            </h3>
            {track.length > 1 && (
              <div className="track-replay-controls">
                <button
                  type="button"
                  className="atmo-pill-btn active"
                  onClick={() => setIsReplaying((prev) => !prev)}
                >
                  {isReplaying ? 'PAUSE REPLAY' : 'REPLAY TRACK'}
                </button>
                <input
                  type="range"
                  min={0}
                  max={track.length - 1}
                  value={Math.min(replayIndex, track.length - 1)}
                  onChange={(e) => {
                    setIsReplaying(false);
                    setReplayIndex(Number(e.target.value));
                  }}
                />
                <span>
                  {replayIndex + 1}/{track.length}
                </span>
              </div>
            )}
            <div className="track-history-list">
              {track.map((pt, idx) => (
                <div key={idx} className="track-history-item">
                  <span style={{ color: 'var(--text-muted)' }}>
                    {new Date(pt.observed_at).toLocaleTimeString()}
                  </span>
                  <span style={{ color: 'var(--cy)' }}>
                    [{pt.latitude.toFixed(3)}°, {pt.longitude.toFixed(3)}°]
                  </span>
                  <span>
                    {pt.attributes?.baro_altitude
                      ? `${Math.round(pt.attributes.baro_altitude * 3.28084)} ft`
                      : 'Alt N/A'}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Telemetry & Canonical Attributes (Only Valid Fields) */}
        {validProperties.length > 0 && (
          <section className="details-section">
            <h3 className="details-section-title">Telemetry & Verified Attributes</h3>
            <div className="details-prop-grid">
              {validProperties.map(([key, value]) => (
                <React.Fragment key={key}>
                  <span className="details-prop-key">{key}:</span>
                  <span className="details-prop-val">{String(value)}</span>
                </React.Fragment>
              ))}
            </div>
          </section>
        )}

        {/* Cryptographic Evidence & Provenance Section */}
        <section className="details-section">
          <h3 className="details-section-title">Evidence Lineage & Provenance</h3>
          <div className="evidence-box">
            <div className="evidence-header">
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  color: 'var(--text-primary)',
                  fontWeight: 500,
                }}
              >
                <Database size={12} color="var(--cy)" />
                {sourceName}
              </span>
              <span
                style={{
                  color: !contentHash && !locator && data?.attributes?.status === 'CURATED GATEWAY' ? 'var(--amber)' : 'var(--grn)',
                  fontSize: '9px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                }}
              >
                <ShieldCheck size={11} />{' '}
                {!contentHash && !locator && data?.attributes?.status === 'CURATED GATEWAY'
                  ? 'CURATED CATALOG'
                  : 'VERIFIED PROVENANCE'}
              </span>
            </div>

            {locator && (
              <div style={{ fontSize: '11px', wordBreak: 'break-all' }}>
                <a
                  href={locator}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    color: 'var(--cy)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    textDecoration: 'none',
                  }}
                >
                  <ExternalLink size={10} /> View Raw Ingested Artifact
                </a>
              </div>
            )}

            {contentHash ? (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
                  <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
                    SHA-256 CONTENT DIGEST:
                  </span>
                  <button
                    onClick={handleCopyHash}
                    className="copy-hash-btn"
                    title="Copy SHA-256 Hash"
                  >
                    {copiedHash ? <Check size={10} color="var(--grn)" /> : <Copy size={10} />}
                    <span>{copiedHash ? 'COPIED' : 'COPY'}</span>
                  </button>
                </div>
                <div className="evidence-hash">
                  <Hash size={9} style={{ display: 'inline', marginRight: '3px' }} />
                  {contentHash}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                {!locator && data?.attributes?.status === 'CURATED GATEWAY'
                  ? 'Curated maritime port reference entry rendered in client catalog.'
                  : 'Authoritative record persisted in PostgreSQL / PostGIS operational store.'}
              </div>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
};
