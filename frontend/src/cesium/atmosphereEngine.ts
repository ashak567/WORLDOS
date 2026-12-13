/**
 * Continuous planetary atmosphere, lighting, and adaptive quality engine for CesiumJS.
 * Operates strictly in 3D-globe mode with smooth transitions from outer space to ground.
 */
import {
  Cartesian3,
  DynamicAtmosphereLightingType,
  JulianDate,
  Math as CesiumMath,
  Matrix3,
  Simon1994PlanetaryPositions,
  Transforms,
  Viewer,
} from 'cesium';

export type GraphicsQualityProfile = 'ultra' | 'high' | 'medium' | 'low' | 'off';

export type SunTimeOfDayMode =
  | 'live'
  | 'sunrise'
  | 'daylight'
  | 'golden-hour'
  | 'sunset'
  | 'twilight'
  | 'night';

export type AtmosphereRegime =
  | 'OUTER SPACE'
  | 'STRATOSPHERE'
  | 'CLOUD LAYER'
  | 'LOWER ATMOSPHERE'
  | 'SURFACE';

export interface QualityPresetConfig {
  profile: GraphicsQualityProfile;
  label: string;
  resolutionScale: number;
  msaaSamples: number;
  maximumScreenSpaceError: number;
  enableHdr: boolean;
  perFragmentAtmosphere: boolean;
  enableShadows: boolean;
  enableVolumetricClouds: boolean;
  cloudViewSteps: number;
  cloudLightSteps: number;
  cloudTextureScale: number;
  enableOsmBuildings: boolean;
  enableAtmosphere: boolean;
}

export interface AtmosphereTelemetry {
  regime: AtmosphereRegime;
  cameraAltKm: number;
  solarElevationDeg: number;
  quality: GraphicsQualityProfile;
  timeMode: SunTimeOfDayMode;
  fps: number;
  volumetricActive: boolean;
  renderScale?: number;
  adaptiveLevel?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function getQualitySettings(
  profile: GraphicsQualityProfile,
  isMobile: boolean,
  isSoftwareRenderer = false,
): QualityPresetConfig {
  const effective = isSoftwareRenderer && (profile === 'ultra' || profile === 'high') ? 'medium' : profile;
  switch (effective) {
    case 'ultra':
      return {
        profile: 'ultra',
        label: 'ULTRA',
        resolutionScale: isMobile ? 1.15 : 1.5,
        msaaSamples: isMobile ? 1 : 4,
        maximumScreenSpaceError: isMobile ? 1.5 : 1.15,
        enableHdr: true,
        perFragmentAtmosphere: true,
        enableShadows: true,
        enableVolumetricClouds: true,
        cloudViewSteps: 44,
        cloudLightSteps: 6,
        cloudTextureScale: 0.45,
        enableOsmBuildings: true,
        enableAtmosphere: true,
      };
    case 'high':
      return {
        profile: 'high',
        label: 'HIGH',
        resolutionScale: 1.0,
        msaaSamples: 1,
        maximumScreenSpaceError: isMobile ? 1.8 : 1.45,
        enableHdr: true,
        perFragmentAtmosphere: true,
        enableShadows: true,
        enableVolumetricClouds: true,
        cloudViewSteps: 24,
        cloudLightSteps: 3,
        cloudTextureScale: 0.4,
        enableOsmBuildings: true,
        enableAtmosphere: true,
      };
    case 'medium':
      return {
        profile: 'medium',
        label: 'MEDIUM',
        resolutionScale: 0.9,
        msaaSamples: 1,
        maximumScreenSpaceError: 2.0,
        enableHdr: true,
        perFragmentAtmosphere: false,
        enableShadows: false,
        enableVolumetricClouds: true,
        cloudViewSteps: 16,
        cloudLightSteps: 2,
        cloudTextureScale: 0.32,
        enableOsmBuildings: false,
        enableAtmosphere: true,
      };
    case 'low':
      return {
        profile: 'low',
        label: 'LOW',
        resolutionScale: isMobile ? 0.75 : 0.8,
        msaaSamples: 1,
        maximumScreenSpaceError: 2.5,
        enableHdr: false,
        perFragmentAtmosphere: false,
        enableShadows: false,
        enableVolumetricClouds: false,
        cloudViewSteps: 0,
        cloudLightSteps: 0,
        cloudTextureScale: 0,
        enableOsmBuildings: false,
        enableAtmosphere: true,
      };
    case 'off':
    default:
      return {
        profile: 'off',
        label: 'OFF',
        resolutionScale: 1.0,
        msaaSamples: 1,
        maximumScreenSpaceError: 2.2,
        enableHdr: false,
        perFragmentAtmosphere: false,
        enableShadows: false,
        enableVolumetricClouds: false,
        cloudViewSteps: 0,
        cloudLightSteps: 0,
        cloudTextureScale: 0,
        enableOsmBuildings: false,
        enableAtmosphere: false,
      };
  }
}

export function getAtmosphereRegime(cameraAltMeters: number): AtmosphereRegime {
  if (cameraAltMeters >= 250_000) return 'OUTER SPACE';
  if (cameraAltMeters >= 45_000) return 'STRATOSPHERE';
  if (cameraAltMeters >= 9_000) return 'CLOUD LAYER';
  if (cameraAltMeters >= 1_500) return 'LOWER ATMOSPHERE';
  return 'SURFACE';
}

export function computeJulianDateForSunMode(
  mode: SunTimeOfDayMode,
  lonDeg: number,
  latDeg = 20,
): JulianDate {
  const now = new Date();
  if (mode === 'live') {
    return JulianDate.fromDate(now);
  }
  // Approximate seasonal solar declination so sunrise/golden-hour/sunset track daylight hours across latitudes
  const startOfYear = Date.UTC(now.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((now.getTime() - startOfYear) / 86_400_000) + 1;
  const declRad = CesiumMath.toRadians(23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81)));
  const clampedLatRad = CesiumMath.toRadians(clamp(latDeg, -62, 62));
  const cosHourAngle = clamp(-Math.tan(clampedLatRad) * Math.tan(declRad), -0.88, 0.88);
  const halfDayHours = CesiumMath.toDegrees(Math.acos(cosHourAngle)) / 15;

