import { Ellipsoid } from 'cesium';

type Vector = { x: number; y: number; z: number };

/** Unit-sphere horizon test in WGS84 scaled space; independent of depth buffers. */
export function aboveWgs84Horizon(cameraScaled: Vector, worldPosition: Vector): boolean {
  const inv = Ellipsoid.WGS84.oneOverRadii;
  const x = worldPosition.x * inv.x - cameraScaled.x;
  const y = worldPosition.y * inv.y - cameraScaled.y;
  const z = worldPosition.z * inv.z - cameraScaled.z;
  const distanceSquared = x*x + y*y + z*z;
  const horizonSquared = cameraScaled.x**2 + cameraScaled.y**2 + cameraScaled.z**2 - 1;
  const towardCenter = -(x*cameraScaled.x + y*cameraScaled.y + z*cameraScaled.z);
  if (distanceSquared === 0) return true;
  return !(horizonSquared < 0 ? towardCenter > 0 : towardCenter > horizonSquared && towardCenter*towardCenter / distanceSquared > horizonSquared);
}
