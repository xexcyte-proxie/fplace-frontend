import type { RoutePayload } from '../../types';
import type { FplacesPositionFrame, NavigationArrivalEvidence } from '../types';
import { haversineMeters } from '../../utils/geo-math';
import { hasArrivedAtDestination } from '../../routing/route-progress';
import { isUsableLiveFix } from './live-fix-quality';

export interface ArrivalCheckpoint { key: string; lastAt: number | null; since: number; count: number }
export class LiveArrivalPolicy {
  private state: ArrivalCheckpoint = { key: '', lastAt: null, since: 0, count: 0 };
  reset(): void { this.state = { key: '', lastAt: null, since: 0, count: 0 }; }
  checkpoint(): ArrivalCheckpoint { return { ...this.state }; }
  restore(state: ArrivalCheckpoint): void { this.state = { ...state }; }
  observe(route: RoutePayload, raw: FplacesPositionFrame | null, along: number, offRoute: number, now: number): NavigationArrivalEvidence {
    const destination = route.destination ?? route.pathCoordinates.at(-1);
    const distance = raw && destination ? haversineMeters(raw, destination) : null;
    const output = (status: NavigationArrivalEvidence['status'], reason: string, basis: NavigationArrivalEvidence['basis']): NavigationArrivalEvidence => ({
      status, reason, basis, routeId: route.routeId, routeVersion: route.routeVersion,
      positionTimestamp: raw?.timestamp ?? null, consecutiveObservations: this.state.count, distanceToDestinationMeters: distance,
    });
    const total = route.distanceMeters ?? 0;
    const near = raw && destination && total > 0 && isUsableLiveFix(raw, now) && raw.accuracy <= 10 &&
      Number.isFinite(offRoute) && offRoute >= 0 && offRoute <= 4 && distance != null &&
      distance <= Math.max(4, raw.accuracy) && Number.isFinite(along) && along >= 0 && along <= total;
    if (!near) { this.reset(); return output('unavailable', 'destination-evidence-insufficient', 'none'); }
    const q = raw.localizationQualification, floor = raw.floorEvidence;
    const qualified = !['gps','physical-gps-transformed','simulator','unknown'].includes(raw.source) && q &&
      ['qualified-indoor-provider','surveyed-checkpoint'].includes(q.method) && q.evidenceId && route.mapId && q.mapId === route.mapId &&
      q.coverage === 'inside' && Number.isFinite(q.observedAt) && Number.isFinite(q.validUntil) &&
      q.observedAt <= now + 1000 && now - q.observedAt <= 15000 && q.validUntil >= now &&
      Number.isFinite(q.maxPositionErrorMeters) && q.maxPositionErrorMeters > 0 && raw.accuracy <= q.maxPositionErrorMeters &&
      Number.isFinite(q.maxCrossTrackMeters) && offRoute <= q.maxCrossTrackMeters &&
      Number.isFinite(q.minFloorConfidence) && q.minFloorConfidence > 0 && q.minFloorConfidence <= 1 &&
      destination.floorId && floor && q.floor && floor.floorId === destination.floorId && q.floor.floorId === floor.floorId &&
      ['provider','surveyed-checkpoint'].includes(floor.provenance) && ['provider','surveyed-checkpoint'].includes(q.floor.provenance) &&
      floor.confidence != null && floor.confidence >= q.minFloorConfidence && floor.confidence <= 1 &&
      q.floor.confidence != null && q.floor.confidence >= q.minFloorConfidence && q.floor.confidence <= 1 &&
      distance! + raw.accuracy <= 4 && hasArrivedAtDestination({totalPathMeters:total, alongPathMeters:along, offRouteMeters:offRoute});
    const key = `${route.routeId}|${route.routeVersion}|${raw.source}|${raw.localizationQualification?.evidenceId || ''}|${qualified ? 'qualified' : 'estimated'}`;
    if (key !== this.state.key || this.state.lastAt == null || raw.timestamp! - this.state.lastAt > 5000) {
      this.state = { key, lastAt: raw.timestamp!, since: raw.timestamp!, count: 1 };
    } else if (raw.timestamp! > this.state.lastAt) { this.state.count++; this.state.lastAt = raw.timestamp!; }
    if (this.state.count < 3 || raw.timestamp! - this.state.since < 2000)
      return output('unavailable', 'awaiting-consistent-destination-observations', 'gps-estimate');
    return qualified ? output('qualified','consistent-qualified-destination-position','qualified-location')
      : output('candidate','confirm-destination-on-map','gps-estimate');
  }
}
