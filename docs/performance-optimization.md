# Cesium laptop performance optimization

Baseline: `bf0f78c1371a2cf32afe4dcc1321473f6ca38a7e`, production WORLDOS.
Benchmark date: 13 December 2026. Test browser: installed Chrome, headless,
1440 Ã— 900 CSS pixels, device scale 1, normal hardware rendering. The actual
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

## Production benchmark — 13 December 2026

The isolated baseline was recorded against the previous public production build, then the same runner recorded the deployed repair. No frontend build or second headless test ran concurrently. Both runs used the installed Chrome, AMD integrated renderer, 1440 × 900 CSS viewport and the same Helsinki camera views. These are one-pass, live-network measurements including compilation/loading stalls; the catalogue and source counts vary. Adaptation lowers effective resolution under pressure and is part of the resulting behavior. This is not an RTX 3050 or 4 GB VRAM validation.

| Profile | View | Before FPS | Deployed FPS | Before GPU ms | Deployed GPU ms | Deployed scale |
|---|---|---:|---:|---:|---:|---:|
| HIGH | global | 2.5 | 12.8 | 391.9 | 63.0 | 0.910 |
| HIGH | regional | 3.4 | 16.1 | 270.7 | 38.0 | 0.730 |
| HIGH | city | 11.9 | 28.8 | 54.8 | 15.6 | 0.730 |
| MEDIUM | global | 14.6 | 16.9 | 56.2 | 38.3 | 0.819 |
| MEDIUM | regional | 11.0 | 32.6 | 77.3 | 10.8 | 0.657 |
| MEDIUM | city | 29.7 | 36.8 | 15.1 | 11.8 | 0.657 |
| LOW | global | 10.9 | 17.5 | 67.3 | 27.9 | 0.728 |
| LOW | regional | 28.2 | 40.4 | 11.7 | 7.7 | 0.656 |
| LOW | city | 31.1 | 34.0 | 14.5 | 8.1 | 0.656 |

GPU times use non-disjoint EXT_disjoint_timer_query_webgl2 samples. Root React commit counts, JavaScript execution, main-thread frame cost, p95 frame time, heap use, entity/data-source counts, primitive counts and shader counts are in `docs/benchmarks/*.json`. Root commit counts are not component render durations. Exact WebGL allocation/VRAM usage is unavailable. Texture-cache counts alone do not measure it. The Resource Timing buffer saturated in these runs, so request counts are excluded rather than reporting zero traffic; the runner now enlarges that buffer for future captures.

Chrome CPU samples still show substantial blocking in `getProgramParameter` (shader compilation/driver work). HIGH global and low-angle views can still stall; no stable 60 FPS claim is made. The JavaScript bundle warning remains (~5.5 MB uncompressed).

Production source deployment: `dpl_8jD4gqA2YzgDJp3tt5Uc8GkAmkez`, application source commit `b587621`. The public `worldos-two.vercel.app` alias is assigned and READY. The previous deployment `dpl_4RTbQiVw96NSmJNTfaYhaxR7gff7` is the rollback reference. Existing project settings and credentials were reused; no database or backend mutation was made.

## Public runtime verification

The public URL served `/assets/index-C90l9eYC.js`, matching the tested app build.
Browser checks on 13 December 2026:

| Check | Observed result |
|---|---|
| Automatic rotation | Camera longitude changes in the global view |
| Real bus selection | Screen click picked `my-rapid-penang:PLW5916` and opened transit details |
| Cursor dragging | Selected bus world coordinates remained unchanged during camera drag |
| Assistant / navigation | Existing panels opened without submitting messages or routes |
| Helsinki | 329 loaded transit records; 116 above the horizon, all Fintraffic |
| Malaysia | 212 above the horizon; only KTMB / Prasarana sources |
| Karnataka screenshot location | 329 loaded records; 0 above the horizon, depth enabled |
| Terrain / clouds | 31 terrain tiles rendered in Karnataka; volume and precipitation stages ready |
| Browser exceptions | None in preview, benchmark or production interaction checks |
| Google 3D Tiles | Initial 15-second check did not load a tileset; longer check recorded separately |

