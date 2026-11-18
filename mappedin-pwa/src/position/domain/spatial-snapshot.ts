import '../../../../ar-nav/js/spatial-contract.js';
import type { FplacesPositionFrame, LiveMotionDecision, NavigationSpatialSnapshot, SpatialRoutePoint } from '../types';

export function buildSpatialSnapshot(input: {
  route: { routeId: string; routeVersion: number; mapId: string };
  raw: FplacesPositionFrame | null;
  projected: FplacesPositionFrame | null;
  committed: SpatialRoutePoint | null;
  display: SpatialRoutePoint | null;
  accepted: boolean;
  previousRaw?: FplacesPositionFrame | null;
  committedDeltaMeters?: number;
  movement?: LiveMotionDecision | null;
}): NavigationSpatialSnapshot {
  const delta = input.committedDeltaMeters ?? 0;
  const sameFix = input.raw && input.previousRaw && input.raw.latitude === input.previousRaw.latitude &&
    input.raw.longitude === input.previousRaw.longitude;
  return {
    schemaVersion: 1,
    routeId: input.route.routeId, routeVersion: input.route.routeVersion, mapId: input.route.mapId,
    raw: input.raw ? structuredClone(input.raw) : null,
    accepted: input.accepted,
    projected: input.projected && Number.isFinite(input.projected.offRouteMeters) ? {
      latitude: input.projected.latitude, longitude: input.projected.longitude, floorId: input.projected.floorId,
      alongPathMeters: input.projected.alongPathMeters, offRouteMeters: input.projected.offRouteMeters!,
      segmentIndex: input.projected.segmentIndex,
    } : null,
    committed: input.committed ? { ...input.committed } : null,
    display: input.display ? { ...input.display } : null,
    floor: input.raw?.floorEvidence ? { ...input.raw.floorEvidence } : {
      floorId: input.raw?.floorId ?? null, provenance: input.raw?.floorId ? 'unknown' : 'route-assumed', confidence: null,
    },
    qualification: input.raw?.localizationQualification ? structuredClone(input.raw.localizationQualification) : null,
    decision: { kind: input.movement
      ? delta !== 0 ? (input.movement.reason === 'user-confirmed-arrival' ? 'user-confirmed-correction' : 'estimated-movement')
        : Math.abs(input.movement.correctionMeters) > 0 ? 'position-correction' : 'unchanged'
      : Math.abs(delta) < 1e-6 ? 'unchanged' : sameFix ? 'position-correction' : 'route-position-update',
      committedDeltaMeters: delta, physicalMovementVerified: false },
  };
}
