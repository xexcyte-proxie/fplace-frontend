import { describe, expect, it } from 'vitest';
import type { RouteCoordinate } from '../types';
import { bearingDegrees, haversineMeters } from '../utils/geo-math';
import { removeRouteSpurs } from './remove-route-spurs';

const ORIGIN = { latitude: 43.4634, longitude: -80.5239 };
const M_PER_DEG_LAT = 111_195;
/** A point `east` / `north` metres from a fixed origin. */
const at = (east: number, north: number, floorId = 'L1'): RouteCoordinate => ({
  latitude: ORIGIN.latitude + north / M_PER_DEG_LAT,
  longitude: ORIGIN.longitude + east / (M_PER_DEG_LAT * Math.cos((ORIGIN.latitude * Math.PI) / 180)),
  floorId,
});
const length = (path: RouteCoordinate[]) =>
  path.slice(1).reduce((sum, p, i) => sum + haversineMeters(path[i], p), 0);

describe('removeRouteSpurs', () => {
  it('drops the overshoot past the destination door (field log, 11 Dec)', () => {
    // The last metres of the logged route: north-east at 57°, 0.8 m past the door, then
    // straight back to it at 237°, where an AR chevron pointed at the user.
    const route = [at(57.98, 3.22), at(63.39, 15.24), at(66.81, 17.41), at(66.17, 16.99)];
    expect(bearingDegrees(route[2], route[3])).toBeCloseTo(237, 0);
    const trimmed = removeRouteSpurs(route);
    expect(trimmed).toEqual([route[0], route[1], route[3]]);
    // Ends at the destination, never heading back.
    expect(Math.abs(bearingDegrees(trimmed[1], trimmed[2]) - 57)).toBeLessThan(2);
    expect(length(route) - length(trimmed)).toBeCloseTo(2 * haversineMeters(route[2], route[3]), 1);
  });

  it('drops a spur at the start and in the middle of a route', () => {
    const start = [at(0, 0.8), at(0, 0), at(0, 10), at(5, 10)];
    expect(removeRouteSpurs(start)).toEqual([start[0], start[2], start[3]]);
    const middle = [at(0, 0), at(0, 10), at(0, 11.5), at(0, 10.2), at(6, 10.2)];
    expect(removeRouteSpurs(middle)).toEqual([middle[0], middle[1], middle[3], middle[4]]);
  });

  it('drops a spur made of several points and repeated points', () => {
    const route = [at(0, 0), at(0, 5), at(0, 5), at(0, 5.5), at(0, 6), at(0, 5.2)];
    expect(removeRouteSpurs(route)).toEqual([route[0], route[1], route[5]]);
  });

  it('keeps a real U-turn whose legs are apart, and ordinary sharp turns', () => {
    const uTurn = [at(0, 0), at(0, 6), at(2, 6), at(2, -8)];
    expect(removeRouteSpurs(uTurn)).toBe(uTurn);
    const hairpin = [at(0, 0), at(0, 6), at(1, 0)]; // 170° turn, legs 1 m apart at the end
    expect(removeRouteSpurs(hairpin)).toBe(hairpin);
    const corner = [at(0, 0), at(0, 10), at(10, 10)];
    expect(removeRouteSpurs(corner)).toBe(corner);
  });

  it('never removes a point where the floor changes', () => {
    const route = [at(0, 0), at(0, 5), at(0, 5, 'L2'), at(0, 4.5, 'L2')];
    expect(removeRouteSpurs(route)).toBe(route);
    const crossFloor = [at(0, 0), at(0, 5, 'L2'), at(0, 4, 'L2')];
    expect(removeRouteSpurs(crossFloor)).toBe(crossFloor);
  });

  it('leaves short and empty paths alone', () => {
    expect(removeRouteSpurs([])).toEqual([]);
    const two = [at(0, 0), at(0, 1)];
    expect(removeRouteSpurs(two)).toBe(two);
  });
});
