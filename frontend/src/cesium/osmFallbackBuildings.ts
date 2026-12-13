/**
 * Keyless OpenStreetMap Overpass 3D building massing fallback when Cesium Ion
 * OSM Buildings (`96188`) is unconfigured. Renders only observed footprints
 * within a compact city viewport and strictly steps aside if Ion or Google 3D
 * tiles are active so duplicate geometry is never rendered.
 */
import {
  Cartesian3,
  Cartographic,
  Color,
  ColorGeometryInstanceAttribute,
  GeometryInstance,
  Math as CesiumMath,
  PerInstanceColorAppearance,
  PolygonGeometry,
  PolygonHierarchy,
  Primitive,
  Viewer,
} from 'cesium';

interface OverpassNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

interface OverpassWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

interface ParsedBuilding {
  coords: number[]; // flat [lon, lat, lon, lat...]
  height: number;
  hasTaggedHeight: boolean;
}

export interface OsmFallbackState {
  primitive: Primitive | null;
  activeCellKey: string | null;
  inFlightKey: string | null;
  abortController: AbortController | null;
  cellCache: Map<string, { buildings: ParsedBuilding[]; fetchedAt: number }>;
  cellOrder: string[];
  lastStatus: string | null;
}

const DEFAULT_UNTAGGED_HEIGHT_M = 8.5;
const CELL_STEP_DEG = 0.008;
const MAX_CACHED_CELLS = 10;
const CELL_TTL_MS = 10 * 60_000;

export function createOsmFallbackState(): OsmFallbackState {
  return {
    primitive: null,
    activeCellKey: null,
    inFlightKey: null,
    abortController: null,
    cellCache: new Map(),
    cellOrder: [],
    lastStatus: null,
  };
}

function parseOsmBuildingHeight(tags?: Record<string, string>): { height: number; hasTaggedHeight: boolean } {
  if (!tags) return { height: DEFAULT_UNTAGGED_HEIGHT_M, hasTaggedHeight: false };
  const rawH = tags.height || tags['building:height'];
  if (rawH) {
    const match = String(rawH).trim().match(/^(\d+(?:\.\d+)?)/);
    if (match) {
      const m = Number(match[1]);
      if (Number.isFinite(m) && m >= 2 && m <= 900) {
        return { height: m, hasTaggedHeight: true };
      }
    }
  }
  const levelsRaw = tags['building:levels'];
  if (levelsRaw) {
    const levels = Number(String(levelsRaw).trim());
    if (Number.isFinite(levels) && levels >= 1 && levels <= 200) {
      return { height: levels * 3.1, hasTaggedHeight: true };
    }
  }
  return { height: DEFAULT_UNTAGGED_HEIGHT_M, hasTaggedHeight: false };
}

function cellKeyFor(latDeg: number, lonDeg: number): { key: string; south: number; west: number; north: number; east: number } {
  const latIdx = Math.round(latDeg / CELL_STEP_DEG);
  const lonIdx = Math.round(lonDeg / CELL_STEP_DEG);
  const cLat = latIdx * CELL_STEP_DEG;
  const cLon = lonIdx * CELL_STEP_DEG;
  const half = CELL_STEP_DEG * 0.65;
  return {
    key: `${latIdx}:${lonIdx}`,
    south: cLat - half,
    west: cLon - half,
    north: cLat + half,
    east: cLon + half,
  };
}

function removeFallbackPrimitive(viewer: Viewer, state: OsmFallbackState): void {
  if (state.primitive && !viewer.isDestroyed()) {
    try {
      viewer.scene.primitives.remove(state.primitive);
    } catch {}
  }
  state.primitive = null;
  state.activeCellKey = null;
}

const scratchCarto = new Cartographic();

function buildPrimitiveForCell(viewer: Viewer, buildings: ParsedBuilding[], latDeg: number, lonDeg: number): Primitive | null {
  if (!buildings.length) return null;
  const ellipsoid = viewer.scene.globe.ellipsoid;
  scratchCarto.longitude = CesiumMath.toRadians(lonDeg);
  scratchCarto.latitude = CesiumMath.toRadians(latDeg);
  scratchCarto.height = 0;
  const sampledCenter = viewer.scene.globe.getHeight(scratchCarto);
  const baseElevation = Number.isFinite(sampledCenter) ? (sampledCenter as number) : 0;

  const instances: GeometryInstance[] = [];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.coords.length < 6) continue;
    const positions = Cartesian3.fromDegreesArray(b.coords, ellipsoid);
    const tone =
      b.height >= 45
        ? Color.fromCssColorString('#b8c7d9').withAlpha(0.92)
        : b.height >= 18
        ? Color.fromCssColorString('#ced6e0').withAlpha(0.92)
        : Color.fromCssColorString('#dce1e8').withAlpha(0.90);

    // Sample local vertex height once when available; fall back to cell base elevation cleanly.
    let groundH = baseElevation;
    scratchCarto.longitude = CesiumMath.toRadians(b.coords[0]);
    scratchCarto.latitude = CesiumMath.toRadians(b.coords[1]);
    scratchCarto.height = 0;
    const firstH = viewer.scene.globe.getHeight(scratchCarto);
    if (Number.isFinite(firstH)) groundH = firstH as number;

    const geom = new PolygonGeometry({
      polygonHierarchy: new PolygonHierarchy(positions),
      height: groundH - 3.0,
      extrudedHeight: groundH + b.height,
      perPositionHeight: false,
      vertexFormat: PerInstanceColorAppearance.VERTEX_FORMAT,
    });

    instances.push(
      new GeometryInstance({
        geometry: geom,
        attributes: {
          color: ColorGeometryInstanceAttribute.fromColor(tone),
        },
      }),
    );
  }

  if (!instances.length) return null;
  return new Primitive({
    geometryInstances: instances,
    appearance: new PerInstanceColorAppearance({
      translucent: false,
      closed: true,
      flat: false,
    }),
    asynchronous: true,
    allowPicking: false,
  });
}

