/**
 * Keyless OpenStreetMap vector-tile (VersaTiles primary, OpenFreeMap backup) 3D
 * building massing fallback when Cesium Ion OSM Buildings (`96188`) is
 * unconfigured. Decodes Mapbox Vector Tile `.pbf` building footprints in-browser
 * without Overpass rate limits, renders only observed footprints in the active
 * city viewport, and strictly steps aside whenever Ion OSM or Google 3D tiles
 * are active so duplicate geometry is never drawn.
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

interface ParsedBuilding {
  coords: number[]; // flat [lon, lat, lon, lat...]
  centerLon: number;
  centerLat: number;
  height: number;
  minHeight: number;
  hasTaggedHeight: boolean;
}

export interface OsmFallbackState {
  primitive: Primitive | null;
  activeCellKey: string | null;
  activeBuildings: ParsedBuilding[] | null;
  builtElevation: number | null;
  pumpRafId: number | null;
  inFlightKey: string | null;
  abortController: AbortController | null;
  tileCache: Map<string, { buildings: ParsedBuilding[]; fetchedAt: number }>;
  tileOrder: string[];
  openFreeMapTemplate: string | null;
  lastStatus: string | null;
}

const DEFAULT_UNTAGGED_HEIGHT_M = 8.5;
const FALLBACK_TILE_ZOOM = 14;
const CELL_STEP_DEG = 0.008;
const MAX_BUILDINGS_IN_CELL = 480;
const MAX_CACHED_TILES = 16;
const TILE_TTL_MS = 20 * 60_000;

export function createOsmFallbackState(): OsmFallbackState {
  return {
    primitive: null,
    activeCellKey: null,
    activeBuildings: null,
    builtElevation: null,
    pumpRafId: null,
    inFlightKey: null,
    abortController: null,
    tileCache: new Map(),
    tileOrder: [],
    openFreeMapTemplate: null,
    lastStatus: null,
  };
}

function latLonToTileFrac(latDeg: number, lonDeg: number, z: number): { x: number; y: number; fx: number; fy: number } {
  const n = 1 << z;
  const xFloat = ((lonDeg + 180) / 360) * n;
  const latRad = (latDeg * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const x = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
  const y = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
  return { x, y, fx: xFloat - x, fy: yFloat - y };
}

function readVarint32(buf: Uint8Array, pos: number): [number, number] {
  let val = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    val |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [val >>> 0, pos];
    shift += 7;
    if (shift >= 35) break;
  }
  return [val >>> 0, pos];
}

function readVarint64(buf: Uint8Array, pos: number): [number, number] {
  let lo = 0;
  let hi = 0;
  let i = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    if (i < 4) lo |= (b & 0x7f) << (i * 7);
    else if (i === 4) {
      lo |= (b & 0x0f) << 28;
      hi |= (b & 0x70) >> 4;
    } else {
      hi |= (b & 0x7f) << ((i - 4) * 7 - 4);
    }
    if ((b & 0x80) === 0) return [hi * 0x100000000 + (lo >>> 0), pos];
    i++;
    if (i >= 10) break;
  }
  return [0, pos];
}

function skipWireValue(buf: Uint8Array, pos: number, wireType: number, end: number): number {
  if (wireType === 0) {
    const [, next] = readVarint64(buf, pos);
    return next;
  }
  if (wireType === 1) return Math.min(end, pos + 8);
  if (wireType === 2) {
    const [len, next] = readVarint32(buf, pos);
    return Math.min(end, next + len);
  }
  if (wireType === 5) return Math.min(end, pos + 4);
  return end;
}

function zigzag32(n: number): number {
  return (n >>> 1) ^ -(n & 1);
}

function tileCoordToLonLat(tileX: number, tileY: number, z: number, gx: number, gy: number, extent: number): [number, number] {
  const n = 1 << z;
  const lon = ((tileX + gx / extent) / n) * 360 - 180;
  const mercN = Math.PI - (2 * Math.PI * (tileY + gy / extent)) / n;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(mercN) - Math.exp(-mercN)));
  return [lon, lat];
}

function extractBuildingHeight(props: Record<string, string | number | boolean | null>): {
  height: number;
  minHeight: number;
  hasTaggedHeight: boolean;
} {
  const rawHeight = props.render_height ?? props.height;
  const numHeight = typeof rawHeight === 'number' ? rawHeight : Number(rawHeight);
  const rawMin = props.render_min_height ?? props.min_height;
  const numMin = typeof rawMin === 'number' ? rawMin : Number(rawMin);

  const hasTaggedHeight = Number.isFinite(numHeight) && numHeight >= 2 && numHeight <= 900;
  const height = hasTaggedHeight ? numHeight : DEFAULT_UNTAGGED_HEIGHT_M;
  const minHeight = Number.isFinite(numMin) && numMin > 0 && numMin < height - 1.5 ? numMin : 0;
  return { height, minHeight, hasTaggedHeight };
}

/**
 * Decodes Polygon building features from an MVT `.pbf` tile buffer across the
 * requested layer name (`buildings` for VersaTiles, `building` for OpenFreeMap).
 */
