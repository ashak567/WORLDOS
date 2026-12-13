/** ICAO Doc 8643 designators. A source model is never matched by family resemblance. */
export const TARGET_AIRCRAFT_TYPES = [
  'A319', 'A320', 'A321', 'A20N', 'A21N', 'A332', 'A333', 'A359', 'A388',
  'B738', 'B38M', 'B39M', 'B744', 'B748', 'B763', 'B772', 'B77W', 'B788', 'B789',
  'AT45', 'AT76', 'E170', 'E75L', 'E190', 'E195',
] as const;

export type AircraftAsset = {
  /** A GLB validated against this precise type, with recorded dimensions/orientation. */
  icaoType: typeof TARGET_AIRCRAFT_TYPES[number];
  url: string;
  scale: number;
  headingOffsetDegrees: number;
  license: string;
  sourceUrl: string;
  sourceRevision: string;
  qaScreenshot: string;
  /** URI of editable geometry/materials and modification notices, if required by license. */
  sourceDistributionUrl?: string;
};

// Promotion gate: add only after license, close-up visual, dimensional, renderer,
// mobile-memory and corresponding-source reviews. No candidate currently passed.
export const ACCEPTED_AIRCRAFT_ASSETS: Readonly<Partial<Record<string, AircraftAsset>>> = Object.freeze({});

export type VerifiedTypeAttributes = {
  icao_type_designator?: string | null;
  icao_type_source?: string | null;
  icao_type_evidence_locator?: string | null;
  icao_type_verified?: boolean;
};

export function resolveExactAircraftAsset(
  attributes: VerifiedTypeAttributes | null | undefined,
  assets: Readonly<Partial<Record<string, AircraftAsset>>>,
): AircraftAsset | null {
  if (!attributes?.icao_type_verified || !attributes.icao_type_source?.trim() || !attributes.icao_type_evidence_locator?.trim()) return null;
  const code = attributes.icao_type_designator?.trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{4}$/.test(code)) return null;
  const asset = assets[code];
  return asset?.icaoType === code ? asset : null;
}

export function exactAircraftAsset(attributes: VerifiedTypeAttributes | null | undefined): AircraftAsset | null {
  return resolveExactAircraftAsset(attributes, ACCEPTED_AIRCRAFT_ASSETS);
}
