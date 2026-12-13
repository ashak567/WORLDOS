/** ICAO Doc 8643 designators. A source model is never matched by family resemblance. */
export const TARGET_AIRCRAFT_TYPES = [
  'A319', 'A320', 'A321', 'A20N', 'A21N', 'A332', 'A333', 'A359', 'A388',
  'B738', 'B38M', 'B39M', 'B744', 'B748', 'B763', 'B772', 'B77W', 'B788', 'B789',
  'AT45', 'AT76', 'E170', 'E75L', 'E190', 'E195',
] as const;

export type AircraftLodTier = 'close' | 'medium' | 'far';

export type AircraftAsset = {
  /** A GLB validated against this precise type, with recorded dimensions/orientation. */
  icaoType: typeof TARGET_AIRCRAFT_TYPES[number];
  variantName?: string;
  pose?: 'airborne' | 'ground';
  /** Default/fallback GLB URL (medium LOD for safe initial streaming). */
  url: string;
  lods?: Record<AircraftLodTier, string>;
  scale: number;
  headingOffsetDegrees: number;
  license: string;
  attribution?: string;
  sourceUrl: string;
  sourceRevision: string;
  qaScreenshot: string;
  /** URI of editable geometry/materials and modification notices, if required by license. */
  sourceDistributionUrl?: string;
  noticeUrl?: string;
};

// Only assets that passed exact-variant, airborne XML gear retraction, neutral-livery trademark review,
// multi-angle Cesium render QA, and multi-LOD optimization are admitted here.
export const ACCEPTED_AIRCRAFT_ASSETS: Readonly<Partial<Record<string, AircraftAsset>>> = Object.freeze({
  A320: {
    icaoType: 'A320',
    variantName: 'Airbus A320-216 (CFM56-5B, Wingtip Fence)',
    pose: 'airborne',
    url: '/models/aircraft/A320-airborne-medium.glb',
    lods: {
      close: '/models/aircraft/A320-airborne-close.glb',
      medium: '/models/aircraft/A320-airborne-medium.glb',
      far: '/models/aircraft/A320-airborne-far.glb',
    },
    scale: 1,
    headingOffsetDegrees: -90,
    license: 'GPL-2.0',
    attribution: 'Josh Davidson, Jonathan Redpath, merspieler, Matthew Maring, Thorsten Herrmann, Semir Gebran',
    sourceUrl: 'https://github.com/legoboyvdlp/A320-family',
    sourceRevision: '098c98403c0ddd126681ecf3cb10c1761494153d',
    qaScreenshot: 'docs/aircraft/a320-airborne-side-preview.png',
    sourceDistributionUrl: 'https://github.com/ashak567/WORLDOS/tree/feat/aircraft-asset-library/scripts',
    noticeUrl: '/models/aircraft/NOTICE.txt',
  },
  B738: {
    icaoType: 'B738',
    variantName: 'Boeing 737-800 (Blended Winglets, CFM56-7B)',
    pose: 'airborne',
    url: '/models/aircraft/B738-airborne-medium.glb',
    lods: {
      close: '/models/aircraft/B738-airborne-close.glb',
      medium: '/models/aircraft/B738-airborne-medium.glb',
      far: '/models/aircraft/B738-airborne-far.glb',
    },
    scale: 1,
    headingOffsetDegrees: -90,
    license: 'GPL-2.0',
    attribution: 'David Culp, Syd Adams, Innis Cunningham, Michael Soitanen, Jonathan Redpath, Israel Hernandez',
    sourceUrl: 'https://github.com/FGMEMBERS/737-800',
    sourceRevision: '9126249dd0236479ad723f3e7c4c7139455c7d81',
    qaScreenshot: 'docs/aircraft/b738-airborne-side-preview.png',
    sourceDistributionUrl: 'https://github.com/ashak567/WORLDOS/tree/feat/aircraft-asset-library/scripts',
    noticeUrl: '/models/aircraft/NOTICE.txt',
  },
});

export type VerifiedTypeAttributes = {
  icao_type_designator?: string | null;
  icao_type_source?: string | null;
  icao_type_evidence_locator?: string | null;
  icao_type_verified?: boolean;
  icao_type_conflict?: boolean;
};

export function resolveExactAircraftAsset(
  attributes: VerifiedTypeAttributes | null | undefined,
  assets: Readonly<Partial<Record<string, AircraftAsset>>>,
  truthClass: string = 'OBSERVED',
): AircraftAsset | null {
  if (String(truthClass).toUpperCase() === 'SIMULATED') return null;
  if (attributes?.icao_type_conflict) return null;
  if (!attributes?.icao_type_verified || !attributes.icao_type_source?.trim() || !attributes.icao_type_evidence_locator?.trim()) {
    return null;
  }
  const code = attributes.icao_type_designator?.trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{4}$/.test(code)) return null;
  const asset = assets[code];
  return asset?.icaoType === code ? asset : null;
}

export function exactAircraftAsset(
  attributes: VerifiedTypeAttributes | null | undefined,
  truthClass: string = 'OBSERVED',
): AircraftAsset | null {
  return resolveExactAircraftAsset(attributes, ACCEPTED_AIRCRAFT_ASSETS, truthClass);
}
