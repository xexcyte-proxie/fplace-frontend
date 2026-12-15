import type { RouteCoordinate } from '../types';
import { geoToLocalMeters } from '../utils/geo-math';

/** A spur doubles back at least this sharply (degrees between the two legs). */
const SPUR_MIN_TURN_DEG = 150;
/** ...and its return leg runs back along the outbound leg within this many metres. */
const SPUR_LATERAL_TOLERANCE_M = 0.35;

/**
 * Removes dead-end spurs: a point the route walks out to and straight back from.
 *
 * Mappedin directions can run past the destination's door to the nearest path node
 * and then return to the door (seen as a 0.8 m overshoot ending in a 180° turn). On
 * that return leg progress briefly runs backwards and the AR trail draws a chevron
 * pointing back at the user. Dropping the spur's tip leaves the same walked line,
 * ending exactly at the destination.
 *
 * Only same-floor points are touched; a legitimate U-turn has its legs further apart
 * than the tolerance and is kept.
 */
export function removeRouteSpurs<T extends RouteCoordinate>(path: T[]): T[] {
  if (!Array.isArray(path) || path.length < 3) return path;
  const out = path.filter((p, i) => i === 0 || !samePoint(p, path[i - 1]));
  let changed = out.length !== path.length;
  for (let i = 1; i < out.length - 1; ) {
    if (isSpurTip(out[i - 1], out[i], out[i + 1])) {
      out.splice(i, 1);
      changed = true;
      // The new corner at i-1 may itself be a spur tip now.
      i = Math.max(1, i - 1);
    } else {
      i++;
    }
  }
  return changed ? out : path;
}

function samePoint(a: RouteCoordinate, b: RouteCoordinate): boolean {
  return a.latitude === b.latitude && a.longitude === b.longitude && a.floorId === b.floorId;
}

function isSpurTip(a: RouteCoordinate, tip: RouteCoordinate, c: RouteCoordinate): boolean {
  if (a.floorId !== tip.floorId || tip.floorId !== c.floorId) return false;
  const out = geoToLocalMeters(tip, a);
  const back = geoToLocalMeters(tip, c);
  const outLen = Math.hypot(out.x, out.z);
  const backLen = Math.hypot(back.x, back.z);
  if (!(outLen > 1e-3) || !(backLen > 1e-3)) return false;
  // Angle between the leg into the tip (a→tip) and the leg out of it (tip→c).
  const cos = -(out.x * back.x + out.z * back.z) / (outLen * backLen);
  if (cos > Math.cos((SPUR_MIN_TURN_DEG * Math.PI) / 180)) return false;
  // The shorter leg must lie along the longer one, so removing the tip keeps the line.
  const [long, short, longLen] = outLen >= backLen ? [out, back, outLen] : [back, out, backLen];
  const along = (short.x * long.x + short.z * long.z) / longLen;
  const lateral = Math.abs(short.x * long.z - short.z * long.x) / longLen;
  return along >= 0 && along <= longLen && lateral <= SPUR_LATERAL_TOLERANCE_M;
}
