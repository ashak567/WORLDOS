import { useWakeWord } from '../hooks/useWakeWord';
import React, { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ConversationProvider, useConversation } from '@elevenlabs/react';
import {
  Mic,
  PhoneOff,
  Send,
  Trash2,
  Volume2,
  X,
  Globe,
  MapPin,
  Calendar,
  Utensils,
  Compass,
  Star,
  Sparkles,
  Navigation,
  ExternalLink,
  CheckCircle2,
  Search,
} from 'lucide-react';
import {
  AssistantAction,
  AssistantContext,
  fetchAssistantMapContext,
  getAssistantSession,
  fetchTravelPlan,
  geocodeLocation,
  fetchAirports,
  fetchDiscoveredPlaces,
  fetchIntelligenceSearch,
  fetchSatelliteSearch,
  IntelligenceSearchResponse,
  SatelliteSearchResponse,
  TravelPlanResponse,
} from '../api';

interface AssistantPanelProps {
  isOpen: boolean;
  context: AssistantContext;
  onClose: () => void;
  onWake?: () => void;
  onAction: (action: AssistantAction) => void;
  onOpenNavigation?: (destination?: string) => void;
  onSearchStatusChange?: (status: { active: boolean; platform: string; query: string }) => void;
}

type TravelPreferences = NonNullable<AssistantContext['travel_preferences']>;
type AssistantMessage = { role: 'user' | 'ai'; message: string };
type ToolExecutionProof = {
  id: string;
  toolName: string;
  query: string;
  timestamp: string;
  source: string;
  urls: Array<{ title: string; url: string }>;
};

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function clampText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

const PREFERENCES_KEY = 'worldos-assistant-preferences-v1';
const SAFE_LAYER_IDS = new Set([
  'country-boundaries', 'population-observations', 'aircraft-states', 'maritime-vessels',
  'space-satellites', 'surveillance-cameras', 'earthquake-events', 'natural-hazards',
  'thermal-fires',
]);

