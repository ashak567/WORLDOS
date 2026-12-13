# Cesium laptop performance optimization

Baseline: `bf0f78c1371a2cf32afe4dcc1321473f6ca38a7e`, production WORLDOS.
Benchmark date: 13 December 2026. Test browser: installed Chrome, headless,
1440 × 900 CSS pixels, device scale 1, normal hardware rendering. The actual
renderer is **ANGLE / AMD Radeon Graphics / D3D11**, not the NVIDIA RTX 3050.
These results cannot establish RTX performance or exact VRAM usage.

## Confirmed problems

- Cloud texture scale from the quality preset was ignored: the expensive volume
  pass always ran at full viewport resolution. A single scaled scene-and-cloud
  pass would blur Earth as well, so it now renders radiance/transmittance at the
  configured scale and composites against the original full-resolution scene.
- A shared effect removed every default Entity, rebuilt cameras, and recreated
  transit primitives after unrelated layer count/health updates. Boundaries also
  subscribed to the full layers array, rebuilding GeoJSON after feed metadata.
- Bootstrap, periodic refresh, and viewport requests competed for aircraft and
  maritime data. Satellite requests duplicated bootstrap immediately and polled
  the full catalogue every 15 seconds. Disabled fire layers still fetched data.
- HIGH supersampled to 125% (156% as many pixels) and used MSAA in addition to the
  WebGL context antialiasing request. Google/OSM tile memory budgets were unbounded
  by application-specific settings. Wind allocated vectors, arrays and parsed
  identical colour strings every frame.
- Wheel events set the pointer-drag flag without a corresponding pointer-up,
  preventing automatic rotation from resuming after scrolling.

## Changes

- Independent effects and stable-ID collections; batched Entity events. Picking,
  selected tracks, routes and replay cursors survive other feeds refreshing.
- Persistent aircraft, satellite, camera and transit billboard collections.
  Ground aircraft participate in reconciliation, preventing repeated duplicates.
- Clouds retain depth clipping, animated density and lighting, with depth-weighted
  upscaling. Empty/out-of-shell rays return immediately; opaque sunlight paths
  stop early. Whole composite is disabled when faded out or disabled by profile.
- One completion-based, abortable polling owner per dynamic feed, viewport bounds
  for aircraft/vessels, proper antimeridian splitting, slower global/background
  cadences, and layer/visibility gating. Regional responses merge into the client
  cache without regressing observation times or deleting offscreen backend data.
  Satellite catalogue remains complete because its API has no spatial filter and
  surface bounds do not represent visible orbital objects. Selected satellite
  updates retain the 15-second cadence; otherwise 45 seconds.
- New sessions default to MEDIUM. Saved explicit choices persist. Hysteresis
  adjusts render scale and cloud sample counts under sustained frame pressure,
  without changing the selected profile. The Earth menu shows the effective scale.
- Google tiles: 192 MiB cache + 64 MiB overflow. OSM: 96 + 32 MiB. Terrain tile
  cache: 320 desktop / 160 mobile. These are cache budgets, not total VRAM limits.
- Explicit rendering requests frames for rotation, navigation, aircraft,
  satellites, rain, wind and clouds; truly idle scenes may rest. Hidden tabs pause
  the render loop and feed polls resume on visibility. Animation is retained.
- Wind simulation updates at 20 Hz while Cesium navigation/rendering continues
  independently. Reused vectors and colour objects reduce allocation.

## Reproduce

From `frontend`, run `npm ci`, `npm run test:performance`, `npm run build`.
Run `npm run benchmark:globe` against production; set `WORLDOS_URL` for a preview
or local build and `LABEL` to distinguish outputs. The runner writes JSON,
Chrome DevTools CPU profiles and screenshots to ignored `frontend/.performance`.
It captures HIGH/MEDIUM/LOW at Helsinki global (18,000 km), regional (180 km),
and city (1.5 km), with 2.5 seconds settling and 6.5 seconds sampling per scene.
Use the same runner, hardware, scenes and browser conditions for comparison.

FPS includes loading/compilation stalls; CPU profiles expose shader compile
waits, scripting and garbage collection. Response body-read and pure JSON parsing
are recorded separately. EXT_disjoint_timer_query_webgl2 supplies GPU timings
only if available and non-disjoint. Exact browser GPU VRAM is not exposed by
WebGL; heap, texture/shader counts, tileset bytes and draw commands are proxies.
Do not compare a run performed concurrently with a frontend build as an isolated
performance experiment. Live feed sizes and third-party network latency vary.

Add `?diagnostics` to expose the Cesium FPS overlay and a developer viewer handle
in that tab only. No credentials or new source data are added by this work.

## Verification status

Local production build, TypeScript and performance regression checks pass.
Production deployment and the final runtime matrix are recorded below after
preview verification. No RTX FPS claim is made.

## Screenshot rendering defects

The production transit collection used `disableDepthTestDistance: Infinity`.
Runtime inspection at 75.84965 E, 16.92698 N, 616 m showed Malaysian bus
coordinates being projected over Karnataka through Earth. Transit now clamps
to terrain, enables depth testing, and applies a WGS84 scaled-space horizon test
independent of terrain depth availability. Regression checks cover nearby,
distant and antipodal positions. Local runtime: 309 loaded transit records,
0 shown above the Karnataka horizon; Finland and Malaysia retain their own
near-side markers. This count is a snapshot, not a claim of fresh observations.

The satellite basemap used a generic tile URL without missing-tile detection.
It now uses Cesium's ArcGIS provider with the service metadata and discard
policy so unavailable child imagery can fall back to available ancestors.
Observed IR overview imagery fades off near ground instead of being painted
across nearby land. The volumetric pass also clips analytically against Earth
when terrain depth is absent. The volume uses stable midpoint integration (no random per-pixel jitter without a temporal accumulator), and grazing rays receive extra distance-based samples to avoid salt-and-pepper noise and undersampling. Local warmed Karnataka view shows complete available terrain imagery without foreign transit markers. External imagery still needs network loading time.

The first Vercel source preview is dpl_BTmMiEJmGQgf4aKbJZLuthMHgmBi.
GitHub writes return HTTP 403 for this integration; the user will have
Antigravity push the local perf/cesium-laptop-optimization branch.
