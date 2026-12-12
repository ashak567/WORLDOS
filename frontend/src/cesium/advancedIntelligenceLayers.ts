/**
 * Advanced CesiumJS geospatial intelligence visualizations:
 * - Theoretical satellite horizon swath & viewing cone (DERIVED geometry)
 * - Deterministic observation density heatmap overlay (DERIVED aggregation)
 */
import {
  Cartesian3,
  Color,
  ColorMaterialProperty,
  ConstantProperty,
  CustomDataSource,
  PolylineDashMaterialProperty,
  Rectangle,
  SingleTileImageryProvider,
} from 'cesium';

const EARTH_RADIUS_M = 6_371_000;

export interface SatelliteFootprintGeometry {
  horizonRadiusMeters: number;
  maxCentralAngleDeg: number;
  swathDiameterKm: number;
}

/** Compute theoretical geometric line-of-sight horizon footprint from altitude alone. */
export function computeSatelliteHorizonFootprint(altitudeKm: number): SatelliteFootprintGeometry {
  const safeAltKm = Math.max(100, altitudeKm);
  const ratio = EARTH_RADIUS_M / (EARTH_RADIUS_M + safeAltKm * 1000);
  const centralAngleRad = Math.acos(Math.max(-1, Math.min(1, ratio)));
  const horizonRadiusMeters = Math.max(50_000, Math.sin(centralAngleRad) * EARTH_RADIUS_M);
  return {
    horizonRadiusMeters,
    maxCentralAngleDeg: (centralAngleRad * 180) / Math.PI,
    swathDiameterKm: (2 * centralAngleRad * EARTH_RADIUS_M) / 1000,
  };
}

export function addSatelliteCoverageEntities(
  source: CustomDataSource,
  name: string,
  lon: number,
  lat: number,
  altKm: number,
  accentHex = '#00e5ff',
): SatelliteFootprintGeometry {
  const footprint = computeSatelliteHorizonFootprint(altKm);
  const accent = Color.fromCssColorString(accentHex);

  source.entities.add({
    name: `${name} · Theoretical LOS Horizon`,
    position: Cartesian3.fromDegrees(lon, lat, 0),
    ellipse: {
      semiMajorAxis: footprint.horizonRadiusMeters,
      semiMinorAxis: footprint.horizonRadiusMeters,
      height: 0,
      material: accent.withAlpha(0.08),
      outline: true,
      outlineColor: accent.withAlpha(0.55),
      outlineWidth: 1.5,
    },
  });

  // Nadir projection beam (satellite -> sub-satellite Earth surface point)
  source.entities.add({
    name: `${name} · Nadir Vector`,
    polyline: {
      positions: [
        Cartesian3.fromDegrees(lon, lat, Math.max(120_000, altKm * 1000)),
        Cartesian3.fromDegrees(lon, lat, 0),
      ],
      width: 1.5,
      material: new PolylineDashMaterialProperty({
        color: accent.withAlpha(0.45),
        dashLength: 14,
      }),
    },
  });

  // Sensor viewing cone envelope (subtle wireframe/translucent frustum)
  const satAltM = Math.max(120_000, altKm * 1000);
  source.entities.add({
    name: `${name} · Theoretical Sensor Cone (DERIVED)`,
    position: Cartesian3.fromDegrees(lon, lat, satAltM * 0.5),
    cylinder: {
      length: satAltM,
      topRadius: 1500,
      bottomRadius: Math.min(footprint.horizonRadiusMeters * 0.35, 1_800_000),
      material: new ColorMaterialProperty(accent.withAlpha(0.05)),
      outline: false,
      slices: 24,
    },
  });

  return footprint;
}

export interface DensityPoint {
  latitude: number;
  longitude: number;
  weight?: number;
}

export interface DensityHeatmapResult {
  dataUrl: string;
  pointCount: number;
  maxBinCount: number;
  binDegrees: number;
}

/** Render a deterministic global 2-degree grid density heatmap purely from observed points. */
export function buildObservationDensityHeatmap(points: DensityPoint[]): DensityHeatmapResult | null {
  if (!points.length || typeof document === 'undefined') return null;

  const cols = 180; // 2 deg longitude bins
  const rows = 90;  // 2 deg latitude bins
  const grid = new Float32Array(cols * rows);
  let validCount = 0;

  for (const pt of points) {
    if (!Number.isFinite(pt.latitude) || !Number.isFinite(pt.longitude)) continue;
    if (pt.latitude < -90 || pt.latitude > 90 || pt.longitude < -180 || pt.longitude > 180) continue;
    const x = Math.max(0, Math.min(cols - 1, Math.floor(((pt.longitude + 180) / 360) * cols)));
    const y = Math.max(0, Math.min(rows - 1, Math.floor(((90 - pt.latitude) / 180) * rows)));
    const w = pt.weight ?? 1;
    // Spread softly to immediate neighbors for legible regional density
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= rows) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = (x + dx + cols) % cols;
        const falloff = dx === 0 && dy === 0 ? 1.0 : dx === 0 || dy === 0 ? 0.45 : 0.25;
        grid[ny * cols + nx] += w * falloff;
      }
    }
    validCount++;
  }

  if (validCount === 0) return null;
  let maxVal = 0;
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] > maxVal) maxVal = grid[i];
  }
  if (maxVal <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = cols * 2;
  canvas.height = rows * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(cols, rows);
  const d = imgData.data;
  const logMax = Math.log1p(maxVal);

  for (let i = 0; i < grid.length; i++) {
    const val = grid[i];
    if (val <= 0.05) continue;
    const norm = Math.min(1, Math.log1p(val) / logMax);
    let r = 0;
    let g = 0;
    let b = 0;
    if (norm < 0.45) {
      const t = norm / 0.45;
      r = Math.round(14 * (1 - t) + 6 * t);
      g = Math.round(165 * (1 - t) + 214 * t);
      b = Math.round(233 * (1 - t) + 180 * t);
    } else if (norm < 0.78) {
      const t = (norm - 0.45) / 0.33;
      r = Math.round(6 * (1 - t) + 251 * t);
      g = Math.round(214 * (1 - t) + 191 * t);
      b = Math.round(180 * (1 - t) + 36 * t);
    } else {
      const t = (norm - 0.78) / 0.22;
      r = 251;
      g = Math.round(191 * (1 - t) + 68 * t);
      b = Math.round(36 * (1 - t) + 68 * t);
    }
    const idx = i * 4;
    d[idx] = r;
    d[idx + 1] = g;
    d[idx + 2] = b;
    d[idx + 3] = Math.round(norm * 185);
  }

  const offscreen = document.createElement('canvas');
  offscreen.width = cols;
  offscreen.height = rows;
  const octx = offscreen.getContext('2d');
  if (!octx) return null;
  octx.putImageData(imgData, 0, 0);

  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(offscreen, 0, 0, canvas.width, canvas.height);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    pointCount: validCount,
    maxBinCount: Math.round(maxVal),
    binDegrees: 2,
  };
}

export async function createDensityHeatmapProvider(
  result: DensityHeatmapResult,
): Promise<SingleTileImageryProvider> {
  return SingleTileImageryProvider.fromUrl(result.dataUrl, {
    rectangle: Rectangle.MAX_VALUE,
    credit: `WORLDOS Derived Spatial Density (${result.pointCount} points, ${result.binDegrees}° bins)`,
  });
}

export function clearSatelliteEntitiesFromSource(source: CustomDataSource): void {
  source.entities.removeAll();
}

export function setLineWidthSafe(entity: any, width: number): void {
  if (entity?.polyline) {
    entity.polyline.width = new ConstantProperty(width);
  }
}
