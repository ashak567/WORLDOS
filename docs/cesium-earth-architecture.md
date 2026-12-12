# WORLDOS Photorealistic 3D Earth & CesiumJS Intelligence Architecture

## Overview

WORLDOS runs **strictly as a continuous 3D-globe application** built on **CesiumJS (`cesium@1.145.0`, Apache-2.0)**. Users navigate seamlessly through five altitude regimes (`OUTER SPACE` -> `STRATOSPHERE` -> `CLOUD LAYER` -> `LOWER ATMOSPHERE` -> `SURFACE`) without switching to a 2D map mode.

## Reference Repositories Inspected

1. **CesiumJS (`CesiumGS/cesium`) & Cesium Sandcastle (`CesiumGS/cesium-sandcastle`)**
   - `SkyAtmosphere` per-fragment Rayleigh/Mie scattering (`perFragmentAtmosphere`), `DynamicAtmosphereLightingType.SUNLIGHT`, `Simon1994PlanetaryPositions` solar elevation math, `Scene.fog` exponential distance haze, `PostProcessStageComposite`, `ElevationContour` globe material, `createOsmBuildingsAsync`, `createWorldBathymetryAsync`, and `ShadowMode.ENABLED`.
2. **3D Tiles Ecosystem (`CesiumGS/3d-tiles`, `3d-tiles-samples`, `3d-tiles-tools`, `3d-tiles-validator`)**
   - Streaming Level of Detail (`maximumScreenSpaceError`), tileset lifetime management, and selective Google Photorealistic 3D Tiles vs. Cesium OSM Buildings exclusion so overlapping 3D city meshes do not double-render.
3. **Cesium Volumetric Clouds (`tatsuya-ogawa/cesium-volumetric-clouds`, MIT License)**
   - Informed WORLDOS's WebGL2 `PostProcessStageComposite` WGS84 ellipsoid cloud-shell raymarcher (`frontend/src/cesium/volumetricCloudsStage.ts`): ray-ellipsoid inner/outer shell intersection, Cesium `depthTexture` + `czm_windowToEyeCoordinates` surface occlusion, Henyey-Greenstein solar forward scattering, multi-step solar optical depth attenuation, and half-resolution rendering (`textureScale`).

## Provenance & Epistemic Boundaries

| Visual System | Classification | Backing Source / Notice |
| :--- | :--- | :--- |
| Global EUMETSAT IR Cloud Mosaic | `OBSERVED` | EUMETSAT Multimission IR 10.8 um (`mumi:worldcloudmap_ir108`) |
| Volumetric 3D Cloud Shell Pass | `SIMULATED` | Procedural 3D FBM cloud envelope modulated by EUMETSAT IR brightness mask (`< 480 km` altitude) |
| Satellite LOS Horizon Swath & Sensor Cone | `DERIVED` | Geometric central angle computed strictly from orbital altitude (`>= 100 km`); does not represent proprietary instrument FOV |
| Global Activity Density Heatmap | `DERIVED` | Deterministic `2°` binned spatial aggregation over currently active tracked entities |
| Historical Track Replay | `OBSERVED` | Steps strictly across timestamped recorded fixes (`aircraftTrack` / `journey.observed_track`) without synthesizing intermediate points |

## Adaptive Rendering Profiles

| Profile | Resolution Scale | MSAA | Volumetric Clouds Steps | Terrain Shadows | OSM 3D Buildings |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ULTRA` | `1.5x` (`1.15x` mobile) | `4x` | `44` view / `6` light (`0.45` scale) | Enabled (`< 220 km`) | Enabled |
| `HIGH` | `1.25x` (`1.0x` mobile) | `2x` | `28` view / `4` light (`0.40` scale) | Enabled (`< 220 km`) | Enabled |
| `MEDIUM` | `1.0x` | `1x` | `16` view / `2` light (`0.32` scale) | Disabled | Disabled |
| `LOW` | `0.95x` (`0.85x` mobile) | `1x` | Disabled | Disabled | Disabled |
| `OFF` | `1.0x` | `1x` | Disabled (atmosphere lighting off) | Disabled | Disabled |

Software rasterizers (e.g. `SwiftShader` / `llvmpipe`) automatically clamp `ULTRA`/`HIGH` down to `MEDIUM` to maintain responsive frame pacing. Shaders failing in `worldos_volumetric_clouds` safely disable the post-process stage without tripping full globe fallback.

## Third-Party Attributions

- **CesiumJS** — Copyright CesiumGS Contributors (Apache License 2.0)
- **Cesium Volumetric Cloud Lab concepts** — Copyright (c) 2026 Tatsuya Ogawa (`tatsuya-ogawa/cesium-volumetric-clouds`, MIT License)
