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
        resolutionScale: isMobile ? 1.15 : 1.35,
        msaaSamples: isMobile ? 1 : 2,
        maximumScreenSpaceError: isMobile ? 1.5 : 1.25,
        enableHdr: true,
        perFragmentAtmosphere: true,
        enableShadows: true,
        enableVolumetricClouds: true,
        cloudViewSteps: 24,
        cloudLightSteps: 3,
        cloudTextureScale: isMobile ? 0.28 : 0.36,
        enableOsmBuildings: true,
        enableAtmosphere: true,
      };
    case 'high':
      return {
        profile: 'high',
        label: 'HIGH',
        resolutionScale: 1.0,
        msaaSamples: 1,
        maximumScreenSpaceError: isMobile ? 1.8 : 1.5,
        enableHdr: true,
        perFragmentAtmosphere: true,
        enableShadows: false,
        enableVolumetricClouds: true,
        cloudViewSteps: 14,
        cloudLightSteps: 2,
        cloudTextureScale: isMobile ? 0.24 : 0.30,
        enableOsmBuildings: true,
        enableAtmosphere: true,
      };
    case 'medium':
      return {
        profile: 'medium',
        label: 'MEDIUM',
        resolutionScale: 1.0,
        msaaSamples: 1,
        maximumScreenSpaceError: 1.9,
        enableHdr: true,
        perFragmentAtmosphere: false,
        enableShadows: false,
        enableVolumetricClouds: true,
        cloudViewSteps: 10,
        cloudLightSteps: 1,
        cloudTextureScale: isMobile ? 0.22 : 0.28,
        enableOsmBuildings: true,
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
const scratchSurfacePos = new Cartesian3();
const scratchGlobeRayleigh = new Cartesian3(5.5e-6, 13.0e-6, 22.4e-6);
const scratchGlobeMie = new Cartesian3(21e-6, 21e-6, 21e-6);
const scratchSkyRayleigh = new Cartesian3(5.5e-6, 13.0e-6, 22.4e-6);
const scratchSkyMie = new Cartesian3(21e-6, 21e-6, 21e-6);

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
    Cartesian3.fromDegrees(lonDeg, latDeg, 0, viewer.scene.globe.ellipsoid, scratchSurfacePos);
    const up = viewer.scene.globe.ellipsoid.geodeticSurfaceNormal(scratchSurfacePos, scratchSurfaceNormal);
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
  const daylightWeight = smoothstep(-5, 16, solarElevationDeg);

  // Earth Rayleigh scattering calibrated for natural ocean-blue scatter & warm limb sunset
  Cartesian3.fromElements(5.5e-6, 13.0e-6, 22.4e-6, scratchGlobeRayleigh);
  Cartesian3.fromElements(
    mix(21e-6, 29e-6, goldenWeight),
    mix(21e-6, 24e-6, goldenWeight),
    21e-6,
    scratchGlobeMie,
  );
  globe.atmosphereRayleighCoefficient = scratchGlobeRayleigh;
  globe.atmosphereMieCoefficient = scratchGlobeMie;
  globe.atmosphereRayleighScaleHeight = 10000;
  globe.atmosphereMieScaleHeight = mix(3400, 4600, goldenWeight);
  globe.atmosphereMieAnisotropy = mix(0.82, 0.90, goldenWeight);
  globe.atmosphereLightIntensity = mix(15.5, 22.5, spaceFactor);
  globe.atmosphereBrightnessShift = mix(0.14 + 0.10 * daylightWeight + 0.06 * lowAltFactor, 0.03, spaceFactor);
  globe.atmosphereSaturationShift = mix(0.06, 0.02, spaceFactor);
  globe.atmosphereHueShift = goldenWeight * 0.018;

  if (scene.atmosphere) {
    scene.atmosphere.dynamicLighting = DynamicAtmosphereLightingType.SUNLIGHT;
  }

  if (scene.skyAtmosphere) {
    scene.skyAtmosphere.show = true;
    scene.skyAtmosphere.perFragmentAtmosphere = preset.perFragmentAtmosphere;
    Cartesian3.fromElements(5.5e-6, 13.0e-6, 22.4e-6, scratchSkyRayleigh);
    Cartesian3.fromElements(
      mix(21e-6, 29e-6, goldenWeight),
      mix(21e-6, 24e-6, goldenWeight),
      21e-6,
      scratchSkyMie,
    );
    scene.skyAtmosphere.atmosphereRayleighCoefficient = scratchSkyRayleigh;
    scene.skyAtmosphere.atmosphereMieCoefficient = scratchSkyMie;
    scene.skyAtmosphere.atmosphereRayleighScaleHeight = 10000;
    scene.skyAtmosphere.atmosphereMieScaleHeight = mix(3400, 4600, goldenWeight);
    scene.skyAtmosphere.atmosphereMieAnisotropy = mix(0.84, 0.91, goldenWeight);
    scene.skyAtmosphere.atmosphereLightIntensity = mix(15.5, 23.0, spaceFactor);
    scene.skyAtmosphere.brightnessShift = mix(0.16 + 0.14 * daylightWeight + 0.06 * lowAltFactor, 0.12, spaceFactor);
    scene.skyAtmosphere.saturationShift = mix(0.10, 0.05, spaceFactor);
    scene.skyAtmosphere.hueShift = goldenWeight * 0.022;
  }

  if (scene.fog) {
    scene.fog.enabled = true;
    scene.fog.density = isCockpit
      ? 0.000018
      : mix(0.000016, 0.000072, lowAltFactor);
    scene.fog.visualDensityScalar = isCockpit
      ? 0.14
      : mix(0.06, 0.24, lowAltFactor);
    scene.fog.screenSpaceErrorFactor = isCockpit ? 1.1 : 1.6;
    scene.fog.minimumBrightness = isCockpit ? 0.28 : mix(0.14, 0.34, daylightWeight) + goldenWeight * 0.08;
  }

  if (scene.skyBox) scene.skyBox.show = true;
  if (scene.sun) scene.sun.show = true;

  return { regime, solarElevationDeg };
}