Transit API snapshots at approximately 16:15 IST (10:45 UTC):
`/transit/feeds` HTTP 200, 329 total; train filter HTTP 200, **124 trains**
(117 Fintraffic + 7 KTMB); bus filter HTTP 200, **205 buses**
(57 Rapid KL + 148 Rapid Penang). Bus feeds reported fresh; Fintraffic reported
partial, with zero stale records and no feed error in that response. Counts and
statuses change with each real provider update. Horizon counts are visibility
flags, not the number of markers inside the camera frustum.

The production backend still returns 404 for `/transit/india/status`; Indian
provider access and journey endpoints are not established by this frontend
repair. The aircraft snapshot was empty during the interaction check. The
satellite catalogue contained 1,114 derived records with stale source status.
AIS observations were unavailable; other runs returned existing sample-vessel
fallbacks, which must not be reported as real AIS tracking. The EUMETSAT image
request sometimes timed out; the observed overview cannot be claimed available
when that happens. Slow satellite imagery still displays a coarse fallback
while requests complete; this does not promise instantaneous high-resolution
imagery everywhere.

Application data, evidence history, backend scheduler, database and credentials
were not changed by this frontend deployment. Automatic rotation is preserved. Runtime evidence
and benchmark summaries are in `docs/benchmarks/`.

## Remaining provider limitations and network audit

A second public production check waited 50 seconds after selecting Google 3D.
`https://tile.googleapis.com/v1/3dtiles/root.json` returned **HTTP 403**. No
photorealistic tileset loaded. The existing key/provider authorization needs
investigation in Google Cloud; this check cannot determine the exact billing,
API entitlement or referrer restriction from the status alone. Project keys and
billing settings were not altered. Google 3D performance and visual correctness
are therefore **not verified**. Raster fallback remains visible.

Page request events (not the saturated Resource Timing buffer) recorded:
aircraft 2 requests, satellites 2, maritime 3 and transit 3 across the initial
load and camera/Google mode change. Each of these feed paths had a measured
maximum of **one concurrent request**. Context and places reached two during
scope transitions; those are separate viewport requests, not a proof that every
request path is serialized. Network errors were absent; HTTP failures were the
Google 403 and the existing India status 404. Details are in
`docs/benchmarks/production-network.json`.

GitHub synchronization remains pending because the integration returns 403 for
branch/PR creation. The user chose to have Antigravity push the local branch:
`perf/cesium-laptop-optimization` in `work/WORLDOS-perf`. Push that branch and
merge its reviewed changes into main so a future main deployment does not
replace the live repair with older code. The source-upload production deployment
has already been tested independently of GitHub synchronization.

## Phase A–F Multi-GPU Audit, 3D Buildings, Google 3D Ion Fallback & Sustained Optimization

### 1. Root Causes Confirmed in Baseline Live Production (`dpl_8jD4gqA2YzgDJp3tt5Uc8GkAmkez`)
- **Google 3D Tiles 403 & Secondary Crash:** The live Vercel build had empty `VITE_CESIUM_ION_TOKEN` and `VITE_GOOGLE_MAPS_API_KEY`. `GlobeEngine3D.tsx` assigned `GoogleMaps.defaultApiKey = ''` (which Cesium `defined('')` treated as a defined empty key rather than falling back to Ion Asset `2275207`), causing `https://tile.googleapis.com/v1/3dtiles/root.json?key=` (HTTP `403`). On rejection, `applyImageryLayers` ran a second `imageryLayers.removeAll()`, triggering `DeveloperError: This object was destroyed` in `mobile-emu`.
- **Missing OSM Buildings (`96188`):** `Ion.defaultAccessToken` was empty on production, `MEDIUM` quality disabled `enableOsmBuildings`, and later custom styling/IBL parameters (`imageBasedLightingFactor.x > 1.0`) needed strict clamping (`<= 1.0`).
- **Low-Angle Cloud & Terrain Stalls:** `volumetricCloudsStage.ts` forced grazing horizon rays up to `48` steps (overriding `MEDIUM`), fell back to `texelFetch` nearest-neighbor upscaling at horizon depth edges (causing blocky bands), and `fog.minimumBrightness` dropped as low as `0.03` at low sun angles. Rapid scene jumps under `requestRenderMode: true` also stalled terrain refinement without `tileLoadProgressEvent` pumping, while dynamic `resolutionScale` mutations reallocated GPU framebuffers mid-motion.