function decodeMvtBuildings(
  arrayBuf: ArrayBuffer,
  z: number,
  tileX: number,
  tileY: number,
  targetLayerNames: Set<string>,
): ParsedBuilding[] {
  const buf = new Uint8Array(arrayBuf);
  const td = new TextDecoder();
  const out: ParsedBuilding[] = [];
  let pos = 0;

  while (pos < buf.length) {
    const [tag, p1] = readVarint32(buf, pos);
    pos = p1;
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field !== 3 || wire !== 2) {
      pos = skipWireValue(buf, pos, wire, buf.length);
      continue;
    }

    const [layerLen, p2] = readVarint32(buf, pos);
    pos = p2;
    const layerEnd = Math.min(buf.length, pos + layerLen);
    let layerName = '';
    let extent = 4096;
    const keys: string[] = [];
    const values: Array<string | number | boolean | null> = [];
    const featureSlices: Array<[number, number]> = [];
    let lp = pos;

    while (lp < layerEnd) {
      const [lt, lp1] = readVarint32(buf, lp);
      lp = lp1;
      const lf = lt >>> 3;
      const lw = lt & 7;
      if (lf === 1 && lw === 2) {
        const [sl, lp2] = readVarint32(buf, lp);
        layerName = td.decode(buf.subarray(lp2, Math.min(layerEnd, lp2 + sl)));
        lp = Math.min(layerEnd, lp2 + sl);
        if (layerName && !targetLayerNames.has(layerName)) {
          lp = layerEnd;
          break;
        }
      } else if (lf === 2 && lw === 2) {
        const [fl, lp2] = readVarint32(buf, lp);
        const fEnd = Math.min(layerEnd, lp2 + fl);
        featureSlices.push([lp2, fEnd]);
        lp = fEnd;
      } else if (lf === 3 && lw === 2) {
        const [kl, lp2] = readVarint32(buf, lp);
        keys.push(td.decode(buf.subarray(lp2, Math.min(layerEnd, lp2 + kl))));
        lp = Math.min(layerEnd, lp2 + kl);
      } else if (lf === 4 && lw === 2) {
        const [vl, lp2] = readVarint32(buf, lp);
        const valEnd = Math.min(layerEnd, lp2 + vl);
        let vp = lp2;
        let val: string | number | boolean | null = null;
        while (vp < valEnd) {
          const [vt, vp1] = readVarint32(buf, vp);
          vp = vp1;
          const vf = vt >>> 3;
          const vw = vt & 7;
          if (vf === 1 && vw === 2) {
            const [sl, vp2] = readVarint32(buf, vp);
            val = td.decode(buf.subarray(vp2, Math.min(valEnd, vp2 + sl)));
            vp = Math.min(valEnd, vp2 + sl);
          } else if (vf === 2 && vw === 5 && vp + 4 <= valEnd) {
            val = new DataView(buf.buffer, buf.byteOffset + vp, 4).getFloat32(0, true);
            vp += 4;
          } else if (vf === 3 && vw === 1 && vp + 8 <= valEnd) {
            val = new DataView(buf.buffer, buf.byteOffset + vp, 8).getFloat64(0, true);
            vp += 8;
          } else if ((vf === 4 || vf === 5) && vw === 0) {
            const [num, vp2] = readVarint64(buf, vp);
            val = num;
            vp = vp2;
          } else if (vf === 6 && vw === 0) {
            const [num, vp2] = readVarint64(buf, vp);
            val = zigzag32(num >>> 0);
            vp = vp2;
          } else if (vf === 7 && vw === 0) {
            const [num, vp2] = readVarint32(buf, vp);
            val = Boolean(num);
            vp = vp2;
          } else {
            vp = skipWireValue(buf, vp, vw, valEnd);
          }
        }
        values.push(val);
        lp = valEnd;
      } else if (lf === 5 && lw === 0) {
        const [ex, lp2] = readVarint32(buf, lp);
        extent = ex > 0 ? ex : 4096;
        lp = lp2;
      } else {
        lp = skipWireValue(buf, lp, lw, layerEnd);
      }
    }

    if (targetLayerNames.has(layerName)) {
      for (let fi = 0; fi < featureSlices.length; fi++) {
        const [fs, fe] = featureSlices[fi];
        let fp = fs;
        let fType = 0;
        const tagIndices: number[] = [];
        const geomCmds: number[] = [];
        while (fp < fe) {
          const [ft, fp1] = readVarint32(buf, fp);
          fp = fp1;
          const ff = ft >>> 3;
          const fw = ft & 7;
          if (ff === 2 && fw === 2) {
            const [tl, fp2] = readVarint32(buf, fp);
            const te = Math.min(fe, fp2 + tl);
            fp = fp2;
            while (fp < te) {
              const [idx, fp3] = readVarint32(buf, fp);
              tagIndices.push(idx);
              fp = fp3;
            }
          } else if (ff === 3 && fw === 0) {
            const [gt, fp2] = readVarint32(buf, fp);
            fType = gt;
            fp = fp2;
          } else if (ff === 4 && fw === 2) {
            const [gl, fp2] = readVarint32(buf, fp);
            const ge = Math.min(fe, fp2 + gl);
            fp = fp2;
            while (fp < ge) {
              const [cmdInt, fp3] = readVarint32(buf, fp);
              geomCmds.push(cmdInt);
              fp = fp3;
            }
          } else {
            fp = skipWireValue(buf, fp, fw, fe);
          }
        }
        if (fType !== 3 || geomCmds.length < 4) continue;

        const props: Record<string, string | number | boolean | null> = {};
        for (let i = 0; i + 1 < tagIndices.length; i += 2) {
          const k = keys[tagIndices[i]];
          if (k) props[k] = values[tagIndices[i + 1]] ?? null;
        }
        if (props.hide_3d === true) continue;

        let gx = 0;
        let gy = 0;
        let gi = 0;
        let ringBegan = false;
        let sumLon = 0;
        let sumLat = 0;
        let ptCount = 0;
        let prevLon = NaN;
        let prevLat = NaN;
        const coords: number[] = [];

        while (gi < geomCmds.length) {
          const cmdInt = geomCmds[gi++];
          const cmd = cmdInt & 7;
          const count = cmdInt >>> 3;
          if ((cmd === 1 || cmd === 2) && count > 0) {
            for (let c = 0; c < count && gi + 1 < geomCmds.length; c++) {
              gx += zigzag32(geomCmds[gi++]);
              gy += zigzag32(geomCmds[gi++]);
              if (!ringBegan && cmd === 1) ringBegan = true;
              if (ringBegan) {
                const [lon, lat] = tileCoordToLonLat(tileX, tileY, z, gx, gy, extent);
                if (lon !== prevLon || lat !== prevLat) {
                  coords.push(lon, lat);
                  sumLon += lon;
                  sumLat += lat;
                  ptCount++;
                  prevLon = lon;
                  prevLat = lat;
                }
              }
            }
          } else if (cmd === 7) {
            break; // Extract outer footprint ring cleanly
          }
        }

        if (ptCount >= 3 && coords.length >= 6) {
          // Drop closing duplicate vertex if present
          if (coords[0] === coords[coords.length - 2] && coords[1] === coords[coords.length - 1]) {
            coords.length -= 2;
            ptCount--;
          }
          if (ptCount >= 3) {
            const { height, minHeight, hasTaggedHeight } = extractBuildingHeight(props);
            out.push({
              coords,
              centerLon: sumLon / ptCount,
              centerLat: sumLat / ptCount,
              height,
              minHeight,
              hasTaggedHeight,
            });
          }
        }
      }
    }

    pos = layerEnd;
  }

  return out;
}

