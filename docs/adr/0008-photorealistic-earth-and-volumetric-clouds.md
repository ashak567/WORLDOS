# ADR-0008: Continuous Photorealistic 3D Earth, Volumetric Clouds & Adaptive Rendering Profiles

- **Status:** Accepted
- **Date:** 2026-12-12
- **Scope:** Frontend CesiumJS rendering (`frontend/src/cesium/*`, `GlobeEngine3D.tsx`, `HudBar.tsx`, `EntityDetailsPanel.tsx`)

## Context

WORLDOS requires photorealistic space-to-ground planetary atmosphere, volumetric cloud depth, enhanced terrain/cities, and advanced geospatial layers while remaining **100% 3D-globe-only** and preserving intelligence legibility across desktop and lower-powered GPUs.

## Decisions

1. **Continuous Altitude-Aware Scattering (`atmosphereEngine.ts`)**
   - Drive Cesium `Globe` and `SkyAtmosphere` Rayleigh/Mie coefficients, scale heights, light intensity, and distance `Fog` continuously during `preRender` based on ellipsoidal camera altitude and solar elevation.
   - Support explicit solar lighting modes (`live`, `sunrise`, `daylight`, `golden-hour`, `sunset`, `twilight`, `night`) synced to camera longitude.
2. **Georeferenced Volumetric Cloud Post-Process Pass (`volumetricCloudsStage.ts`)**
   - Implement a WebGL2-only `PostProcessStageComposite` inspired by the MIT-licensed `cesium-volumetric-clouds` technique, sampling a `128x64` canvas mask updated from live EUMETSAT IR pixels.
   - Cross-fade volumetric raymarching smoothly between `480 km` and `120 km` while keeping EUMETSAT satellite IR imagery for planetary scales, and isolating any post-process compile errors so the core globe stays intact.
3. **Terrain, Bathymetry & Non-Overlapping 3D Buildings (`terrainAndCitiesEngine.ts`)**
   - Load Cesium OSM Buildings selectively only when Ion token is configured and `basemapMode !== 'google-3d'`.
   - Support Cesium World Bathymetry on Oceanic views or explicit toggle, terrain shadows below `220 km`, and `500 m` elevation contours.
4. **Adaptive GPU Quality Profiles**
   - Provide `ULTRA`, `HIGH`, `MEDIUM`, `LOW`, and `OFF` profiles plus automatic `SwiftShader`/`llvmpipe` down-capping.
5. **Derived Intelligence Layers (`advancedIntelligenceLayers.ts`)**
   - Add `theoretical LOS horizon swath` and viewing cones to selected Earth satellites (`DERIVED` label), deterministic `2°` binned activity density heatmaps (`DERIVED`, toggled off by default), and observed-point historical replay without synthetic interpolation.

## Consequences

- Ordinary globe navigation transitions continuously from outer space through clouds to sunlit ground without separate scene switches or cockpit dependencies.
- Clear UI & schema attribution preserves WORLDOS's strict separation between `OBSERVED` measurements and `SIMULATED`/`DERIVED` visual products.
