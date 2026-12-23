// Run with Node 22.18+ from the frontend directory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFlightRoute } from '../src/aircraftRoute.ts';

const now = 1798026300;
const hex = 'c0131d';
const flight = {
  icao24: hex, status: 'active', last_seen: now - 15, callsign: 'ACA1120',
  origin: { iata: 'YXE', icao: 'CYXE', country: 'CA', lat: 52.17, lon: -106.7, how: 'climb' },
  destination: { iata: 'YYZ', icao: 'CYYZ', country: 'CA', lat: 43.67, lon: -79.6, how: 'history' },
  progress: { takeoff_at: now - 1200, takeoff_estimated: false, eta: now + 5400, eta_method: 'blend',
    total_km: 2210, remaining_km: 2001 },
};
const parse = changes => parseFlightRoute({ flight: { ...flight, ...changes } }, hex, 'aca1120 ', now);

test('matches active aircraft, airport coordinates, timing and expected destination', () => {
  const r = parse({});
  assert.equal(r.route_status, 'available');
  assert.deepEqual(r.departure_airport.coordinates, [-106.7, 52.17]);
  assert.equal(r.destination_airport.how, 'history');
  assert.equal(r.is_international, false);
  assert.equal(r.takeoff_estimated, false);
  assert.match(r.estimated_arrival_time_formatted, /in 1h 30m/);
  assert.equal(r.flight_progress_pct, 9);
});
test('rejects old legs, reassigned aircraft and stale or future observations', () => {
  for (const changes of [{ status: 'landed' }, { icao24: 'abcdef' }, { callsign: 'OTHER' },
      { last_seen: now - 301 }, { last_seen: now + 200 }]) {
    assert.deepEqual(parse(changes), { route_status: 'unavailable' });
  }
});
test('no invented destination, time or progress for a partial route', () => {
  for (const destination of [null, { ...flight.destination, lat: 100 }]) {
    const r = parse({ destination });
    assert.equal(r.departure_airport.iata, 'YXE');
    assert.equal(r.destination_airport, undefined);
    assert.equal(r.estimated_arrival_time, undefined);
    assert.equal(r.flight_progress_pct, undefined);
  }
});
test('omits expired estimates and flags estimated departure', () => {
  const r = parse({ progress: { takeoff_at: now - 100, takeoff_estimated: true, eta: now - 1 } });
  assert.match(r.departure_time_formatted, /^Est/);
  assert.equal(r.estimated_arrival_time_formatted, undefined);
  assert.equal(r.flight_progress_pct, undefined);
});