  const targetLocalHour: Record<Exclude<SunTimeOfDayMode, 'live'>, number> = {
    sunrise: 12.0 - halfDayHours * 0.92,
    daylight: 12.15,
    'golden-hour': 12.0 + halfDayHours * 0.82,
    sunset: 12.0 + halfDayHours * 0.96,
    twilight: 12.0 + Math.min(11.5, halfDayHours * 1.07),
    night: 0.0,
  };
  const utcHours = ((targetLocalHour[mode] - lonDeg / 15) % 24 + 24) % 24;
  const hour = Math.floor(utcHours);
  const minute = Math.floor((utcHours - hour) * 60);
  const simulated = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0),
  );
  return JulianDate.fromDate(simulated);
}

const scratchSunPos = new Cartesian3();
const scratchSurfaceNormal = new Cartesian3();
const scratchIcrfToFixed = new Matrix3();

export function estimateSolarElevationDeg(
  viewer: Viewer,
  julianDate: JulianDate,
  latDeg: number,
  lonDeg: number,
): number {
  try {
    Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(julianDate, scratchSunPos);
    const icrfToFixed = Transforms.computeIcrfToFixedMatrix(julianDate, scratchIcrfToFixed);
    if (icrfToFixed) {
      Matrix3.multiplyByVector(icrfToFixed, scratchSunPos, scratchSunPos);
    }
    const sunDirNorm = Cartesian3.normalize(scratchSunPos, scratchSunPos);
    const surfacePos = Cartesian3.fromDegrees(lonDeg, latDeg, 0);
    const up = viewer.scene.globe.ellipsoid.geodeticSurfaceNormal(surfacePos, scratchSurfaceNormal);
    const dotVal = clamp(Cartesian3.dot(sunDirNorm, up), -1, 1);
    return CesiumMath.toDegrees(Math.asin(dotVal));
  } catch {
    return 35;
  }
}