export function hideOsmFallbackBuildings(viewer: Viewer, state: OsmFallbackState): void {
  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
    state.inFlightKey = null;
  }
  removeFallbackPrimitive(viewer, state);
  state.lastStatus = null;
}

export async function syncOsmFallbackBuildings(
  viewer: Viewer,
  state: OsmFallbackState,
  latDeg: number,
  lonDeg: number,
  cameraAltMeters: number,
  onStatus?: (status: string | null) => void,
): Promise<void> {
  if (viewer.isDestroyed()) return;
  if (cameraAltMeters > 4500 || !Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) {
    if (state.primitive) {
      state.primitive.show = false;
      viewer.scene.requestRender();
    }
    return;
  }

  if (state.primitive) {
    state.primitive.show = true;
  }

  const cell = cellKeyFor(latDeg, lonDeg);
  if (state.activeCellKey === cell.key && state.primitive) {
    return;
  }

  const cached = state.cellCache.get(cell.key);
  if (cached && Date.now() - cached.fetchedAt < CELL_TTL_MS) {
    removeFallbackPrimitive(viewer, state);
    const nextPrim = buildPrimitiveForCell(viewer, cached.buildings, latDeg, lonDeg);
    if (nextPrim && !viewer.isDestroyed()) {
      viewer.scene.primitives.add(nextPrim);
      state.primitive = nextPrim;
      state.activeCellKey = cell.key;
      const tagged = cached.buildings.filter((b) => b.hasTaggedHeight).length;
      const msg =
        cached.buildings.length < 5
          ? `Sparse OSM building coverage (${cached.buildings.length} footprints in view)`
          : `OSM 3D footprints (${cached.buildings.length} in cell · ${tagged} height-tagged)`;
      state.lastStatus = msg;
      onStatus?.(msg);
      viewer.scene.requestRender();
    }
    return;
  }

  if (state.inFlightKey === cell.key) return;
  if (state.abortController) state.abortController.abort();

  const controller = new AbortController();
  state.abortController = controller;
  state.inFlightKey = cell.key;

  try {
    const bbox = `${cell.south.toFixed(4)},${cell.west.toFixed(4)},${cell.north.toFixed(4)},${cell.east.toFixed(4)}`;
    const query = `[out:json][timeout:12];(way["building"](${bbox}););out body 380;>;out skel qt;`;
    const response = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Overpass HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (controller.signal.aborted || viewer.isDestroyed()) return;

    const nodes = new Map<number, [number, number]>();
    const ways: OverpassWay[] = [];
    for (const el of payload?.elements || []) {
      if (el?.type === 'node' && Number.isFinite(el.lon) && Number.isFinite(el.lat)) {
        nodes.set((el as OverpassNode).id, [el.lon, el.lat]);
      } else if (el?.type === 'way' && Array.isArray(el.nodes)) {
        ways.push(el as OverpassWay);
      }
    }

    const parsed: ParsedBuilding[] = [];
    for (const way of ways) {
      if (parsed.length >= 380) break;
      const coords: number[] = [];
      for (let i = 0; i < way.nodes.length - 1; i++) {
        const pt = nodes.get(way.nodes[i]);
        if (pt) {
          coords.push(pt[0], pt[1]);
        }
      }
      if (coords.length >= 6) {
        const { height, hasTaggedHeight } = parseOsmBuildingHeight(way.tags);
        parsed.push({ coords, height, hasTaggedHeight });
      }
    }

    state.cellCache.set(cell.key, { buildings: parsed, fetchedAt: Date.now() });
    state.cellOrder.push(cell.key);
    while (state.cellOrder.length > MAX_CACHED_CELLS) {
      const oldest = state.cellOrder.shift();
      if (oldest) state.cellCache.delete(oldest);
    }

    removeFallbackPrimitive(viewer, state);
    const prim = buildPrimitiveForCell(viewer, parsed, latDeg, lonDeg);
    if (prim && !viewer.isDestroyed()) {
      viewer.scene.primitives.add(prim);
      state.primitive = prim;
      state.activeCellKey = cell.key;
      const tagged = parsed.filter((b) => b.hasTaggedHeight).length;
      const msg =
        parsed.length < 5
          ? `Sparse OSM building coverage (${parsed.length} footprints in view)`
          : `OSM 3D footprints (${parsed.length} in cell · ${tagged} height-tagged)`;
      state.lastStatus = msg;
      onStatus?.(msg);
      viewer.scene.requestRender();
    } else {
      const msg = 'Sparse OSM building coverage (no mapped footprints in cell)';
      state.lastStatus = msg;
      onStatus?.(msg);
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.warn('Overpass 3D fallback unavailable:', err);
    }
  } finally {
    if (state.inFlightKey === cell.key) {
      state.inFlightKey = null;
      state.abortController = null;
    }
  }
}

export function destroyOsmFallbackBuildings(viewer: Viewer, state: OsmFallbackState): void {
  hideOsmFallbackBuildings(viewer, state);
  state.cellCache.clear();
  state.cellOrder = [];
}
