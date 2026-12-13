/**
 * Photorealistic terrain, 3D city buildings, bathymetry, and contour relief manager for CesiumJS.
 */
import {
  ArcGISTiledElevationTerrainProvider,
  Cesium3DTileset,
  Color,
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

export interface TerrainCitiesState {
  osmBuildingsTileset: Cesium3DTileset | null;
  osmBuildingsLoading: boolean;
  osmBuildingsFailed: boolean;
  bathymetryActive: boolean;
  bathymetryUnavailable: boolean;
  worldTerrainProvider: TerrainProvider | null;
  bathymetryProvider: TerrainProvider | null;
}

export function createTerrainCitiesState(): TerrainCitiesState {
  return {
    osmBuildingsTileset: null,
    osmBuildingsLoading: false,
    osmBuildingsFailed: false,
    bathymetryActive: false,
    bathymetryUnavailable: false,
    worldTerrainProvider: null,
    bathymetryProvider: null,
  };
}

export async function syncOsmBuildings(
  viewer: Viewer,
  state: TerrainCitiesState,
  shouldEnable: boolean,
  basemapMode: BasemapMode,
): Promise<void> {
  if (viewer.isDestroyed()) return;
  const allowOsm = shouldEnable && String(basemapMode) !== 'google-3d' && Boolean(Ion.defaultAccessToken);

  if (!allowOsm) {
    if (state.osmBuildingsTileset) {
      state.osmBuildingsTileset.show = false;
      viewer.scene.requestRender();
    }
    return;
  }

  if (state.osmBuildingsTileset) {
    state.osmBuildingsTileset.show = true;
    viewer.scene.requestRender();
    return;
  }

  if (state.osmBuildingsLoading || state.osmBuildingsFailed) {
    return;
  }

  state.osmBuildingsLoading = true;
  try {
    const tileset = await createOsmBuildingsAsync({
      enableShowOutline: false,
    });
    if (viewer.isDestroyed()) {
      tileset.destroy();
      return;
    }
    tileset.shadows = ShadowMode.ENABLED;
    tileset.maximumScreenSpaceError = 12;
    tileset.cacheBytes = 96 * 1024 * 1024;
    tileset.maximumCacheOverflowBytes = 32 * 1024 * 1024;
    tileset.preloadWhenHidden = false;
    tileset.cullRequestsWhileMoving = true;
    viewer.scene.primitives.add(tileset);
    state.osmBuildingsTileset = tileset;
    tileset.show = String(basemapMode) !== 'google-3d';
    viewer.scene.requestRender();
  } catch (err) {
    state.osmBuildingsFailed = true;
    console.warn('Cesium OSM Buildings unavailable (check Ion asset access):', err);
  } finally {
    state.osmBuildingsLoading = false;
  }
}

export async function syncTerrainAndBathymetry(
  viewer: Viewer,
  state: TerrainCitiesState,
  useBathymetry: boolean,
  onNotice?: (notice: string | null) => void,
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

  if (state.bathymetryActive || !state.worldTerrainProvider) {
    if (state.worldTerrainProvider) {
      viewer.terrainProvider = state.worldTerrainProvider;
      state.bathymetryActive = false;
      viewer.scene.requestRender();
      return;
    }
    const loadEsri = () =>
      ArcGISTiledElevationTerrainProvider.fromUrl(
        'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer',
      );
    try {
      const tp = Ion.defaultAccessToken
        ? await createWorldTerrainAsync({ requestVertexNormals: true }).catch(loadEsri)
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
  if (!viewer.isDestroyed() && state.osmBuildingsTileset) {
    try {
      viewer.scene.primitives.remove(state.osmBuildingsTileset);
    } catch {}
  }
  state.osmBuildingsTileset = null;
}