const FALLBACK_TILE_LAYERS = new Set(['buildings', 'building']);

async function fetchVectorTileBuildings(
  state: OsmFallbackState,
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
): Promise<ParsedBuilding[]> {
  const cacheKey = `${z}/${x}/${y}`;
  const cached = state.tileCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < TILE_TTL_MS) {
    return cached.buildings;
  }

  let parsed: ParsedBuilding[] | null = null;

  // 1. Primary keyless vector source: VersaTiles OSM CDN (ACAO: *)
  try {
    const resp = await fetch(`https://tiles.versatiles.org/tiles/osm/${z}/${x}/${y}`, { signal });
    if (resp.ok) {
      const ab = await resp.arrayBuffer();
      if (!signal.aborted) {
        parsed = decodeMvtBuildings(ab, z, x, y, FALLBACK_TILE_LAYERS);
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
  }

  // 2. Secondary backup CDN: OpenFreeMap MVT (ACAO: *)
  if (parsed === null && !signal.aborted) {
    try {
      if (!state.openFreeMapTemplate) {
        const tjResp = await fetch('https://tiles.openfreemap.org/planet', { signal });
        if (tjResp.ok) {
          const tj = await tjResp.json();
          if (Array.isArray(tj?.tiles) && typeof tj.tiles[0] === 'string') {
            state.openFreeMapTemplate = tj.tiles[0];
          }
        }
      }
      if (state.openFreeMapTemplate && !signal.aborted) {
        const url = state.openFreeMapTemplate
          .replace('{z}', String(z))
          .replace('{x}', String(x))
          .replace('{y}', String(y));
        const resp = await fetch(url, { signal });
        if (resp.ok) {
          const ab = await resp.arrayBuffer();
          if (!signal.aborted) {
            parsed = decodeMvtBuildings(ab, z, x, y, FALLBACK_TILE_LAYERS);
          }
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  if (parsed === null || signal.aborted) {
    return [];
  }

  state.tileCache.set(cacheKey, { buildings: parsed, fetchedAt: Date.now() });
  state.tileOrder.push(cacheKey);
  while (state.tileOrder.length > MAX_CACHED_TILES) {
    const oldest = state.tileOrder.shift();
    if (oldest) state.tileCache.delete(oldest);
  }
  return parsed;
}

function stopPump(state: OsmFallbackState): void {
  if (state.pumpRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(state.pumpRafId);
  }
  state.pumpRafId = null;
}

function pumpUntilPrimitiveReady(
  viewer: Viewer,
  state: OsmFallbackState,
  prim: Primitive,
  focusLat?: number,
  focusLon?: number,
  cellKey?: string,
): void {
  stopPump(state);
  let frames = 0;
  const tick = () => {
    state.pumpRafId = null;
    if (viewer.isDestroyed() || state.primitive !== prim) return;
    viewer.scene.requestRender();
    if (prim.ready || (prim as any)._error || ++frames >= 240) {
      if (
        prim.ready &&
        typeof focusLat === 'number' &&
        typeof focusLon === 'number' &&
        cellKey &&
        state.builtElevation !== null &&
        Math.abs(state.builtElevation) < 0.5
      ) {
        setTimeout(() => {
          if (viewer.isDestroyed() || state.primitive !== prim || state.activeCellKey !== cellKey) return;
          const lateH = viewer.scene.globe.getHeight(Cartographic.fromDegrees(focusLon, focusLat));
          if (
            Number.isFinite(lateH) &&
            state.builtElevation !== null &&
            Math.abs((lateH as number) - state.builtElevation) > 2.5 &&
            state.activeBuildings?.length
          ) {
            const rebuilt = buildPrimitiveForCell(viewer, state.activeBuildings, focusLat, focusLon);
            if (rebuilt && !viewer.isDestroyed()) {
              removeFallbackPrimitive(viewer, state);
              viewer.scene.primitives.add(rebuilt.primitive);
              state.primitive = rebuilt.primitive;
              state.activeCellKey = cellKey;
              state.builtElevation = rebuilt.baseElevation;
              pumpUntilPrimitiveReady(viewer, state, rebuilt.primitive);
            }
          }
        }, 1000);
      }
      return;
    }
    if (typeof requestAnimationFrame === 'function') {
      state.pumpRafId = requestAnimationFrame(tick);
    }
  };
  if (typeof requestAnimationFrame === 'function') {
    state.pumpRafId = requestAnimationFrame(tick);
  } else {
    viewer.scene.requestRender();
  }
}

function removeFallbackPrimitive(viewer: Viewer, state: OsmFallbackState): void {
  stopPump(state);
  if (state.primitive && !viewer.isDestroyed()) {
    try {
      viewer.scene.primitives.remove(state.primitive);
    } catch {}
  }
  state.primitive = null;
  state.activeCellKey = null;
  state.builtElevation = null;
}

const scratchFocusUp = new Cartesian3();
const scratchFocusEast = new Cartesian3();
const scratchFocusNorth = new Cartesian3();
const scratchFocusCarto = new Cartographic();

function computeViewFocusLatLon(
  viewer: Viewer,
  camLatDeg: number,
  camLonDeg: number,
  camAltMeters: number,
): { focusLat: number; focusLon: number } {
  const pos = viewer.camera.positionWC;
  const dir = viewer.camera.directionWC;
  if (!pos || !dir) return { focusLat: camLatDeg, focusLon: camLonDeg };

  Cartesian3.normalize(pos, scratchFocusUp);
  Cartesian3.cross(Cartesian3.UNIT_Z, scratchFocusUp, scratchFocusEast);
  if (Cartesian3.magnitudeSquared(scratchFocusEast) < 1e-8) {
    Cartesian3.cross(Cartesian3.UNIT_X, scratchFocusUp, scratchFocusEast);
  }
  Cartesian3.normalize(scratchFocusEast, scratchFocusEast);
  Cartesian3.cross(scratchFocusUp, scratchFocusEast, scratchFocusNorth);

  const e = Cartesian3.dot(dir, scratchFocusEast);
  const n = Cartesian3.dot(dir, scratchFocusNorth);
  const horizMag = Math.hypot(e, n);
  if (horizMag < 0.08) {
    return { focusLat: camLatDeg, focusLon: camLonDeg };
  }

  scratchFocusCarto.longitude = CesiumMath.toRadians(camLonDeg);
  scratchFocusCarto.latitude = CesiumMath.toRadians(camLatDeg);
  scratchFocusCarto.height = 0;
  const groundH = viewer.scene.globe.getHeight(scratchFocusCarto);
  const aglMeters = Math.max(80, camAltMeters - (Number.isFinite(groundH) ? (groundH as number) : 0));
  const downDot = Math.max(0.24, -Cartesian3.dot(dir, scratchFocusUp));
  const forwardMeters = Math.min(2400, (aglMeters * horizMag * 0.68) / downDot);

  const cosLat = Math.max(0.2, Math.cos((camLatDeg * Math.PI) / 180));
  const northMeters = (n / horizMag) * forwardMeters;
  const eastMeters = (e / horizMag) * forwardMeters;
  return {
    focusLat: Math.max(-85, Math.min(85, camLatDeg + northMeters / 111_320)),
    focusLon: camLonDeg + eastMeters / (111_320 * cosLat),
  };
}

function selectBuildingsNearCamera(
  candidates: ParsedBuilding[],
  latDeg: number,
  lonDeg: number,
): ParsedBuilding[] {
  if (!candidates.length) return [];
  const cosLat = Math.max(0.2, Math.cos((latDeg * Math.PI) / 180));
  const scored: Array<{ b: ParsedBuilding; score: number }> = [];
  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    const dLat = b.centerLat - latDeg;
    const dLon = (b.centerLon - lonDeg) * cosLat;
    const distSq = dLat * dLat + dLon * dLon;
    if (distSq > 0.00048) continue; // ~2.4 km viewport radius around look focus
    // Keep foreground dense while retaining tall landmarks slightly farther out
    const heightBoost = b.height >= 45 ? 0.000035 : b.height >= 20 ? 0.00001 : 0;
    scored.push({ b, score: distSq - heightBoost });
  }
  scored.sort((a, b) => a.score - b.score);
  const count = Math.min(MAX_BUILDINGS_IN_CELL, scored.length);
  const result = new Array<ParsedBuilding>(count);
  for (let i = 0; i < count; i++) result[i] = scored[i].b;
  return result;
}

function buildPrimitiveForCell(
  viewer: Viewer,
  buildings: ParsedBuilding[],
  centerLat: number,
  centerLon: number,
): { primitive: Primitive; baseElevation: number } | null {
  if (!buildings.length || viewer.isDestroyed()) return null;
  const ellipsoid = viewer.scene.globe.ellipsoid;
  const scratchCarto = Cartographic.fromDegrees(centerLon, centerLat);
  const centerHeight = viewer.scene.globe.getHeight(scratchCarto);
  const baseElevation = Number.isFinite(centerHeight) ? (centerHeight as number) : 0;

  const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
  const architecturalTones = [
    ['#3b4553', '#424d5c', '#485464'], // low residential & industrial (< 14m)
    ['#4f5e70', '#56667a', '#5d6e83'], // mid-rise urban blocks (14m..31m)
    ['#63758b', '#6b7e95', '#73869e'], // high-rise apartments (32m..64m)
    ['#7a8ea6', '#8397af', '#8ca0b8'], // skyline towers (>= 65m)
  ] as const;

  const instances: GeometryInstance[] = [];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.coords.length < 6) continue;
    const positions = Cartesian3.fromDegreesArray(b.coords, ellipsoid);

    let minLonB = Infinity;
    let maxLonB = -Infinity;
    let minLatB = Infinity;
    let maxLatB = -Infinity;
    for (let c = 0; c < b.coords.length; c += 2) {
      const blon = b.coords[c];
      const blat = b.coords[c + 1];
      if (blon < minLonB) minLonB = blon;
      if (blon > maxLonB) maxLonB = blon;
      if (blat < minLatB) minLatB = blat;
      if (blat > maxLatB) maxLatB = blat;
    }
    const spanMeters = Math.max(
      (maxLonB - minLonB) * 111_320 * cosLat,
      (maxLatB - minLatB) * 111_320,
    );

    // Restrain untagged massing (especially wide industrial sheds) so unmeasured blocks stay subtle
    const effectiveHeight = b.hasTaggedHeight
      ? b.height
      : spanMeters > 45
      ? 5.0
      : 6.0;

    const tier =
      effectiveHeight >= 65 ? 3 : effectiveHeight >= 32 ? 2 : effectiveHeight >= 14 ? 1 : 0;
    const hash =
      Math.abs(Math.round(b.centerLon * 100_000) * 31 + Math.round(b.centerLat * 100_000) * 17) %
      3;
    const tone = Color.fromCssColorString(architecturalTones[tier][hash]).withAlpha(0.95);

    // Sample multiple footprint perimeter points + center so hillside buildings never float
    let minGroundH = Number.isFinite(centerHeight) ? (centerHeight as number) : 0;
    let maxGroundH = minGroundH;
    let sumGroundH = Number.isFinite(centerHeight) ? (centerHeight as number) : 0;
    let sampleCount = Number.isFinite(centerHeight) ? 1 : 0;
    const vertexPairs = b.coords.length >>> 1;
    const stride = Math.max(1, Math.floor(vertexPairs / 4));
    for (let v = 0; v < vertexPairs; v += stride) {
      scratchCarto.longitude = CesiumMath.toRadians(b.coords[v * 2]);
      scratchCarto.latitude = CesiumMath.toRadians(b.coords[v * 2 + 1]);
      scratchCarto.height = 0;
      const sampleH = viewer.scene.globe.getHeight(scratchCarto);
      if (Number.isFinite(sampleH)) {
        const hVal = sampleH as number;
        if (sampleCount === 0) {
          minGroundH = hVal;
          maxGroundH = hVal;
        } else {
          if (hVal < minGroundH) minGroundH = hVal;
          if (hVal > maxGroundH) maxGroundH = hVal;
        }
        sumGroundH += hVal;
        sampleCount++;
      }
    }
    const avgGroundH = sampleCount > 0 ? sumGroundH / sampleCount : 0;
    const baseHeight = b.minHeight > 0 ? avgGroundH + b.minHeight : minGroundH - 6.0;
    const roofHeight = Math.max(maxGroundH + 1.8, avgGroundH + effectiveHeight);

    const geom = new PolygonGeometry({
      polygonHierarchy: new PolygonHierarchy(positions),
      height: baseHeight,
      extrudedHeight: roofHeight,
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
  return {
    primitive: new Primitive({
      geometryInstances: instances,
      appearance: new PerInstanceColorAppearance({
        translucent: false,
        closed: true,
        flat: false,
      }),
      asynchronous: true,
      allowPicking: false,
    }),
    baseElevation,
  };
}

export function hideOsmFallbackBuildings(viewer: Viewer, state: OsmFallbackState): void {
  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
    state.inFlightKey = null;
  }
  removeFallbackPrimitive(viewer, state);
  state.activeBuildings = null;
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

  const { focusLat, focusLon } = computeViewFocusLatLon(viewer, latDeg, lonDeg, cameraAltMeters);
  const cellKey = `${Math.round(focusLat / CELL_STEP_DEG)}:${Math.round(focusLon / CELL_STEP_DEG)}`;
  if (state.activeCellKey === cellKey && state.primitive) {
    // Re-seat buildings smoothly if high-resolution terrain elevation loaded after the vector tile
    const currH = viewer.scene.globe.getHeight(Cartographic.fromDegrees(focusLon, focusLat));
    if (
      Number.isFinite(currH) &&
      state.builtElevation !== null &&
      Math.abs((currH as number) - state.builtElevation) > 2.5 &&
      state.activeBuildings?.length
    ) {
      const rebuilt = buildPrimitiveForCell(viewer, state.activeBuildings, focusLat, focusLon);
      if (rebuilt && !viewer.isDestroyed()) {
        removeFallbackPrimitive(viewer, state);
        viewer.scene.primitives.add(rebuilt.primitive);
        state.primitive = rebuilt.primitive;
        state.activeCellKey = cellKey;
        state.builtElevation = rebuilt.baseElevation;
        pumpUntilPrimitiveReady(viewer, state, rebuilt.primitive);
      }
    }
    return;
  }

  if (state.inFlightKey === cellKey) return;
  if (state.abortController) state.abortController.abort();

  const controller = new AbortController();
  state.abortController = controller;
  state.inFlightKey = cellKey;

  try {
    const { x, y, fx, fy } = latLonToTileFrac(focusLat, focusLon, FALLBACK_TILE_ZOOM);
    const n = 1 << FALLBACK_TILE_ZOOM;
    const dx = fx < 0.35 ? -1 : fx > 0.65 ? 1 : 0;
    const dy = fy < 0.35 && y > 0 ? -1 : fy > 0.65 && y + 1 < n ? 1 : 0;
    const tileCoords: Array<[number, number]> = [[x, y]];
    if (dx !== 0) tileCoords.push([(x + dx + n) % n, y]);
    if (dy !== 0) tileCoords.push([x, y + dy]);
    if (dx !== 0 && dy !== 0) tileCoords.push([(x + dx + n) % n, y + dy]);

    const batches = await Promise.all(
      tileCoords.map(([tx, ty]) =>
        fetchVectorTileBuildings(state, FALLBACK_TILE_ZOOM, tx, ty, controller.signal),
      ),
    );
    if (controller.signal.aborted || viewer.isDestroyed()) return;

    const merged: ParsedBuilding[] = [];
    for (let i = 0; i < batches.length; i++) {
      for (let j = 0; j < batches[i].length; j++) {
        merged.push(batches[i][j]);
      }
    }

    const selected = selectBuildingsNearCamera(merged, focusLat, focusLon);
    removeFallbackPrimitive(viewer, state);
    const built = buildPrimitiveForCell(viewer, selected, focusLat, focusLon);
    if (built && !viewer.isDestroyed()) {
      viewer.scene.primitives.add(built.primitive);
      state.primitive = built.primitive;
      state.activeCellKey = cellKey;
      state.activeBuildings = selected;
      state.builtElevation = built.baseElevation;
      const tagged = selected.filter((b) => b.hasTaggedHeight).length;
      const msg =
        selected.length < 5
          ? `Sparse OSM building coverage (${selected.length} footprints in view)`
          : tagged * 10 < selected.length
          ? `OSM 3D footprints (${selected.length} in view · ${tagged} height-tagged · default massing)`
          : `OSM 3D footprints (${selected.length} in view · ${tagged} height-tagged)`;
      state.lastStatus = msg;
      onStatus?.(msg);
      pumpUntilPrimitiveReady(viewer, state, built.primitive, focusLat, focusLon, cellKey);
    } else {
      state.activeBuildings = null;
      const msg = 'OSM 3D fallback temporarily unavailable · showing satellite terrain';
      state.lastStatus = msg;
      onStatus?.(msg);
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.warn('Vector OSM 3D fallback unavailable:', err);
    }
  } finally {
    if (state.inFlightKey === cellKey) {
      state.inFlightKey = null;
      state.abortController = null;
    }
  }
}

export function destroyOsmFallbackBuildings(viewer: Viewer, state: OsmFallbackState): void {
  hideOsmFallbackBuildings(viewer, state);
  state.tileCache.clear();
  state.tileOrder = [];
}
