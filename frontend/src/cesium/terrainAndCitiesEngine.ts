/**
 * Photorealistic terrain, 3D city buildings, bathymetry, and contour relief manager for CesiumJS.
 */
import {
  ArcGISTiledElevationTerrainProvider,
  Cartesian2,
  Cesium3DTileset,
  Color,
  ImageBasedLighting,
  Ion,
  Material,
  ShadowMode,
  TerrainProvider,
  Viewer,
  createOsmBuildingsAsync,
  createWorldBathymetryAsync,
  createWorldTerrainAsync,
} from 'cesium';
import { BasemapMode } from '../types/layers';
import {
  OsmFallbackState,
  createOsmFallbackState,
  destroyOsmFallbackBuildings,
  hideOsmFallbackBuildings,
  syncOsmFallbackBuildings,
} from './osmFallbackBuildings';

export interface TerrainCitiesState {
  osmBuildingsTileset: Cesium3DTileset | null;
  osmBuildingsLoading: boolean;
  osmBuildingsFailedAt: number;
  osmFallback: OsmFallbackState;
  bathymetryActive: boolean;
  bathymetryUnavailable: boolean;
  worldTerrainProvider: TerrainProvider | null;
  bathymetryProvider: TerrainProvider | null;
}

export function createTerrainCitiesState(): TerrainCitiesState {
  return {
    osmBuildingsTileset: null,
    osmBuildingsLoading: false,
    osmBuildingsFailedAt: 0,
    osmFallback: createOsmFallbackState(),
    bathymetryActive: false,
    bathymetryUnavailable: false,
    worldTerrainProvider: null,
    bathymetryProvider: null,
  };
}

export function updateOsmBuildingsVisibilityForAltitude(
  state: TerrainCitiesState,
  cameraAltMeters: number,
  enabled: boolean,
): void {
  if (!state.osmBuildingsTileset) return;
  const shouldShow = enabled && cameraAltMeters <= 20_000;
  if (state.osmBuildingsTileset.show !== shouldShow) {
    state.osmBuildingsTileset.show = shouldShow;
  }
}

export async function syncOsmBuildings(
  viewer: Viewer,
  state: TerrainCitiesState,
  shouldEnable: boolean,
  basemapMode: BasemapMode,
  options?: {
    isMobile?: boolean;
    enableShadows?: boolean;
    isLowTier?: boolean;
    latDeg?: number;
    lonDeg?: number;
    cameraAltMeters?: number;
    onCoverageNotice?: (notice: string | null) => void;
  },
): Promise<void> {
  if (viewer.isDestroyed()) return;
  const allowOsm = shouldEnable && String(basemapMode) !== 'google-3d';

  if (!allowOsm) {
    if (state.osmBuildingsTileset) {
      state.osmBuildingsTileset.show = false;
    }
    hideOsmFallbackBuildings(viewer, state.osmFallback);
    viewer.scene.requestRender();
    return;
  }

  const isMobile = Boolean(options?.isMobile);
  const enableShadows = Boolean(options?.enableShadows);
  const targetSse = isMobile ? 18 : options?.isLowTier ? 14 : 12;
  const altMeters = options?.cameraAltMeters ?? 5_000;

  // Prefer Cesium Ion OSM Buildings (`96188`) whenever a token is available.
  if (Ion.defaultAccessToken) {
    hideOsmFallbackBuildings(viewer, state.osmFallback);
    if (state.osmBuildingsTileset) {
      state.osmBuildingsTileset.show = altMeters <= 20_000;
      state.osmBuildingsTileset.shadows = enableShadows ? ShadowMode.ENABLED : ShadowMode.DISABLED;
      state.osmBuildingsTileset.maximumScreenSpaceError = targetSse;
      viewer.scene.requestRender();
      return;
    }

    const now = Date.now();
    if (state.osmBuildingsLoading || (state.osmBuildingsFailedAt && now - state.osmBuildingsFailedAt < 25_000)) {
      return;
    }

    state.osmBuildingsLoading = true;
    try {
      const tileset = await createOsmBuildingsAsync({
        enableShowOutline: false,
        defaultColor: Color.fromCssColorString('#d0cec8'),
      });
      if (viewer.isDestroyed()) {
        tileset.destroy();
        return;
      }
      const ibl = new ImageBasedLighting();
      ibl.imageBasedLightingFactor = new Cartesian2(1.0, 0.75);
      tileset.imageBasedLighting = ibl;
      tileset.shadows = enableShadows ? ShadowMode.ENABLED : ShadowMode.DISABLED;
      tileset.maximumScreenSpaceError = targetSse;
      tileset.dynamicScreenSpaceError = true;
      tileset.dynamicScreenSpaceErrorDensity = 0.00278;
      tileset.dynamicScreenSpaceErrorFactor = 16.0;
      tileset.dynamicScreenSpaceErrorHeightFalloff = 0.25;
      tileset.foveatedScreenSpaceError = true;
      tileset.foveatedConeSize = 0.2;
      tileset.progressiveResolutionHeightFraction = 0.5;
      tileset.skipLevelOfDetail = false;
      tileset.cacheBytes = isMobile ? 80 * 1024 * 1024 : 128 * 1024 * 1024;
      tileset.maximumCacheOverflowBytes = isMobile ? 24 * 1024 * 1024 : 32 * 1024 * 1024;
      tileset.preloadWhenHidden = false;
      tileset.loadSiblings = false;
      tileset.cullRequestsWhileMoving = true;
      tileset.cullRequestsWhileMovingMultiplier = 60;
      tileset.loadProgress.addEventListener(() => {
        if (!viewer.isDestroyed() && state.osmBuildingsTileset === tileset) {
          viewer.scene.requestRender();
        }
      });
      viewer.scene.primitives.add(tileset);
      state.osmBuildingsTileset = tileset;
      state.osmBuildingsFailedAt = 0;
      tileset.show = String(basemapMode) !== 'google-3d' && altMeters <= 20_000;
      options?.onCoverageNotice?.('OSM 3D buildings active (untextured geometry)');
      viewer.scene.requestRender();
      return;
    } catch (err) {
      state.osmBuildingsFailedAt = Date.now();
      console.warn('Cesium OSM Buildings unavailable, falling back to local OSM footprints:', (err as any)?.message || err);
    } finally {
      state.osmBuildingsLoading = false;
    }
  }

  // Fallback when Ion token is missing or asset 96188 failed: bounded vector-tile footprints.
  if (
    typeof options?.latDeg === 'number' &&
    typeof options?.lonDeg === 'number' &&
    typeof options?.cameraAltMeters === 'number'
  ) {
    await syncOsmFallbackBuildings(
      viewer,
      state.osmFallback,
      options.latDeg,
      options.lonDeg,
      options.cameraAltMeters,
      options.onCoverageNotice,
    );
  }
}