function matchesKeyword(text: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(^|\\b|\\s)${escaped}(\\b|\\s|$)`, 'i');
  return regex.test(text);
}

function extractDestinationFromTravelQuery(text: string): string | null {
  const clean = text.trim().replace(/[?!.,;]+$/, '');
  const prepMatch = clean.match(/\b(?:in|to|for|around)\s+([a-zA-Z\s'-]+)$/i);
  if (prepMatch && prepMatch[1]) {
    const candidate = prepMatch[1].trim();
    const generic = new Set([
      'days', 'day', 'week', 'weeks', 'month', 'months', 'hours', 'me', 'us',
      'today', 'tomorrow', 'vacation', 'holiday', 'trip', 'travel', 'plan',
      'itinerary', 'here', 'there', 'food', 'places', 'stay', 'stays'
    ]);
    const words = candidate.toLowerCase().split(/\s+/);
    if (!words.every((w) => generic.has(w)) && candidate.length >= 2) {
      return candidate;
    }
  }
  const verbMatch = clean.match(/\b(?:visit|explore|tour)\s+([a-zA-Z\s'-]+)$/i);
  if (verbMatch && verbMatch[1]) {
    const candidate = verbMatch[1].trim();
    if (candidate.length >= 2) return candidate;
  }
  return null;
}

const POPULAR_LOCATIONS: { keywords: string[]; center: [number, number]; zoom: number; label: string }[] = [
  { keywords: ['tokyo', 'japan', 'haneda', 'narita'], center: [139.6917, 35.6895], zoom: 12, label: 'Tokyo, Japan' },
  { keywords: ['shibuya'], center: [139.7016, 35.6580], zoom: 15, label: 'Shibuya Crossing, Tokyo' },
  { keywords: ['shinjuku'], center: [139.7006, 35.6897], zoom: 15, label: 'Shinjuku, Tokyo' },
  { keywords: ['kyoto'], center: [135.7681, 35.0116], zoom: 13, label: 'Kyoto, Japan' },
  { keywords: ['osaka'], center: [135.5023, 34.6937], zoom: 13, label: 'Osaka, Japan' },
  { keywords: ['new york', 'nyc', 'manhattan', 'jfk', 'newark'], center: [-74.0060, 40.7128], zoom: 12, label: 'New York City, USA' },
  { keywords: ['times square'], center: [-73.9855, 40.7580], zoom: 16, label: 'Times Square, New York' },
  { keywords: ['london', 'heathrow', 'gatwick'], center: [-0.1278, 51.5074], zoom: 12, label: 'London, United Kingdom' },
  { keywords: ['paris', 'france', 'eiffel', 'orly', 'cdg'], center: [2.3522, 48.8566], zoom: 12, label: 'Paris, France' },
  { keywords: ['san francisco', 'sfo', 'bay area', 'silicon valley'], center: [-122.4194, 37.7749], zoom: 12, label: 'San Francisco, USA' },
  { keywords: ['los angeles', 'la', 'lax', 'hollywood'], center: [-118.2437, 34.0522], zoom: 12, label: 'Los Angeles, USA' },
  { keywords: ['chicago', 'o\'hare', 'midway'], center: [-87.6298, 41.8781], zoom: 12, label: 'Chicago, USA' },
  { keywords: ['dubai', 'dxb', 'burj'], center: [55.2708, 25.2048], zoom: 12, label: 'Dubai, UAE' },
  { keywords: ['singapore', 'changi'], center: [103.8198, 1.3521], zoom: 12, label: 'Singapore' },
  { keywords: ['hong kong', 'hkg'], center: [114.1694, 22.3193], zoom: 12, label: 'Hong Kong' },
  { keywords: ['sydney', 'australia'], center: [151.2093, -33.8688], zoom: 12, label: 'Sydney, Australia' },
  { keywords: ['delhi', 'new delhi', 'indira gandhi'], center: [77.2090, 28.6139], zoom: 12, label: 'Delhi, India' },
  { keywords: ['mumbai', 'bombay'], center: [72.8777, 19.0760], zoom: 12, label: 'Mumbai, India' },
  { keywords: ['bengaluru', 'bangalore'], center: [77.5946, 12.9716], zoom: 12, label: 'Bengaluru, India' },
  { keywords: ['seoul', 'incheon', 'korea'], center: [126.9780, 37.5665], zoom: 12, label: 'Seoul, South Korea' },
  { keywords: ['rome', 'italy', 'fiumicino'], center: [12.4964, 41.9028], zoom: 12, label: 'Rome, Italy' },
  { keywords: ['berlin', 'germany'], center: [13.4050, 52.5200], zoom: 12, label: 'Berlin, Germany' },
  { keywords: ['amsterdam', 'schiphol', 'netherlands'], center: [4.9041, 52.3676], zoom: 12, label: 'Amsterdam, Netherlands' },
  { keywords: ['cairo', 'egypt'], center: [31.2357, 30.0444], zoom: 12, label: 'Cairo, Egypt' },
  { keywords: ['bangkok', 'thailand'], center: [100.5018, 13.7563], zoom: 12, label: 'Bangkok, Thailand' },
  { keywords: ['pakistan', 'islamabad', 'lahore', 'karachi', 'rawalpindi'], center: [73.0479, 33.6844], zoom: 12, label: 'Islamabad, Pakistan' },
];

function readPreferences(): TravelPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PREFERENCES_KEY) || '{}');
    return {
      ...( ['relaxed', 'balanced', 'packed'].includes(saved.pace) ? { pace: saved.pace } : {}),
      ...(typeof saved.photo_interest === 'string' && saved.photo_interest.trim().length <= 120 && saved.photo_interest.trim()
        ? { photo_interest: saved.photo_interest.trim() } : {}),
    };
  } catch { return {}; }
}

function sanitizeAiMessageAndExecute(
  rawText: string,
  onAction: (action: AssistantAction) => void
): string {
  const isCode =
    rawText.includes('tool_code') ||
    rawText.includes('default_api.') ||
    rawText.includes('print(') ||
    rawText.includes('discover_places') ||
    rawText.includes('fly_to_location');

  if (!isCode) return rawText;

  // 1. Try parsing discover_places
  const discoverMatch = rawText.match(/discover_places\s*\(([\s\S]*?)\)/);
  if (discoverMatch) {
    const inner = discoverMatch[1];
    const catMatch = inner.match(/category\s*=\s*["']([^"']+)["']/);
    const latMatch = inner.match(/latitude\s*=\s*([-0-9.]+)/);
    const lonMatch = inner.match(/longitude\s*=\s*([-0-9.]+)/);
    const queryMatch = inner.match(/query\s*=\s*["']([\s\S]*?)["']/);

    const category = (catMatch?.[1] as any) || 'stays';
    const lat = latMatch ? parseFloat(latMatch[1]) : undefined;
    const lon = lonMatch ? parseFloat(lonMatch[1]) : undefined;
    const query = queryMatch ? queryMatch[1].replace(/[\r\n]+/g, ' ').trim() : undefined;

    if (typeof lon === 'number' && typeof lat === 'number') {
      onAction({ type: 'fly_to', center: [lon, lat], zoom: 14 });
      onAction({ type: 'discover_places', category, query, center: [lon, lat] });
    } else {
      onAction({ type: 'discover_places', category, query });
    }

    return `Roger: Locating top-rated ${query || category} in this sector...`;
  }

  // 2. Try parsing fly_to_location
  const flyMatch = rawText.match(/fly_to_location\s*\(([\s\S]*?)\)/);
  if (flyMatch) {
    const inner = flyMatch[1];
    const latMatch = inner.match(/latitude\s*=\s*([-0-9.]+)/);
    const lonMatch = inner.match(/longitude\s*=\s*([-0-9.]+)/);
    const zoomMatch = inner.match(/zoom\s*=\s*([0-9.]+)/);

    const lat = latMatch ? parseFloat(latMatch[1]) : undefined;
    const lon = lonMatch ? parseFloat(lonMatch[1]) : undefined;
    const zoom = zoomMatch ? parseFloat(zoomMatch[1]) : 13;

    if (typeof lon === 'number' && typeof lat === 'number') {
      onAction({ type: 'fly_to', center: [lon, lat], zoom });
    }
    return 'Roger: Navigating 3D camera to requested coordinates.';
  }

  // 3. Try parsing set_map_layer_visibility
  const layerMatch = rawText.match(/set_map_layer_visibility\s*\(([\s\S]*?)\)/);
  if (layerMatch) {
    const inner = layerMatch[1];
    const idMatch = inner.match(/layer_id\s*=\s*["']([^"']+)["']/);
    const visMatch = inner.match(/visible\s*=\s*(True|False|true|false)/i);
    if (idMatch) {
      const visible = visMatch ? visMatch[1].toLowerCase() === 'true' : true;
      onAction({ type: 'set_layer_visibility', layer_id: idMatch[1], visible });
      return `Roger: Updated ${idMatch[1]} layer visibility.`;
    }
  }

  return 'Roger: Mission command processed.';
}

export const AssistantPanel: React.FC<AssistantPanelProps> = (props) => (
  <ConversationProvider>
    <AssistantPanelSession {...props} />
  </ConversationProvider>
);

const AssistantPanelSession: React.FC<AssistantPanelProps> = ({
  isOpen,
  context,
  onClose,
  onWake,
  onAction,
  onOpenNavigation,
  onSearchStatusChange,
}) => {
  const agentName = import.meta.env.VITE_ASSISTANT_NAME || 'Rogers';
  const [tourStops, setTourStops] = useState<Array<{name:string;latitude:number;longitude:number}>>([]);
  const [tourIndex, setTourIndex] = useState(-1);
  const tourRef = useRef({stops:tourStops,index:tourIndex});
  tourRef.current={stops:tourStops,index:tourIndex};
  const startingRef = useRef(false);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [evidence, setEvidence] = useState<NonNullable<Awaited<ReturnType<typeof fetchAssistantMapContext>>['evidence']>>([]);
  const [isStarting, setIsStarting] = useState(false);
  const [message, setMessage] = useState('');
  const [preferences, setPreferences] = useState<TravelPreferences>(readPreferences);
  const [paceDraft, setPaceDraft] = useState<TravelPreferences['pace']>('balanced');
  const [photoDraft, setPhotoDraft] = useState('');
  const [activeTravelPlan, setActiveTravelPlan] = useState<TravelPlanResponse | null>(null);
  const [activeDayIndex, setActiveDayIndex] = useState<number>(0);
  const [loadingPlan, setLoadingPlan] = useState<boolean>(false);
  const [liveWebResults, setLiveWebResults] = useState<IntelligenceSearchResponse | null>(null);
  const [toolExecutions, setToolExecutions] = useState<ToolExecutionProof[]>([]);

  const transcriptRef = useRef<HTMLDivElement>(null);
  const contextRef = useRef(context);
  const preferencesRef = useRef(preferences);
  const onActionRef = useRef(onAction);
  const conversationRef = useRef<any>(null);
  const wakeReleaseRef = useRef<(() => Promise<void>) | null>(null);
  contextRef.current = context;
  preferencesRef.current = preferences;
  onActionRef.current = onAction;

  const recordToolExecution = useCallback(
    (toolName: string, query: string, source: string, urls: Array<{ title: string; url: string }>) => {
      const cleanedUrls = urls
        .map((item) => {
          const validUrl = safeHttpUrl(item?.url);
          return validUrl ? { title: clampText(item?.title || validUrl, 120) || validUrl, url: validUrl } : null;
        })
        .filter((item): item is { title: string; url: string } => Boolean(item))
        .slice(0, 6);
      setToolExecutions((prev) => [
        {
          id: `${toolName}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          toolName,
          query: clampText(query, 120),
          timestamp: new Date().toLocaleTimeString(),
          source: clampText(source, 80),
          urls: cleanedUrls,
        },
        ...prev.slice(0, 5),
      ]);
    },
    []
  );

  const runLiveWebSearch = useCallback(
    async (query: string, platform: string = 'auto', limit: number = 5): Promise<IntelligenceSearchResponse> => {
      setMessage(`Searching live web intelligence for "${query}"...`);
      onSearchStatusChange?.({ active: true, platform, query });
      try {
        const res = await fetchIntelligenceSearch(query, platform, limit);
        setLiveWebResults(res);
        const urls = (res.results || []).map((r) => ({ title: r.title || r.url, url: r.url }));
        recordToolExecution('search_live_web', query, `Exa / ${res.platform || platform}`, urls);
        if (urls.length > 0) {
          setMessages((prev) => [
            ...prev.slice(-29),
            {
              role: 'ai',
              message: `Live web search for "${query}" returned ${urls.length} sources:\n${res.results
                .slice(0, 3)
                .map((r) => `- ${r.title} (${r.url})`)
                .join('\n')}`,
            },
          ]);
          setMessage(`Retrieved ${urls.length} live web results with source URLs.`);
        } else {
          setMessage(`Live web search completed for "${query}" (no external hits returned).`);
        }
        return res;
      } catch (err) {
        setMessage(`Web search failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
        throw err;
      } finally {
        window.setTimeout(() => {
          onSearchStatusChange?.({ active: false, platform, query: '' });
        }, 3000);
      }
    },
    [onSearchStatusChange, recordToolExecution]
  );

  const runSatelliteLookup = useCallback(
    async (opts: {
      q?: string;
      country?: string;
      purpose?: string;
      orbit_tier?: string;
      focusFirst?: boolean;
      filterGlobe?: boolean;
      clearFilter?: boolean;
      postToChat?: boolean;
    }): Promise<SatelliteSearchResponse | null> => {
      if (opts.clearFilter) {
        onActionRef.current({ type: 'filter_satellites', clear: true });
        if (opts.postToChat) {
          setMessages((prev) => [
            ...prev.slice(-29),
            { role: 'ai', message: 'Cleared satellite filter — showing all tracked orbital assets on the globe.' },
          ]);
        }
        return null;
      }

      const label = [opts.country, opts.purpose, opts.q].filter(Boolean).join(' · ') || 'Satellites';
      setMessage(`Querying orbital catalog for "${label}"...`);
      const res = await fetchSatelliteSearch({
        q: opts.q,
        country: opts.country,
        purpose: opts.purpose,
        orbit_tier: opts.orbit_tier,
        limit: 150,
      });

      recordToolExecution('search_satellites', label, 'WORLDOS / CelesTrak SATCAT', []);

      if (opts.filterGlobe && res.satellites.length > 0) {
        onActionRef.current({
          type: 'filter_satellites',
          q: opts.q,
          country: opts.country,
          purpose: opts.purpose,
          orbit_tier: opts.orbit_tier,
          label,
          matched_norad_ids: res.satellites.map((s) => String(s.attributes?.norad_id)),
          matched_satellites: res.satellites,
        });
      }

      if (opts.focusFirst && res.satellites.length > 0) {
        const top = res.satellites[0];
        onActionRef.current({
          type: 'select_entity',
          entity_type: 'satellite',
          id: String(top.attributes?.norad_id || top.entity_id),
          name: top.canonical_name,
          coordinates: [top.longitude, top.latitude],
          satellite_data: top,
        });
      }

      if (opts.postToChat) {
        if (res.satellites.length === 0) {
          setMessages((prev) => [
            ...prev.slice(-29),
            {
              role: 'ai',
              message: `No active catalog satellites matched "${label}". Switching to live web search for details...`,
            },
          ]);
        } else {
          const preview = res.satellites
            .slice(0, 5)
            .map((s) => {
              const a = s.attributes;
              const countryTxt = a.country || a.country_code || 'Unknown';
              const opTxt = a.operator ? ` (${a.operator})` : '';
              const purposeTxt = a.mission_purpose || a.category || 'Active Payload';
              return `• ${s.canonical_name} — ${countryTxt}${opTxt} · ${purposeTxt} [${a.altitude_km?.toFixed(0) ?? '?'} km]`;
            })
            .join('\n');
          const prefix =
            opts.focusFirst
              ? `Focused ${res.satellites[0].canonical_name} on the 3D globe (${res.count} match${res.count === 1 ? '' : 'es'}):`
              : `Found ${res.count} satellite${res.count === 1 ? '' : 's'} matching "${label}"${opts.filterGlobe ? ' (filtered on globe)' : ''}:`;
          setMessages((prev) => [...prev.slice(-29), { role: 'ai', message: `${prefix}\n${preview}` }]);
          setMessage(`Matched ${res.count} satellites (${label}).`);
        }
      }
      return res;
    },
    [recordToolExecution]
  );

  const fetchPlanForDestination = useCallback(async (destName: string) => {
    setLoadingPlan(true);
    setMessage(`Retrieving live internet travel intelligence for ${destName}...`);
    onSearchStatusChange?.({ active: true, platform: 'reddit', query: `${destName} travel intelligence` });
    try {
      const plan = await fetchTravelPlan(
        destName,
        3,
        preferencesRef.current.pace || 'balanced',
        preferencesRef.current.photo_interest || ''
      );
      setActiveTravelPlan(plan);
      setActiveDayIndex(0);
      const urls = [...(plan.web_intelligence || []), ...(plan.social_intelligence || [])]
        .filter((item) => Boolean(item?.url))
        .map((item) => ({ title: item.title || item.url, url: item.url }));
      recordToolExecution('search_internet_travel_intelligence', destName, plan.source || 'WORLDOS Travel Intelligence', urls);
      if (plan.center && plan.center.length === 2) {
        onActionRef.current({ type: 'fly_to', center: plan.center, zoom: plan.zoom || 13 });
      }
      setMessages((prev) => [
        ...prev,
        {
          role: 'ai',
          message: plan.spoken_summary,
        },
      ]);
      setMessage(`Generated live internet travel plan for ${plan.destination}!`);
      setTimeout(() => {
        onSearchStatusChange?.({ active: false, platform: 'reddit', query: '' });
      }, 4000);
    } catch (err) {
      console.warn('Could not generate travel plan:', err);
      setMessage(`Travel search: ${err instanceof Error ? err.message : 'Could not fetch travel plan'}`);
      onSearchStatusChange?.({ active: false, platform: 'reddit', query: '' });
    } finally {
      setLoadingPlan(false);
    }
  }, [onSearchStatusChange, recordToolExecution]);

  const handleMessage = useCallback((item: AssistantMessage) => {
    if (!item.message.trim()) return;

    let displayMessage = item.message;
    if (item.role === 'ai') {
      displayMessage = sanitizeAiMessageAndExecute(item.message, onActionRef.current);
    }

    setMessages((current) => [...current.slice(-29), { role: item.role, message: displayMessage }]);

    // Client-side intent interpreter only runs in typed/disconnected mode.
    // While live ElevenLabs voice is connected, Rogers executes registered client tools directly
    // to prevent duplicated searches, double fly-tos, and unintended panel switches.
    if (item.role === 'user' && conversationRef.current?.status !== 'connected') {
      const lower = item.message.toLowerCase();

      // Check satellite intelligence / selection / country & purpose filter queries first
      const mentionsSatelliteDomain =
        /\b(satellites?|orbits?|isro|gsat|insat|cartosat|astrosat|irnss|navic|oceansat|resourcesat|scatsat|hysis|risat|saral|srmsat|eos-\d+|nvs-\d+|cms-\d+|nisar|directv|echostar|astra|eutelsat|intelsat|hotbird|hot bird|norad|dth)\b/i.test(
          item.message
        );
      if (mentionsSatelliteDomain) {
        onActionRef.current({ type: 'set_layer_visibility', layer_id: 'space-satellites', visible: true });

        if (/\b(all|clear|reset|show all)\b/i.test(lower) && /\bsatellites?\b/i.test(lower)) {
          void runSatelliteLookup({ clearFilter: true, postToChat: true });
          return;
        }

        const noradMatch = item.message.match(/\b(?:norad\s*(?:id|cat|#|:)?\s*)?(\d{4,6})\b/i);
        const countryDetected = /\b(india|indian|isro)\b/i.test(lower)
          ? 'India'
          : /\b(china|chinese)\b/i.test(lower)
          ? 'China'
          : /\b(russia|russian)\b/i.test(lower)
          ? 'Russia'
          : /\b(japan|japanese|jaxa)\b/i.test(lower)
          ? 'Japan'
          : /\b(usa|america|american|united states)\b/i.test(lower)
          ? 'United States'
          : /\b(uk|british|united kingdom)\b/i.test(lower)
          ? 'United Kingdom'
          : /\b(europe|european|esa)\b/i.test(lower)
          ? 'ESA'
          : undefined;

        const purposeDetected = /\b(entertainment|tv|television|dth|broadcast|cinema|media|tata\s*play|dish)\b/i.test(lower)
          ? 'entertainment'
          : /\b(weather|cyclone|meteorolog|climate)\b/i.test(lower)
          ? 'weather'
          : /\b(navigation|navic|irnss|gps|gnss)\b/i.test(lower)
          ? 'navigation'
          : /\b(earth\s*observation|imaging|mapping|cartography|radar|sar|ocean|agriculture)\b/i.test(lower)
          ? 'earth observation'
          : /\b(communication|telecom|broadband|internet)\b/i.test(lower)
          ? 'communications'
          : undefined;

        // Extract specific named satellite query (if any) when user asks about or wants to hover/click one
        const specificMatch = item.message.match(
          /\b(ISS(?:\s*\(ZARYA\))?|CSS(?:\s*\(TIANHE\))?|HST|HUBBLE|LANDSAT\s*\d*|SENTINEL[-\s]*\w+|TERRA|AQUA|CARTOSAT[-\s]*\w+|IRS-P\d+|ASTROSAT|HYSIS|OCEANSAT[-\s]*\w+|RESOURCESAT[-\s]*\w+|SCATSAT\s*\d*|SARAL|SRMSAT|GSAT[-\s]*\w+|INSAT[-\s]*\w+|IRNSS[-\s]*\w+|NVS[-\s]*\w+|CMS[-\s]*\w+|EOS[-\s]*\w+|RISAT[-\s]*\w+|EMISAT|NISAR|XPOSAT|DIRECTV[-\s]*\w+|ASTRA\s*\w+|EUTELSAT[-\s]*\w+|INTELSAT[-\s]*\w+|SES[-\s]*\d+|HOT\s*BIRD\s*\w*|THAICOM\s*\d*|ASIASAT\s*\d*)\b/i
        );
        const qVal = noradMatch?.[1] || specificMatch?.[1]?.trim() || undefined;
        const wantsFocus =
          Boolean(qVal) || /\b(select|click|hover|focus|find|track|locate|fly\s*to|zoom\s*to)\b/i.test(lower);
        const isGroupFilter = !qVal && Boolean(countryDetected || purposeDetected);

        if (qVal || countryDetected || purposeDetected) {
          void runSatelliteLookup({
            q: qVal,
            country: qVal ? undefined : countryDetected,
            purpose: qVal ? undefined : purposeDetected,
            focusFirst: wantsFocus && Boolean(qVal),
            filterGlobe: isGroupFilter || !wantsFocus,
            postToChat: true,
          })
            .then((res) => {
              if (!res || res.satellites.length === 0) {
                void runLiveWebSearch(item.message.trim(), 'auto', 5).catch(() => {});
              }
            })
            .catch(() => {
              void runLiveWebSearch(item.message.trim(), 'auto', 5).catch(() => {});
            });
          return;
        }
      }

      // Check if user is asking for a travel plan or recommendations
      const isAskingTravel =
        lower.includes('plan') ||
        lower.includes('travel') ||
        lower.includes('itinerary') ||
        lower.includes('trip') ||
        lower.includes('visit') ||
        lower.includes('famous') ||
        lower.includes('local') ||
        lower.includes('things to do') ||
        lower.includes('suggest') ||
        lower.includes('recommend');

      if (isAskingTravel) {
        let matchedCity: string | null = null;
        for (const loc of POPULAR_LOCATIONS) {
          if (loc.keywords.some((k) => matchesKeyword(lower, k))) {
            matchedCity = loc.label.split(',')[0].trim();
            break;
          }
        }
        if (!matchedCity) {
          matchedCity = extractDestinationFromTravelQuery(item.message);
        }
        if (matchedCity) {
          fetchPlanForDestination(matchedCity);
          return;
        }
      }

      // Check for world location navigation commands
      let matchedLocation = false;
      for (const loc of POPULAR_LOCATIONS) {
        if (loc.keywords.some((k) => matchesKeyword(lower, k))) {
          matchedLocation = true;
          onActionRef.current({
            type: 'fly_to',
            center: loc.center,
            zoom: loc.zoom,
          });
          setMessage(`Roger: Flying 3D camera to ${loc.label} now.`);

          if (lower.includes('flight') || lower.includes('plane') || lower.includes('aircraft')) {
            onActionRef.current({ type: 'set_layer_visibility', layer_id: 'aircraft-states', visible: true });
          }
          if (lower.includes('stay') || lower.includes('place') || lower.includes('hotel') || lower.includes('motel')) {
            onActionRef.current({ type: 'discover_places', category: 'stays', center: loc.center });
          }
          break;
        }
      }

      // Check for standalone layer toggle keywords
      let matchedLayerCommand = false;
      if (lower.includes('satellite') || lower.includes('orbit')) {
        matchedLayerCommand = true;
        onActionRef.current({ type: 'set_layer_visibility', layer_id: 'space-satellites', visible: true });
      }
      if (lower.includes('vessel') || lower.includes('ship') || lower.includes('boat') || lower.includes('maritime')) {
        matchedLayerCommand = true;
        onActionRef.current({ type: 'set_layer_visibility', layer_id: 'maritime-vessels', visible: true });
      }

      // In typed text mode (when voice isn't connected), route general web/news/research questions
      // through live web search so the user sees verified tool output and clickable URLs.
      const isLiveWebQuery =
        lower.includes('search') ||
        lower.includes('web') ||
        lower.includes('internet') ||
        lower.includes('news') ||
        lower.includes('weather') ||
        lower.includes('latest') ||
        lower.includes('what') ||
        lower.includes('who') ||
        lower.includes('why') ||
        lower.includes('how') ||
        lower.includes('?') ||
        (!matchedLocation && !matchedLayerCommand && item.message.trim().split(/\s+/).length >= 3);

      if (isLiveWebQuery && conversationRef.current?.status !== 'connected') {
        void runLiveWebSearch(item.message.trim(), 'auto', 5).catch(() => {});
      }
    }
  }, [fetchPlanForDestination, runLiveWebSearch, runSatelliteLookup]);

  const conversation = useConversation({
    onMessage: ({ message: text, role, source }) => {
      const isUser = role === 'user' || source === 'user';
      if (!isUser) {
        const isCode = text.includes('tool_code') || text.includes('default_api.') || text.includes('print(');
        if (isCode) {
          try {
            conversationRef.current?.setVolume?.({ volume: 0 });
            setTimeout(() => {
              try {
                conversationRef.current?.setVolume?.({ volume: 1 });
              } catch {}
            }, 3500);
          } catch {}
        }
      }
      handleMessage({ role: isUser ? 'user' : 'ai', message: text });
    },
    onConnect: () => {
      setMessage('Connected. Ask about the map or tell me what to show.');
    },
    onDisconnect: () => {
      setMessage((prev) =>
        /not available|Voice unavailable|snag|disconnected|failed|disabled/i.test(prev)
          ? prev
          : 'Voice session disconnected.'
      );
    },
    onError: (error) => {
      const errText = error || 'The ElevenLabs conversation hit a snag.';
      if (/not available/i.test(errText)) {
        setMessage(
          `Voice unavailable: ${errText} (ElevenLabs workspace credits/minutes may be exhausted or agent unavailable — typed queries below still work).`
        );
      } else {
        setMessage(errText);
      }
    },
    clientTools: {
      navigate_to_place: async (args: { place: string }) => {
        const query = typeof args?.place === 'string' ? args.place.trim() : '';
        if (query.length < 2) {
          return JSON.stringify({ success: false, error: 'Place name must be at least 2 characters.' });
        }
        try {
          const place = await geocodeLocation(query);
          if (!place || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) {
            return JSON.stringify({ success: false, error: 'Place not found. Ask for a more specific city, country, or landmark.' });
          }
          if (place.latitude < -90 || place.latitude > 90 || place.longitude < -180 || place.longitude > 180) {
            return JSON.stringify({ success: false, error: 'Returned coordinates were out of range.' });
          }
          onActionRef.current({ type: 'fly_to', center: [place.longitude, place.latitude], zoom: 6 });
          recordToolExecution('navigate_to_place', place.name || query, 'WORLDOS Geocoder', []);
          return JSON.stringify({ success: true, place });
        } catch (err) {
          return JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Geocoding failed' });
        }
      },
      search_flights: async (args: { origin: string; destination: string; date?: string }) => {
        const origin = typeof args?.origin === 'string' ? args.origin.trim() : '';
        const destination = typeof args?.destination === 'string' ? args.destination.trim() : '';
        if (origin.length < 2 || destination.length < 2) {
          return JSON.stringify({ error: 'Both origin and destination are required.', availability: 'unverified' });
        }
        try {
          const [origins, destinations, web] = await Promise.all([
            fetchAirports(origin, 10).catch(() => []),
            fetchAirports(destination, 10).catch(() => []),
            runLiveWebSearch(
              `flights from ${origin} to ${destination} ${args?.date ? String(args.date).trim() : 'upcoming'} airline schedule`,
              'auto',
              6
            ).catch(() => null),
          ]);
          const safeResults = (web?.results || [])
            .map((r) => ({
              title: clampText(r.title, 140),
              url: safeHttpUrl(r.url),
              snippet: clampText(r.snippet, 220),
            }))
            .filter((r) => Boolean(r.url));
          recordToolExecution(
            'search_flights',
            `${origin} -> ${destination}`,
            'WORLDOS Airport Catalog + Web Leads',
            safeResults.map((r) => ({ title: r.title, url: r.url! }))
          );
          return JSON.stringify({
            origin_airports: origins,
            destination_airports: destinations,
            search: web ? { ...web, results: safeResults } : null,
            availability: 'unverified',
            checked_at: new Date().toISOString(),
            instruction:
              'Web results are leads only, not live seat inventory or fares. Never invent flight numbers, prices, or seat availability. Ask for date and preferred departure airport if missing, and offer directions via open_airport_directions.',
          });
        } catch (e) {
          return JSON.stringify({ error: String(e), availability: 'unverified' });
        }
      },
      open_airport_directions: async (args: { airport: string }) => {
        const airportQuery = typeof args?.airport === 'string' ? args.airport.trim() : '';
        if (airportQuery.length < 2) {
          return JSON.stringify({ success: false, error: 'Airport name or code is required.' });
        }
        try {
          const place = await geocodeLocation(airportQuery);
          if (!place || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) {
            return JSON.stringify({ success: false, error: 'Airport not found.' });
          }
          const externalUrl = `https://www.google.com/maps/dir/?api=1&destination=${place.latitude.toFixed(6)},${place.longitude.toFixed(6)}`;
          onActionRef.current({ type: 'fly_to', center: [place.longitude, place.latitude], zoom: 12 });
          onOpenNavigation?.(place.name);
          recordToolExecution('open_airport_directions', place.name, 'WORLDOS Navigation Panel', [
            { title: `Google Maps Directions to ${place.name}`, url: externalUrl },
          ]);
          return JSON.stringify({
            success: true,
            destination: place.name,
            coordinates: [place.longitude, place.latitude],
            external_directions_url: externalUrl,
            route_calculated: false,
            instruction:
              'Navigation panel opened with this airport as destination. Route is NOT calculated yet — ask the user to enter a starting address or allow browser GPS location, or share external_directions_url.',
          });
        } catch (err) {
          return JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Airport lookup failed' });
        }
      },
      find_places_and_start_tour: async (args: {
        location: string;
        category?: 'scenery' | 'food' | 'stays' | 'nightlife';
        append?: boolean;
      }) => {
        const locQuery = typeof args?.location === 'string' ? args.location.trim() : '';
        if (locQuery.length < 2) {
          return JSON.stringify({ success: false, error: 'Location is required to start a tour.' });
        }
        const allowedCategories = new Set(['scenery', 'food', 'stays', 'nightlife']);
        const category = args?.category && allowedCategories.has(args.category) ? args.category : 'scenery';
        try {
          const center = await geocodeLocation(locQuery);
          if (!center || !Number.isFinite(center.latitude) || !Number.isFinite(center.longitude)) {
            return JSON.stringify({ success: false, error: 'Location not found.' });
          }
          const [places, local] = await Promise.all([
            fetchDiscoveredPlaces({ latitude: center.latitude, longitude: center.longitude, category, limit: 8 }).catch(() => []),
            runLiveWebSearch(`${locQuery} ${category} local recommendations`, 'reddit', 4).catch(() => null),
          ]);
          const verified = places
            .filter(
              (p) =>
                p.verified === true &&
                Number.isFinite(p.latitude) &&
                Number.isFinite(p.longitude) &&
                p.latitude >= -90 &&
                p.latitude <= 90 &&
                p.longitude >= -180 &&
                p.longitude <= 180
            )
            .map((p) => ({
              name: clampText(p.name, 120),
              category: p.category,
              latitude: p.latitude,
              longitude: p.longitude,
              formatted_address: clampText(p.formatted_address, 180),
              google_rating: typeof p.rating === 'number' ? p.rating : null,
              user_rating_count: typeof p.user_rating_count === 'number' ? p.user_rating_count : null,
              google_maps_url: safeHttpUrl(p.google_maps_url),
              source: 'google_places',
            }));

          const redditOpinions = (local?.results || [])
            .map((r) => ({
              title: clampText(r.title, 140),
              url: safeHttpUrl(r.url),
              snippet: clampText(r.snippet, 220),
              source: 'reddit_discussion',
            }))
            .filter((r) => Boolean(r.url));

          const newStops = verified.map((p) => ({ name: p.name, latitude: p.latitude, longitude: p.longitude }));
          const mergedStops = args?.append ? [...tourRef.current.stops, ...newStops] : newStops;
          const nextIdx = mergedStops.length
            ? args?.append && tourRef.current.index >= 0
              ? tourRef.current.index
              : 0
            : -1;
          tourRef.current = { stops: mergedStops, index: nextIdx };
          setTourStops(mergedStops);
          setTourIndex(nextIdx);
          if (newStops.length > 0 && !args?.append) {
            onActionRef.current({ type: 'fly_to', center: [newStops[0].longitude, newStops[0].latitude], zoom: 15 });
          }

          recordToolExecution(
            'find_places_and_start_tour',
            `${locQuery} (${category})`,
            verified.length > 0 ? 'Google Places Verified + Reddit' : 'Google Places Unavailable / Empty',
            redditOpinions.map((r) => ({ title: r.title, url: r.url! }))
          );

          return JSON.stringify({
            success: verified.length > 0 || redditOpinions.length > 0,
            verified_places_count: verified.length,
            google_places: verified,
            reddit_opinions: redditOpinions,
            total_tour_stops: mergedStops.length,
            instruction:
              'Keep Google ratings (google_places) strictly separate from Reddit opinions (reddit_opinions). Never assign a numeric star rating to Reddit threads. If google_places is empty, explain that verified place listings are unavailable right now and share only cited Reddit links if present. Use move_tour_stop to step through stops.',
          });
        } catch (err) {
          return JSON.stringify({ success: false, error: err instanceof Error ? err.message : 'Tour lookup failed' });
        }
      },
      move_tour_stop: async (args: { direction?: 'next' | 'previous'; stop_number?: number }) => {
        const { stops, index } = tourRef.current;
        if (!stops.length) {
          return JSON.stringify({ success: false, message: 'No active tour stops. Run find_places_and_start_tour first.', total: 0 });
        }
        let next: number;
        if (typeof args?.stop_number === 'number') {
          next = Math.trunc(args.stop_number) - 1;
        } else {
          const base = index < 0 ? 0 : index;
          next = args?.direction === 'previous' ? base - 1 : base + 1;
        }
        if (!Number.isInteger(next) || next < 0 || next >= stops.length) {
          return JSON.stringify({ success: false, message: 'No stop at that position', current_index: index + 1, total: stops.length });
        }
        const stop = stops[next];
        tourRef.current = { stops, index: next };
        setTourIndex(next);
        onActionRef.current({ type: 'fly_to', center: [stop.longitude, stop.latitude], zoom: 15 });
        return JSON.stringify({ success: true, stop_number: next + 1, total: stops.length, stop });
      },
      get_worldos_map_context: async () => {
        setEvidence([]);
        try {
          const data = await fetchAssistantMapContext({
            ...contextRef.current,
            ...(Object.keys(preferencesRef.current).length ? { travel_preferences: preferencesRef.current } : {}),
          });
          setEvidence(data.evidence || []);
          const intelUrls: Array<{ title: string; url: string }> = [
            ...((data as any).travel_intelligence?.web_intelligence || []),
            ...((data as any).travel_intelligence?.social_intelligence || []),
          ]
            .filter((item: any) => Boolean(item?.url))
            .map((item: any) => ({ title: item.title || item.url, url: item.url }));
          recordToolExecution(
            'get_worldos_map_context',
            (data as any).travel_intelligence?.destination || 'Current Viewport',
            'WORLDOS Map Context + Live Travel Intel',
            intelUrls
          );
          return JSON.stringify(data);
        } catch (error) {
          return JSON.stringify({ error: error instanceof Error ? error.message : 'Map context unavailable' });
        }
      },
      set_map_layer_visibility: async (args: { layer_id: string; visible: boolean }) => {
        if (!SAFE_LAYER_IDS.has(args.layer_id) || typeof args.visible !== 'boolean') {
          return JSON.stringify({ success: false, message: 'That map layer action is not allowed.' });
        }
        onActionRef.current({ type: 'set_layer_visibility', layer_id: args.layer_id, visible: args.visible });
        return JSON.stringify({ success: true, message: `${args.layer_id} is now ${args.visible ? 'visible' : 'hidden'}.` });
      },
      fly_to_location: async (args: { longitude: number; latitude: number; zoom?: number }) => {
        if (!Number.isFinite(args.longitude) || !Number.isFinite(args.latitude)) {
          return JSON.stringify({ success: false, message: 'Invalid coordinates' });
        }
        if (args.longitude < -180 || args.longitude > 180 || args.latitude < -90 || args.latitude > 90) {
          return JSON.stringify({ success: false, message: 'Coordinates out of bounds [-180, 180], [-90, 90]' });
        }
        const zoom = typeof args.zoom === 'number' && args.zoom >= 1 && args.zoom <= 20 ? args.zoom : 12;
        onActionRef.current({
          type: 'fly_to',
          center: [args.longitude, args.latitude],
          zoom,
        });
        return JSON.stringify({
          success: true,
          message: `Navigated map to [${args.longitude.toFixed(4)}, ${args.latitude.toFixed(4)}] at zoom ${zoom}.`,
        });
      },
      select_entity: async (args: {
        entity_type: 'aircraft' | 'satellite' | 'vessel' | 'event' | 'hazard' | 'camera';
        id: string;
        name?: string;
        longitude?: number;
        latitude?: number;
      }) => {
        if (!args.id || !args.entity_type) {
          return JSON.stringify({ success: false, message: 'Missing entity_type or id' });
        }
        const coords: [number, number] | undefined =
          typeof args.longitude === 'number' && typeof args.latitude === 'number'
            ? [args.longitude, args.latitude]
            : undefined;

        onActionRef.current({
          type: 'select_entity',
          entity_type: args.entity_type,
          id: String(args.id),
          name: args.name,
          coordinates: coords,
        });
        return JSON.stringify({
          success: true,
          message: `Selected ${args.entity_type} '${args.name || args.id}' and opened detailed dossier drawer.`,
        });
      },
      discover_places: async (args: {
        category?: 'stays' | 'food' | 'scenery' | 'nightlife';
        query?: string;
        longitude?: number;
        latitude?: number;
      }) => {
        const coords: [number, number] | undefined =
          typeof args.longitude === 'number' && typeof args.latitude === 'number'
            ? [args.longitude, args.latitude]
            : undefined;

        onActionRef.current({
          type: 'discover_places',
          category: args.category,
          query: args.query,
          center: coords,
        });
        return JSON.stringify({
          success: true,
          message: `Opened places & stays discovery deck for ${args.category || 'stays'} recommendations.`,
        });
      },
      search_internet_travel_intelligence: async (args: { location: string; query?: string }) => {
        try {
          const plan = await fetchTravelPlan(
            args.location,
            3,
            preferencesRef.current.pace || 'balanced',
            preferencesRef.current.photo_interest || ''
          );
          setActiveTravelPlan(plan);
          setActiveDayIndex(0);
          const sourceUrls = [...(plan.web_intelligence || []), ...(plan.social_intelligence || [])]
            .filter((item) => Boolean(item?.url))
            .map((item) => ({ title: item.title || item.url, url: item.url }));
          recordToolExecution(
            'search_internet_travel_intelligence',
            args.location,
            plan.source || 'WORLDOS Travel Intelligence',
            sourceUrls
          );
          if (plan.center && plan.center.length === 2) {
            onActionRef.current({ type: 'fly_to', center: plan.center, zoom: plan.zoom || 13 });
          }
          return JSON.stringify({
            status: 'success',
            destination: plan.destination,
            summary: plan.summary,
            spoken_summary: plan.spoken_summary,
            days: plan.days,
            famous_attractions: plan.famous_attractions,
            local_food_recommendations: plan.local_food_recommendations,
            pro_tips: plan.pro_tips,
            web_intelligence: plan.web_intelligence || [],
            social_intelligence: plan.social_intelligence || [],
            source: plan.source,
            source_urls: sourceUrls.map((item) => item.url),
            instruction: 'Present this concrete travel plan and cite the verified source URLs directly. Do NOT ask more questions.',
          });
        } catch (err) {
          return JSON.stringify({ error: err instanceof Error ? err.message : 'Travel search failed' });
        }
      },
      create_travel_itinerary: async (args: { destination: string; days?: number; pace?: string }) => {
        try {
          const plan = await fetchTravelPlan(
            args.destination,
            args.days || 3,
            args.pace || preferencesRef.current.pace || 'balanced',
            preferencesRef.current.photo_interest || ''
          );
          setActiveTravelPlan(plan);
          setActiveDayIndex(0);
          const sourceUrls = [...(plan.web_intelligence || []), ...(plan.social_intelligence || [])]
            .filter((item) => Boolean(item?.url))
            .map((item) => ({ title: item.title || item.url, url: item.url }));
          recordToolExecution(
            'create_travel_itinerary',
            args.destination,
            plan.source || 'WORLDOS Travel Intelligence',
            sourceUrls
          );
          if (plan.center && plan.center.length === 2) {
            onActionRef.current({ type: 'fly_to', center: plan.center, zoom: plan.zoom || 13 });
          }
          return JSON.stringify({
            success: true,
            spoken_summary: plan.spoken_summary,
            source: plan.source,
            source_urls: sourceUrls.map((item) => item.url),
            plan,
          });
        } catch (err) {
          return JSON.stringify({ error: err instanceof Error ? err.message : 'Itinerary creation failed' });
        }
      },
      search_satellites: async (args: {
        query?: string;
        country?: string;
        purpose?: string;
        orbit_tier?: string;
        focus_first?: boolean;
        filter_globe?: boolean;
        clear_filter?: boolean;
      }) => {
        try {
          if (args?.clear_filter) {
            await runSatelliteLookup({ clearFilter: true });
            return JSON.stringify({
              success: true,
              message: 'Cleared active satellite filter on the globe; showing all satellites.',
            });
          }
          const res = await runSatelliteLookup({
            q: args?.query?.trim() || undefined,
            country: args?.country?.trim() || undefined,
            purpose: args?.purpose?.trim() || undefined,
            orbit_tier: args?.orbit_tier?.trim() || undefined,
            focusFirst: Boolean(args?.focus_first),
            filterGlobe: args?.filter_globe !== false,
          });
          if (!res || res.satellites.length === 0) {
            return JSON.stringify({
              success: false,
              count: 0,
              message: 'No satellites matched those filters in the active catalog.',
            });
          }
          return JSON.stringify({
            success: true,
            count: res.count,
            total_catalog: res.total_catalog,
            filtered_on_globe: args?.filter_globe !== false,
            focused_first: Boolean(args?.focus_first),
            satellites: res.satellites.slice(0, 15).map((s) => ({
              norad_id: s.attributes.norad_id,
              name: s.canonical_name,
              country: s.attributes.country || s.attributes.country_code || 'Unknown',
              country_code: s.attributes.country_code,
              operator: s.attributes.operator,
              category: s.attributes.category,
              mission_purpose: s.attributes.mission_purpose,
              ops_status: s.attributes.ops_status,
              launch_date: s.attributes.launch_date,
              altitude_km: s.attributes.altitude_km,
              latitude: s.latitude,
              longitude: s.longitude,
            })),
          });
        } catch (err) {
          return JSON.stringify({
            success: false,
            error: err instanceof Error ? err.message : 'Satellite search failed',
          });
        }
      },
      search_live_web: async (args: { query: string; platform?: string; limit?: number }) => {
        if (!args?.query?.trim()) {
          return JSON.stringify({ error: 'Search query is required' });
        }
        try {
          const res = await runLiveWebSearch(args.query.trim(), args.platform || 'auto', args.limit || 5);
          return JSON.stringify({
            status: res.status,
            query: res.query,
            platform: res.platform,
            count: res.count,
            results: res.results,
            source_urls: (res.results || []).map((r) => r.url).filter(Boolean),
          });
        } catch (err) {
          return JSON.stringify({ error: err instanceof Error ? err.message : 'Live web search failed' });
        }
      },
    },
  });
  conversationRef.current = conversation;

  // Preserve messages and evidence across panel open/close so the user doesn't lose context
  useEffect(() => {
    if (!isOpen) {
      setQuestion('');
    }
  }, [isOpen]);

  // Auto-scroll transcript on new messages
  useEffect(() => {
    if (transcriptRef.current) {
      transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
    }
  }, [messages]);

  const startConversation = async () => {
    if (startingRef.current || conversation.status === 'connected' || conversation.status === 'connecting') return;
    startingRef.current = true;
    setIsStarting(true);
    setMessage('Connecting to your WORLDOS assistant…');
    try {
      await wakeReleaseRef.current?.();
      const session = await getAssistantSession();
      if (session.signedUrl) {
        conversation.startSession({ signedUrl: session.signedUrl });
      } else if (session.conversationToken) {
        conversation.startSession({ conversationToken: session.conversationToken });
      } else {
        throw new Error('No valid session credentials received from server');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not connect to ElevenLabs.');
    } finally {
      startingRef.current = false;
      setIsStarting(false);
    }
  };

  const wake = useWakeWord(
    agentName,
    isStarting || conversation.status === 'connected' || conversation.status === 'connecting',
    () => {
      onWake?.();
      void startConversation();
    }
  );
  wakeReleaseRef.current = wake.releaseMicrophone;

  const sendQuestion = (event: FormEvent) => {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    handleMessage({ role: 'user', message: text });
    if (conversation.status === 'connected') {
      conversation.sendUserMessage(text);
    }
    setQuestion('');
  };

  const savePreferences = (event: FormEvent) => {
    event.preventDefault();
    const next = { ...(paceDraft ? { pace: paceDraft } : {}), ...(photoDraft.trim() ? { photo_interest: photoDraft.trim().slice(0, 120) } : {}) };
    if (!Object.keys(next).length) return;
    const summary = [next.pace && `Pace: ${next.pace}`, next.photo_interest && `Photo interests: ${next.photo_interest}`].filter(Boolean).join('\n');
    if (!window.confirm(`Save these preferences on this device?\n\n${summary}`)) return;
    try {
      window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next));
      setPreferences(next);
      setMessage('Preferences saved on this device.');
    } catch { setMessage('This browser could not save preferences.'); }
  };

  const removePreference = (key: keyof TravelPreferences) => {
    const next = { ...preferences };
    delete next[key];
    try {
      if (Object.keys(next).length) window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(PREFERENCES_KEY);
      setPreferences(next);
    } catch { setMessage('This browser could not update preferences.'); }
  };

  if (!isOpen) return (wake.enabled || conversation.status !== 'disconnected') ? (
    <div className="assistant-background-status" role="status">
      <button onClick={onWake}>{agentName}: {conversation.status === 'connected' ? 'Voice active' : wake.status}</button>
      <button onClick={() => {wake.setEnabled(false);void conversation.endSession();}}>Stop microphone</button>
    </div>
  ) : null;

  return (
    <section className="assistant-panel" aria-label="WORLDOS assistant" aria-modal="false">
      <header className="assistant-panel-header">
        <div>
          <strong>WORLDOS ASSISTANT</strong>
          <span>{conversation.status === 'connected' ? (conversation.isSpeaking ? 'Speaking' : 'Listening') : 'ElevenLabs intelligence · voice'}</span>
        </div>
        <button className="assistant-icon-button" type="button" onClick={onClose} aria-label="Close assistant"><X size={16} /></button>
      </header>

      <div className="assistant-panel-body">
        <p className="assistant-privacy-note">ElevenLabs processes your voice and chat. WORLDOS shares a small, sourced slice of the current map and any saved travel preferences only when the assistant asks for it.</p>
        <details className="assistant-preferences">
          <summary>Optional travel preferences</summary>
          {Object.entries(preferences).map(([key, value]) => (
            <div className="assistant-preference-item" key={key}>
              <span>{key === 'pace' ? `Pace: ${value}` : `Photo interests: ${value}`}</span>
              <button type="button" onClick={() => removePreference(key as keyof TravelPreferences)}>Remove</button>
            </div>
          ))}
          <form onSubmit={savePreferences}>
            <label htmlFor="assistant-pace">Travel pace</label>
            <select id="assistant-pace" value={paceDraft || ''} onChange={(event) => setPaceDraft((event.target.value || undefined) as TravelPreferences['pace'])}>
              <option value="">Not set</option><option value="relaxed">Relaxed</option><option value="balanced">Balanced</option><option value="packed">Packed</option>
            </select>
            <label htmlFor="assistant-photo-interest">Photo interests (up to 120 characters)</label>
            <input id="assistant-photo-interest" maxLength={120} value={photoDraft} onChange={(event) => setPhotoDraft(event.target.value)} placeholder="e.g. architecture, coastlines" />
            <button className="assistant-control-button" type="submit" disabled={!paceDraft && !photoDraft.trim()}>Review and save</button>
          </form>
        </details>

        {/* Quick Travel Destination Pills */}
        <div className="assistant-quick-travel-bar">
          <div className="assistant-quick-travel-header">
            <Globe size={11} color="var(--cy)" />
            <span>INTERNET TRAVEL INTELLIGENCE</span>
          </div>
          <div className="assistant-quick-travel-pills">
            {['Tokyo', 'Paris', 'Kyoto', 'New York', 'Rome', 'London', 'Dubai'].map((city) => (
              <button
                key={city}
                type="button"
                className="assistant-quick-travel-pill"
                onClick={() => fetchPlanForDestination(city)}
                disabled={loadingPlan}
              >
                {city}
              </button>
            ))}
          </div>
        </div>

        {/* Live Internet Travel Plan Deck */}
        {activeTravelPlan && (
          <div className="assistant-travel-plan-deck">
            <div className="assistant-plan-header">
              <div className="assistant-plan-title-block">
                <span className="assistant-plan-badge">LIVE INTERNET PLAN</span>
                <h4>{activeTravelPlan.destination}</h4>
                <span className="assistant-plan-source">Google Places & Wikipedia Live</span>
              </div>
              <button
                type="button"
                className="assistant-plan-close-btn"
                onClick={() => setActiveTravelPlan(null)}
                title="Hide Travel Plan"
              >
                <X size={12} />
              </button>
            </div>

            <p className="assistant-plan-summary">{activeTravelPlan.summary}</p>

            {/* Day Selector Tabs */}
            <div className="assistant-plan-tabs">
              {activeTravelPlan.days.map((day, idx) => (
                <button
                  key={day.day_number}
                  type="button"
                  className={`assistant-plan-tab ${activeDayIndex === idx ? 'active' : ''}`}
                  onClick={() => setActiveDayIndex(idx)}
                >
                  Day {day.day_number}
                </button>
              ))}
            </div>

            {/* Day Activities */}
            {activeTravelPlan.days[activeDayIndex] && (
              <div className="assistant-plan-day-content">
                <div className="assistant-plan-day-theme">
                  <Calendar size={11} color="var(--cy)" />
                  <span>{activeTravelPlan.days[activeDayIndex].theme}</span>
                </div>

                <div className="assistant-plan-activities">
                  {activeTravelPlan.days[activeDayIndex].activities.map((act, i) => (
                    <div className="assistant-plan-activity-item" key={i}>
                      <div className="assistant-act-header">
                        <span className="assistant-act-time">{act.time_of_day}</span>
                        {typeof act.rating === 'number' && (
                          <span className="assistant-act-rating">★ {act.rating.toFixed(1)}</span>
                        )}
                      </div>
                      <strong className="assistant-act-title">{act.title}</strong>
                      <p className="assistant-act-desc">{act.description}</p>
                      {typeof act.lat === 'number' && typeof act.lon === 'number' && (
                        <button
                          type="button"
                          className="assistant-act-fly-btn"
                          onClick={() => onActionRef.current({ type: 'fly_to', center: [act.lon, act.lat], zoom: 15 })}
                        >
                          <MapPin size={10} /> Fly to Location
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Authentic Local Food Highlights */}
            {activeTravelPlan.local_food_recommendations && activeTravelPlan.local_food_recommendations.length > 0 && (
              <div className="assistant-plan-food-section">
                <div className="assistant-plan-section-title">
                  <Utensils size={11} color="var(--gold)" />
                  <span>AUTHENTIC LOCAL SPECIALTIES</span>
                </div>
                <div className="assistant-plan-food-list">
                  {activeTravelPlan.local_food_recommendations.slice(0, 3).map((food, idx) => (
                    <div className="assistant-plan-food-item" key={idx}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: '11px', color: 'var(--text-primary)' }}>{food.name}</strong>
                        {food.rating && <span style={{ color: 'var(--gold)', fontSize: '10px' }}>★ {food.rating.toFixed(1)}</span>}
                      </div>
                      <p style={{ margin: '2px 0 0 0', fontSize: '10px', color: 'var(--text-secondary)' }}>{food.summary}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Reddit Community Intelligence */}
            {activeTravelPlan.social_intelligence && activeTravelPlan.social_intelligence.length > 0 && (
              <div className="assistant-plan-food-section" style={{ borderLeft: '2px solid #f97316' }}>
                <div className="assistant-plan-section-title">
                  <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: '#f97316', marginRight: '4px' }} />
                  <span style={{ color: '#fb923c' }}>REDDIT COMMUNITY INTEL</span>
                </div>
                <div className="assistant-plan-food-list">
                  {activeTravelPlan.social_intelligence.slice(0, 3).map((social, idx) => (
                    <a
                      key={idx}
                      href={social.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="assistant-plan-food-item"
                      style={{ textDecoration: 'none', display: 'block' }}
                    >
                      <strong style={{ fontSize: '11px', color: '#fed7aa', display: 'block' }}>{social.title}</strong>
                      {social.snippet && (
                        <p style={{ margin: '2px 0 0 0', fontSize: '10px', color: '#94a3b8' }}>
                          {social.snippet}
                        </p>
                      )}
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Explore Buttons */}
            <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
              <button
                type="button"
                className="assistant-plan-explore-btn"
                style={{ flex: 1 }}
                onClick={() => onActionRef.current({ type: 'discover_places', category: 'stays', center: activeTravelPlan.center })}
              >
                <Compass size={12} /> Stays &amp; Sights
              </button>
              <button
                type="button"
                className="assistant-plan-explore-btn"
                style={{ flex: 1, borderColor: 'var(--cy)', color: 'var(--cy)' }}
                onClick={() => {
                  if (onOpenNavigation) {
                    onOpenNavigation(activeTravelPlan.destination);
                  }
                }}
              >
                <Navigation size={12} /> Routes &amp; Flights
              </button>
            </div>
          </div>
        )}

        {liveWebResults && liveWebResults.results.length > 0 && (
          <div className="assistant-web-results" data-testid="assistant-live-web-results">
            <div className="assistant-tool-proof-header">
              <span><Search size={11} style={{ display: 'inline', marginRight: 4, verticalAlign: 'middle' }} />LIVE WEB RESULTS: {liveWebResults.query}</span>
              <span>{liveWebResults.count} hits</span>
            </div>
            {liveWebResults.results.slice(0, 5).map((item, idx) => (
              <div className="assistant-tool-proof-item" key={`${item.url}-${idx}`}>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="assistant-tool-url-link"
                >
                  <ExternalLink size={10} />
                  <span>{item.title || item.url}</span>
                </a>
                {item.snippet && (
                  <p style={{ margin: '2px 0 0 0', fontSize: '10px', color: '#94a3b8' }}>
                    {item.snippet.length > 180 ? `${item.snippet.slice(0, 180)}…` : item.snippet}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {toolExecutions.length > 0 && (
          <div className="assistant-tool-proof" data-testid="assistant-tool-proof">
            <div className="assistant-tool-proof-header">
              <span><CheckCircle2 size={11} style={{ display: 'inline', marginRight: 4, verticalAlign: 'middle' }} />VERIFIED LIVE TOOL CALLS</span>
              <span>{toolExecutions.length} recent</span>
            </div>
            {toolExecutions.map((proof) => (
              <div className="assistant-tool-proof-item" key={proof.id}>
                <div>
                  <strong>{proof.toolName}</strong> · {proof.query} · <time>{proof.timestamp}</time>
                </div>
                <div style={{ fontSize: '10px', color: '#94a3b8' }}>{proof.source}</div>
                {proof.urls.length > 0 && (
                  <div className="assistant-tool-urls">
                    {proof.urls.map((link, idx) => (
                      <a
                        key={`${proof.id}-url-${idx}`}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="assistant-tool-url-link"
                      >
                        <ExternalLink size={9} />
                        <span>{link.url}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="assistant-transcript-section">
          <div className="assistant-transcript-bar">
            <span className="assistant-transcript-title">TRANSCRIPT</span>
            {(messages.length > 0 || toolExecutions.length > 0 || liveWebResults) && (
              <button
                className="assistant-clear-button"
                type="button"
                onClick={() => {
                  setMessages([]);
                  setToolExecutions([]);
                  setLiveWebResults(null);
                }}
                title="Clear transcript history"
              >
                <Trash2 size={12} /> Clear
              </button>
            )}
          </div>
          <div className="assistant-transcript" aria-live="polite" ref={transcriptRef}>
            {messages.length === 0 ? (
              <p className="assistant-transcript-empty">
                No conversation yet. Connect below or ask a question to start.
              </p>
            ) : (
              messages.map((item, index) => (
                <div className={`assistant-message ${item.role}`} key={`${index}-${item.message.slice(0, 20)}`}>
                  <span className="assistant-sender">{item.role === 'ai' ? 'WORLDOS' : 'You'}</span>
                  <p className="assistant-text">{item.message}</p>
                </div>
              ))
            )}
          </div>
        </div>

        {evidence.length > 0 && (
          <div className="assistant-evidence">
            <strong>Map sources shared with the assistant</strong>
            {evidence.map((item) => (
              <div className="assistant-evidence-item" key={item.evidence_id}>
                <span>{item.source_name}</span>
                <time dateTime={item.retrieved_at}>{new Date(item.retrieved_at).toLocaleString()}</time>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={sendQuestion}>
          <label htmlFor="assistant-question">Ask by text</label>
          <textarea
            id="assistant-question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={2}
            maxLength={1200}
            placeholder="Ask for a travel plan (e.g. Plan a 3-day trip to Tokyo), or speak aloud..."
          />
          <div className="assistant-controls">
            {conversation.status === 'connected' ? (
              <>
                <button className="assistant-control-button" type="button" onClick={() => conversation.setMuted(!conversation.isMuted)}><Mic size={14} /> {conversation.isMuted ? 'Unmute' : 'Mute'}</button>
                <button className="assistant-control-button" type="button" onClick={() => void conversation.endSession()}><PhoneOff size={14} /> End voice</button>
                <button className="assistant-control-button primary" type="submit" disabled={!question.trim()}><Send size={14} /> Send</button>
              </>
            ) : (
              <>
                <button className="assistant-control-button primary" type="button" onClick={() => void startConversation()} disabled={isStarting || conversation.status === 'connecting'}><Mic size={14} /> {isStarting || conversation.status === 'connecting' ? 'Connecting…' : 'Start voice'}</button>
                <button className="assistant-control-button" type="submit" disabled={!question.trim()}><Send size={14} /> Send Text</button>
              </>
            )}
            <span><Volume2 size={14} /> {conversation.status}</span>
          </div>
        </form>
        <div className="assistant-wake-controls">
          <button type="button" className="assistant-control-button" disabled={!wake.supported}
            onClick={() => wake.setEnabled(!wake.enabled)}>
            {wake.enabled ? 'Disable wake word' : `Enable “Hey ${agentName}”`}
          </button>
          <small>{wake.supported ? (wake.enabled ? wake.status : 'Opt in to microphone listening while this page is visible. Your browser may use its speech service.') : 'Wake words are unavailable in this browser. Use Start voice.'}</small>
        </div>
        {tourStops.length > 0 && <div className="assistant-tour-controls">
          <strong>Stop {tourIndex+1} of {tourStops.length}: {tourStops[tourIndex]?.name}</strong>
          {(['previous','next'] as const).map(direction => {
            const index=tourIndex+(direction==='next'?1:-1);
            return <button type="button" key={direction} disabled={index<0||index>=tourStops.length} onClick={()=>{
              tourRef.current={stops:tourStops,index};
              setTourIndex(index); const stop=tourStops[index];
              onActionRef.current({type:'fly_to',center:[stop.longitude,stop.latitude],zoom:15});
            }}>{direction==='next'?'Next stop':'Previous stop'}</button>;
          })}
          <button type="button" onClick={()=>{tourRef.current={stops:[],index:-1};setTourStops([]);setTourIndex(-1);}}>Clear stops</button>
        </div>}
        <div className="assistant-status" aria-live="polite">{message}</div>
      </div>
    </section>
  );
};
