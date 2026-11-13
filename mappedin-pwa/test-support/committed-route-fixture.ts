import type { RouteCoordinate } from '../src/types';
import { coordinateTransformationService as geometry } from '../src/routing/coordinate-transformation-service';
import { segmentHorizontalMeters } from '../src/utils/geo-math';

export function offset(origin: RouteCoordinate, meters: { east: number; north: number }): RouteCoordinate {
  const latitude = origin.latitude + meters.north / 6371000 * 180 / Math.PI;
  const longitude = origin.longitude + meters.east / (6371000 * Math.cos(origin.latitude * Math.PI / 180)) * 180 / Math.PI;
  return { ...origin, latitude, longitude };
}
/** Explicit accepted progress supplied by tests; no sensors or simulated navigation in the app. */
export class CommittedRouteFixture {
  progress = 0;
  readonly cumulative: number[] = [0];
  readonly length: number;
  constructor(readonly path: RouteCoordinate[]) {
    for (let i = 1; i < path.length; i++) this.cumulative.push(this.cumulative[i - 1] + segmentHorizontalMeters(path[i - 1], path[i]));
    this.length = this.cumulative.at(-1)!;
  }
  commit(event: { meters: number; sequence?: number; timestamp?: number }): void {
    this.progress = Math.min(this.length, this.progress + event.meters);
  }
  get remaining(): number { return Math.max(0, this.length - this.progress); }
  get arrived(): boolean { return this.progress >= this.length; }
  at(): RouteCoordinate {
    return geometry.snapAtDistanceAlongPath(this.path, this.progress)!;
  }
}