export async function syncTerrainAndBathymetry(
  viewer: Viewer,
  state: TerrainCitiesState,
  useBathymetry: boolean,
  onNotice?: (notice: string | null) => void,
  existingWorldTerrainPromise?: Promise<TerrainProvider> | null,
): Promise<void> {
  if (viewer.isDestroyed()) return;
  if (useBathymetry && !state.bathymetryUnavailable && Ion.defaultAccessToken) {
    if (state.bathymetryProvider) {
      if (!state.bathymetryActive) {
        viewer.terrainProvider = state.bathymetryProvider;
        state.bathymetryActive = true;
        viewer.scene.requestRender();
      }
      return;
    }
    try {
      const bathy = await createWorldBathymetryAsync({ requestVertexNormals: true });
      if (viewer.isDestroyed()) return;
      state.bathymetryProvider = bathy;
      viewer.terrainProvider = bathy;
      state.bathymetryActive = true;
      viewer.scene.requestRender();
      return;
    } catch {
      state.bathymetryUnavailable = true;
      onNotice?.('Cesium World Bathymetry unavailable on current token · showing ocean basemap');
    }
  }

  if (state.bathymetryActive || (!state.worldTerrainProvider && viewer.terrainProvider)) {
    if (state.worldTerrainProvider) {
      if (viewer.terrainProvider !== state.worldTerrainProvider) {
        viewer.terrainProvider = state.worldTerrainProvider;
        viewer.scene.requestRender();
      }
      state.bathymetryActive = false;
      return;
    }
    const currentName = viewer.terrainProvider?.constructor?.name || '';
    if (Ion.defaultAccessToken && /CesiumTerrainProvider/i.test(currentName)) {
      state.worldTerrainProvider = viewer.terrainProvider;
      state.bathymetryActive = false;
      return;
    }
    const loadEsri = () =>
      ArcGISTiledElevationTerrainProvider.fromUrl(
        'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer',
      );
    try {
      const tp = existingWorldTerrainPromise
        ? await existingWorldTerrainPromise
        : Ion.defaultAccessToken
        ? await createWorldTerrainAsync().catch(loadEsri)
        : await loadEsri();
      if (viewer.isDestroyed()) return;
      state.worldTerrainProvider = tp;
      viewer.terrainProvider = tp;
      state.bathymetryActive = false;
      viewer.scene.requestRender();
    } catch {
      if (!viewer.isDestroyed()) {
        onNotice?.('Elevation unavailable · showing satellite imagery');
      }
    }
  }
}

export function applyTerrainShadows(
  viewer: Viewer,
  enableShadows: boolean,
  cameraAltMeters: number,
  isCockpit: boolean,
): void {
  if (viewer.isDestroyed()) return;
  const active = enableShadows && (cameraAltMeters < 220_000 || isCockpit);
  if (viewer.shadows !== active) {
    viewer.shadows = active;
  }
  const mode = active ? ShadowMode.ENABLED : ShadowMode.DISABLED;
  if (viewer.terrainShadows !== mode) {
    viewer.terrainShadows = mode;
  }
}

export function applyElevationContourMaterial(
  viewer: Viewer,
  enabled: boolean,
  spacingMeters = 500,
): void {
  if (viewer.isDestroyed()) return;
  if (!enabled) {
    if (viewer.scene.globe.material) {
      viewer.scene.globe.material = undefined as any;
      viewer.scene.requestRender();
    }
    return;
  }
  const mat = Material.fromType('ElevationContour');
  mat.uniforms.width = 1.1;
  mat.uniforms.spacing = spacingMeters;
  mat.uniforms.color = Color.fromCssColorString('#38bdf8').withAlpha(0.32);
  viewer.scene.globe.material = mat;
  viewer.scene.requestRender();
}

export function destroyTerrainCitiesState(viewer: Viewer, state: TerrainCitiesState): void {
  destroyOsmFallbackBuildings(viewer, state.osmFallback);
  if (!viewer.isDestroyed() && state.osmBuildingsTileset) {
    try {
      viewer.scene.primitives.remove(state.osmBuildingsTileset);
    } catch {}
  }
  state.osmBuildingsTileset = null;
}
