import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ACCEPTED_AIRCRAFT_ASSETS,
  TARGET_AIRCRAFT_TYPES,
  exactAircraftAsset,
  resolveExactAircraftAsset,
} from '../src/aircraft/assetRegistry.ts';

assert.equal(TARGET_AIRCRAFT_TYPES.length, 25);
assert.equal(new Set(TARGET_AIRCRAFT_TYPES).size, 25);

// Only audited & QA-verified A320 and B738 assets may be in ACCEPTED_AIRCRAFT_ASSETS.
const acceptedKeys = Object.keys(ACCEPTED_AIRCRAFT_ASSETS).sort();
assert.deepEqual(acceptedKeys, ['A320', 'B738']);

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const frontendPublic = path.join(repoRoot, 'frontend', 'public');

for (const code of acceptedKeys) {
  const asset = ACCEPTED_AIRCRAFT_ASSETS[code];
  assert.ok(asset, `${code} must exist in ACCEPTED_AIRCRAFT_ASSETS`);
  assert.equal(asset.icaoType, code);
  assert.equal(asset.license, 'GPL-2.0');
  assert.equal(asset.headingOffsetDegrees, -90);
  assert.ok(asset.lods?.close && asset.lods?.medium && asset.lods?.far, `${code} must define close/medium/far LODs`);
  assert.ok(asset.noticeUrl, `${code} must link GPLv2 notice`);
  assert.ok(fs.existsSync(path.join(frontendPublic, asset.noticeUrl)), `${code} NOTICE.txt missing in public/`);
  assert.ok(fs.existsSync(path.join(repoRoot, asset.qaScreenshot)), `${code} QA screenshot missing: ${asset.qaScreenshot}`);
  for (const tier of ['close', 'medium', 'far']) {
    const glbPath = path.join(frontendPublic, asset.lods[tier]);
    assert.ok(fs.existsSync(glbPath), `${code} ${tier} GLB missing: ${glbPath}`);
    assert.ok(fs.statSync(glbPath).size > 1024, `${code} ${tier} GLB unexpectedly small`);
  }
}

const verifiedA320 = {
  icao_type_designator: 'A320',
  icao_type_verified: true,
  icao_type_source: 'verified-caa-register',
  icao_type_evidence_locator: 'caa:reg:ek-yra',
};
const verifiedB738 = {
  icao_type_designator: 'B738',
  icao_type_verified: true,
  icao_type_source: 'verified-caa-register',
  icao_type_evidence_locator: 'caa:reg:ek73792',
};

assert.equal(exactAircraftAsset(verifiedA320)?.icaoType, 'A320');
assert.equal(exactAircraftAsset(verifiedB738)?.icaoType, 'B738');

// Strict anti-family-guesswork & provenance checks:
assert.equal(exactAircraftAsset({ ...verifiedB738, icao_type_designator: 'B38M' }), null);
assert.equal(exactAircraftAsset({ ...verifiedB738, icao_type_designator: 'B737' }), null);
assert.equal(exactAircraftAsset({ ...verifiedA320, icao_type_designator: 'A319' }), null);
assert.equal(exactAircraftAsset({ ...verifiedA320, icao_type_designator: 'A321' }), null);
assert.equal(exactAircraftAsset({ ...verifiedA320, icao_type_designator: 'A20N' }), null);
assert.equal(exactAircraftAsset({ ...verifiedB738, icao_type_verified: false }), null);
assert.equal(exactAircraftAsset({ ...verifiedB738, icao_type_conflict: true }), null);
assert.equal(exactAircraftAsset({ ...verifiedB738, icao_type_evidence_locator: '' }), null);
assert.equal(exactAircraftAsset({ ...verifiedB738, icao_type_source: '' }), null);
assert.equal(exactAircraftAsset(verifiedB738, 'SIMULATED'), null);

const mismatchedRegistry = {
  B738: { ...ACCEPTED_AIRCRAFT_ASSETS.B738, icaoType: 'B38M' },
};
assert.equal(resolveExactAircraftAsset(verifiedB738, mismatchedRegistry), null);

console.log('Aircraft asset identity, LOD file existence, and provenance gates passed.');
