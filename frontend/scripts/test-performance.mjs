import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = await mkdtemp(path.join(tmpdir(), 'worldos-perf-test-'));
try {
  const output = path.join(dir, 'helpers.mjs');
  await build({ stdin: { contents: `export { EntityLayers } from './src/cesium/entityLayers'; export { PerformanceQualityController } from './src/cesium/performanceQuality'; export { mergeSnapshots } from './src/useAdaptivePolling';`, resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', outfile: output });
  const { EntityLayers, PerformanceQualityController, mergeSnapshots } = await import(pathToFileURL(output));
  const sources = [];
  const viewer = { dataSources: { add: source => sources.push(source) }, scene: { requestRender() {} } };
  const layers = new EntityLayers();
  layers.sync(viewer, 'ships', true, add => { add('ship-1', { name: 'original', point: { pixelSize: 8 } }); add('ship-2', {}); });
  const picked = sources[0].entities.getById('ship-1');
  layers.sync(viewer, 'trains', true, add => add('train-1', {}));
  layers.sync(viewer, 'ships', true, add => add('ship-1', { name: 'updated', point: { pixelSize: 12 } }));
  assert.equal(sources[0].entities.getById('ship-1'), picked, 'picked object must survive refresh');
  assert.equal(picked.name, 'updated');
  assert.equal(sources[0].entities.getById('ship-2'), undefined, 'only deleted IDs are removed');
  assert.equal(sources[1].entities.values.length, 1, 'unrelated category remains intact');
  assert.equal(picked.point.pixelSize.getValue(), 12);
  layers.setShow(false); assert.ok(sources.every(source => !source.show));

  const current = [{ entity_id: 'a', observed_at: '2026-12-13T01:00:00Z' }, { entity_id: 'offscreen', observed_at: '2026-12-13T01:00:00Z' }];
  const merged = mergeSnapshots(current, [{ entity_id: 'a', observed_at: '2026-12-12T01:00:00Z' }, { entity_id: 'b', observed_at: '2026-12-13T01:01:00Z' }]);
  assert.equal(merged.find(x => x.entity_id === 'a').observed_at, current[0].observed_at, 'late response must not regress an observation');
  assert.ok(merged.some(x => x.entity_id === 'offscreen'), 'viewport queries retain offscreen records');
  assert.equal(merged.length, 3);

  globalThis.document = { hidden: false };
  const controller = new PerformanceQualityController();
  let level = 0;
  for (let n = 1; n <= 240; n++) level = controller.sample(n * 40, 40, false);
  assert.ok(level >= 1, 'sustained slow frames reduce expensive effects');
  const before = level;
  for (let n = 241; n <= 250; n++) level = controller.sample(n * 40, 16, false);
  assert.equal(level, before, 'brief fast burst cannot oscillate quality');
  controller.reset();
  assert.equal(controller.sample(1000, 1000, false), 0, 'a suspended frame cannot downgrade quality');
  const preset = { profile: 'high', resolutionScale: 1, msaaSamples: 2, maximumScreenSpaceError: 1.5, enableVolumetricClouds: true, cloudViewSteps: 24, cloudLightSteps: 3 };
  const adapted = controller.apply(preset, 2, false);
  assert.equal(adapted.profile, 'high', 'automatic adaptation must retain user preference');
  assert.equal(preset.cloudViewSteps, 24, 'controller must not mutate a preset');
  assert.ok(adapted.cloudViewSteps < 24 && adapted.cloudViewSteps >= 8);
  console.log('Performance regressions passed: persistent selection, isolated categories, deletion, viewport retention, late observations, quality hysteresis.');
} finally { await rm(dir, { recursive: true, force: true }); }
