import assert from 'node:assert/strict';
import { TARGET_AIRCRAFT_TYPES, exactAircraftAsset, resolveExactAircraftAsset } from '../src/aircraft/assetRegistry.ts';

assert.equal(TARGET_AIRCRAFT_TYPES.length, 25);
assert.equal(new Set(TARGET_AIRCRAFT_TYPES).size, 25);
const testAsset = { icaoType: 'B738', url: '/fixture.glb', scale: 1, headingOffsetDegrees: 0,
  license: 'fixture', sourceUrl: 'fixture', sourceRevision: 'fixture', qaScreenshot: 'fixture' };
const assets = { B738: testAsset };
const verified = { icao_type_designator: 'B738', icao_type_verified: true,
  icao_type_source: 'verified-aircraft-registry', icao_type_evidence_locator: 'registry:abc123' };
assert.equal(resolveExactAircraftAsset(verified, assets), testAsset);
assert.equal(resolveExactAircraftAsset({ ...verified, icao_type_designator: 'B38M' }, assets), null);
assert.equal(resolveExactAircraftAsset({ ...verified, icao_type_designator: 'B737' }, assets), null);
assert.equal(resolveExactAircraftAsset({ ...verified, icao_type_verified: false }, assets), null);
assert.equal(resolveExactAircraftAsset({ ...verified, icao_type_evidence_locator: '' }, assets), null);
assert.equal(resolveExactAircraftAsset({ ...verified, icao_type_source: '' }, assets), null);
assert.equal(resolveExactAircraftAsset({ ...verified, icao_type_designator: 'B738', callsign: 'UAL123' }, { B738: { ...testAsset, icaoType: 'B38M' } }), null);
assert.equal(exactAircraftAsset(verified), null); // no asset has passed QA
console.log('Aircraft asset identity and provenance gates passed (25 target types).');
