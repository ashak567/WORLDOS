import type { AircraftState, AirportInfo } from './api';

type RouteAirport = AirportInfo & { how: string };
export type FlightRoute = Partial<AircraftState['attributes']> & {
  route_status: 'loading' | 'available' | 'unavailable';
  takeoff_estimated?: boolean;
  eta_method?: string;
};

function airport(raw: any): RouteAirport | undefined {
  if (!raw || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lon) ||
      Math.abs(raw.lat) > 90 || Math.abs(raw.lon) > 180) return;
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  const iata = text(raw.iata), icao = text(raw.icao) || text(raw.code);
  if (!iata && !icao) return;
  return { iata, icao, name: text(raw.name), city: text(raw.city), country: text(raw.country),
    latitude: raw.lat, longitude: raw.lon, coordinates: [raw.lon, raw.lat], how: text(raw.how) };
}

const normalize = (s: unknown) => typeof s === 'string' ? s.trim().toUpperCase() : '';
const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 16) + ' UTC';

export function parseFlightRoute(raw: any, hex: string, callsign: string, now: number): FlightRoute {
  const f = raw?.flight;
  const unavailable = { route_status: 'unavailable' } as const;
  // The lookup can return the aircraft's PREVIOUS flight, even after reassignment.
  if (!f || f.status !== 'active' || normalize(f.icao24) !== normalize(hex) ||
      (normalize(callsign) && normalize(f.callsign) !== normalize(callsign)) ||
      !Number.isFinite(f.last_seen) || now - f.last_seen > 300 || f.last_seen > now + 30) return unavailable;
  const dep = airport(f.origin), dest = airport(f.destination);
  const p = f.progress;
  const takeoff = p?.takeoff_at ?? f.takeoff_at;
  const eta = p?.eta ?? f.eta;
  const route: FlightRoute = {
    route_status: 'available', departure_airport: dep, destination_airport: dest,
    is_international: dep?.country && dest?.country ? dep.country !== dest.country : undefined,
    airline: typeof raw.airline?.name === 'string' ? raw.airline.name : undefined,
  };
  if (Number.isFinite(takeoff) && takeoff <= now && now - takeoff < 86400 * 2) {
    route.takeoff_estimated = p?.takeoff_estimated !== false;
    route.departure_time = new Date(takeoff * 1000).toISOString();
    route.departure_time_formatted = (route.takeoff_estimated ? 'Est. ' : '') + clock(takeoff);
  }
  if (dest && Number.isFinite(eta) && eta > now && eta - now < 86400 * 2) {
    const min = Math.ceil((eta - now) / 60);
    route.eta_method = ['speed', 'history', 'blend'].includes(p?.eta_method) ? p.eta_method : undefined;
    route.estimated_arrival_time = new Date(eta * 1000).toISOString();
    route.estimated_arrival_time_formatted = clock(eta) + ' (in ' +
      (min >= 60 ? Math.floor(min / 60) + 'h ' : '') + min % 60 + 'm)';
  }
  if (dest && Number.isFinite(p?.remaining_km) && p.remaining_km >= 0) {
    route.remaining_distance_km = p.remaining_km;
    if (dep && Number.isFinite(p.total_km) && p.total_km > 0 && p.total_km >= p.remaining_km) {
      route.flight_progress_pct = Math.round(100 * (1 - p.remaining_km / p.total_km));
    }
  }
  return dep || dest || route.departure_time ? route : unavailable;
}

// The provider supports CORS. Only the selected aircraft gets a detail request.
let retryAt = 0;
export async function fetchFlightRoute(hex: string, callsign: string, signal: AbortSignal): Promise<FlightRoute> {
  if (!/^[a-f0-9]{6}$/i.test(hex) || Date.now() < retryAt) return { route_status: 'unavailable' };
  const response = await fetch('https://planedata.io/api/flight?icao24=' + hex, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  if (response.status === 429) {
    const delay = Number(response.headers.get('Retry-After'));
    retryAt = Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 60) * 1000;
  }
  if (!response.ok) return { route_status: 'unavailable' };
  return parseFlightRoute(await response.json(), hex, callsign, Date.now() / 1000);
}