### 2. Implemented Fixes
- **Photorealistic 3D & Fallback (`GlobeEngine3D.tsx`, `terrainAndCitiesEngine.ts`, `osmFallbackBuildings.ts`):** Left `GoogleMaps.defaultApiKey` `undefined` when absent so `createGooglePhotorealistic3DTileset` falls back cleanly to Cesium Ion Asset `2275207`; guarded missing-token builds without issuing HTTP `403` requests; removed duplicate `applyImageryLayers` calls on `.catch()`; hid `viewer.scene.globe.show` once Google 3D `initialTilesLoaded` completes to eliminate terrain z-fighting. Enabled Cesium OSM Buildings (`96188`) on `MEDIUM`, `HIGH`, and `ULTRA` with dynamic/foveated SSE (`dynamicScreenSpaceError`, `foveatedScreenSpaceError`), `ImageBasedLighting` (`1.0, 0.75`), 128 MiB desktop VRAM budget, altitude gating (`<= 20 km`), and a bounded Overpass API footprint massing fallback (`osmFallbackBuildings.ts`) when Ion is unconfigured.
- **Atmosphere, Clouds & Frame Pacing (`volumetricCloudsStage.ts`, `atmosphereEngine.ts`, `performanceQuality.ts`):** Enforced `clamp(u_stepCount, 4, 32)`, added 2-octave shadow marching, replaced `texelFetch` fallback with smooth depth-aware bilinear compositing, lifted horizon `fog.minimumBrightness` (`0.14–0.34`), prevented FBO reallocations by keeping `resolutionScale` constant across motion pressure, removed duplicate `createWorldTerrainAsync()` calls, added `tileLoadProgressEvent` pumping, debounced `emitCameraBounds` (`220 ms`), and split `cesium`/`react`/`lucide` chunks in `vite.config.ts`.

### 3. Measured Benchmarks (`docs/benchmarks/phase-b-f-multi-gpu-summary.json`)
- **NVIDIA GeForce RTX 3050 Laptop GPU (`ANGLE Vulkan`):**
  - *60s Sustained Single-City Navigation (Manhattan + OSM Buildings `96188` HIGH):* **115.94 avg FPS**, **120.48 median FPS**, **43.86 FPS 1% low**, `8.4 ms` p95, `16.7 ms` p99, `4.04 ms` GPU render.
  - *60s Cross-Continent Stress Loop (Hyderabad -> Karnataka -> Helsinki -> KL `HIGH` + OSM Buildings):* Improved from baseline **39.25 avg / 3.46 FPS 1% low** (`1,258 ms` max stall) to **72.11 avg FPS / 21.33 FPS 1% low** (`25.0 ms` p95, `0` stalls > 100 ms; remaining `41.7–100 ms` dips occur solely on cold cross-continent `b3dm`/terrain tile arrival). Without OSM tile bursts (`after_v2` loop), the same loop measured **95.47 avg FPS / 28.62 FPS 1% low**.
- **AMD Radeon Integrated (`0x1681` D3D11, default Chromium adapter):**
  - *60s Cross-Continent Loop (`HIGH` + OSM Buildings):* Improved from **14.19 avg / 2.27 FPS 1% low** (`56.21 ms` GPU) to **49.43 avg FPS / 8.63 FPS 1% low** (`12.11 ms` GPU); `karnataka-lowangle` improved from `13.79` (`60.09 ms` GPU) to **28.42 FPS (`HIGH`) / 45.0 FPS (`MEDIUM`)**. Because integrated D3D11 still incurs ~`7.0 s` cumulative `getProgramParameter` shader compilation stalls on cold scene transitions, AMD iGPU does not reach `24 FPS 1% low` under cold multi-city streaming.
- **Emulated Mobile (`390x844`, 2x DPR, touch):** `82.91 avg FPS / 10.41 FPS 1% low` on the 60s loop, `158` Google 3D tiles loaded cleanly with **0 errors and 0 crashes**. Real physical-phone hardware testing requires an attached mobile device.
- **Production Vercel Requirement:** `https://worldos-two.vercel.app/` requires `VITE_CESIUM_ION_TOKEN` configured in Vercel Project Environment Variables for Ion World Terrain (`1`), OSM Buildings (`96188`), and Ion Google Photorealistic 3D (`2275207`) in production builds, and requires either GitHub auto-deploy from `main` or manual Vercel redeploy.