export function applyContinuousAtmosphere(
  viewer: Viewer,
  cameraAltMeters: number,
  preset: QualityPresetConfig,
  timeMode: SunTimeOfDayMode,
  latDeg: number,
  lonDeg: number,
  isCockpit: boolean,
): { regime: AtmosphereRegime; solarElevationDeg: number } {
  const scene = viewer.scene;
  const globe = scene.globe;

  const julian = isCockpit
    ? computeJulianDateForSunMode('daylight', lonDeg, latDeg)
    : computeJulianDateForSunMode(timeMode, lonDeg, latDeg);
  viewer.clock.currentTime = julian;
  viewer.clock.shouldAnimate = false;

  const solarElevationDeg = estimateSolarElevationDeg(viewer, julian, latDeg, lonDeg);
  const regime = getAtmosphereRegime(cameraAltMeters);

  if (!preset.enableAtmosphere) {
    scene.highDynamicRange = false;
    globe.enableLighting = false;
    globe.showGroundAtmosphere = false;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = false;
    if (scene.fog) scene.fog.enabled = false;
    return { regime, solarElevationDeg };
  }

  scene.highDynamicRange = preset.enableHdr;
  globe.enableLighting = true;
  globe.showGroundAtmosphere = true;
  globe.dynamicAtmosphereLighting = true;
  globe.dynamicAtmosphereLightingFromSun = true;
  globe.maximumScreenSpaceError = isCockpit ? Math.min(preset.maximumScreenSpaceError, 1.35) : preset.maximumScreenSpaceError;

  const spaceFactor = smoothstep(35_000, 1_400_000, cameraAltMeters);
  const lowAltFactor = 1.0 - smoothstep(1_800, 95_000, cameraAltMeters);
  const goldenWeight = smoothstep(-6, 8, solarElevationDeg) * (1.0 - smoothstep(8, 28, solarElevationDeg));
  const daylightWeight = smoothstep(-4, 15, solarElevationDeg);

  // Earth Rayleigh scattering calibrated for natural ocean-blue scatter & warm limb sunset
  globe.atmosphereRayleighCoefficient = new Cartesian3(5.5e-6, 13.0e-6, 22.4e-6);
  globe.atmosphereMieCoefficient = new Cartesian3(
    mix(21e-6, 29e-6, goldenWeight),
    mix(21e-6, 24e-6, goldenWeight),
    21e-6,
  );
  globe.atmosphereRayleighScaleHeight = 10000;
  globe.atmosphereMieScaleHeight = mix(3200, 4400, goldenWeight);
  globe.atmosphereMieAnisotropy = mix(0.82, 0.91, goldenWeight);
  globe.atmosphereLightIntensity = mix(13.5, 22.0, spaceFactor);
  globe.atmosphereBrightnessShift = mix(0.06 * daylightWeight, 0.02, spaceFactor);
  globe.atmosphereSaturationShift = mix(0.08, 0.02, spaceFactor);
  globe.atmosphereHueShift = goldenWeight * 0.02;

  if (scene.atmosphere) {
    scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SUNLIGHT;
  }

  if (scene.skyAtmosphere) {
    scene.skyAtmosphere.show = true;
    scene.skyAtmosphere.perFragmentAtmosphere = preset.perFragmentAtmosphere;
    scene.skyAtmosphere.atmosphereRayleighCoefficient = new Cartesian3(5.5e-6, 13.0e-6, 22.4e-6);
    scene.skyAtmosphere.atmosphereMieCoefficient = new Cartesian3(
      mix(21e-6, 30e-6, goldenWeight),
      mix(21e-6, 25e-6, goldenWeight),
      21e-6,
    );
    scene.skyAtmosphere.atmosphereRayleighScaleHeight = 10000;
    scene.skyAtmosphere.atmosphereMieScaleHeight = mix(3200, 4600, goldenWeight);
    scene.skyAtmosphere.atmosphereMieAnisotropy = mix(0.84, 0.92, goldenWeight);
    scene.skyAtmosphere.atmosphereLightIntensity = mix(15.0, 24.0, spaceFactor);
    scene.skyAtmosphere.brightnessShift = mix(0.24 * daylightWeight, 0.14, spaceFactor);
    scene.skyAtmosphere.saturationShift = mix(0.14, 0.06, spaceFactor);
    scene.skyAtmosphere.hueShift = goldenWeight * 0.025;
  }

  if (scene.fog) {
    scene.fog.enabled = true;
    scene.fog.density = isCockpit
      ? 0.000022
      : mix(0.000022, 0.00016, lowAltFactor);
    scene.fog.visualDensityScalar = isCockpit
      ? 0.14
      : mix(0.06, 0.34, lowAltFactor);
    scene.fog.screenSpaceErrorFactor = isCockpit ? 1.1 : 1.8;
    scene.fog.minimumBrightness = isCockpit ? 0.25 : mix(0.03, 0.14, daylightWeight);
  }

  if (scene.skyBox) scene.skyBox.show = true;
  if (scene.sun) scene.sun.show = true;

  return { regime, solarElevationDeg };
}
