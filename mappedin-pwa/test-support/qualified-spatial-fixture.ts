import { coordinateTransformationService } from '../src/routing/coordinate-transformation-service';
import type { RouteCoordinate } from '../src/types';
import type { HeadingObservation, NavigationSpatialSnapshot } from '../src/position/types';

/** Synthetic evidence for policy tests only; no production venue is qualified by this fixture. */
export function qualifiedSpatialFixture(now = Date.now()) {
  const route = { routeId: 'qualified-test-route', routeVersion: 1, mapId: 'surveyed-test-map',
    pathCoordinates: [{ latitude: 0, longitude: 0, floorId: 'A' }, { latitude: .0004, longitude: 0, floorId: 'A' }] };
  const floor = { floorId: 'A', provenance: 'provider' as const, confidence: .99 };
  const spatial: NavigationSpatialSnapshot = {
    schemaVersion: 1, routeId: route.routeId, routeVersion: route.routeVersion, mapId: route.mapId,
    raw: { latitude: 0, longitude: 0, accuracy: 2, timestamp: now, source: 'indoor_atlas', floorId: 'A', floorEvidence: floor },
    accepted: true,
    projected: { latitude: 0, longitude: 0, floorId: 'A', alongPathMeters: 0, offRouteMeters: .5 },
    committed: { latitude: 0, longitude: 0, floorId: 'A', alongPathMeters: 0 },
    display: { latitude: 0, longitude: 0, floorId: 'A' }, floor,
    qualification: { method: 'qualified-indoor-provider', evidenceId: 'synthetic-survey', mapId: route.mapId,
      observedAt: now, validUntil: now + 15000, coverage: 'inside', floor,
      maxPositionErrorMeters: 3, maxCrossTrackMeters: 2, maxHeadingErrorDegrees: 10, minFloorConfidence: .95 },
    decision: { kind: 'unchanged', committedDeltaMeters: 0, physicalMovementVerified: false },
  };
  const heading: HeadingObservation = { degrees: 0, reference: 'earth', northReference: 'true', referenceAxis:'camera-forward',
    source: 'synthetic-survey-heading', observedAt: now, accuracyDegrees: 3, confidence: 'reported' };
  const registration = { mode: 'absolute-heading' as const, worldSessionId: 1, mapId: route.mapId,
    evidenceId: spatial.qualification!.evidenceId, floorId: 'A', headingReference: 'true' as const };
  return { route, spatial, heading, registration };
}

/** Protocol fixture with a declared synthetic indoor survey, independent of the display point. */
export function qualifiedProgressSpatial(route: { routeId: string; routeVersion: number; mapId: string; pathCoordinates?: RouteCoordinate[] },
  point: { latitude: number; longitude: number; floorId?: string }, along: number, now = Date.now()) {
  const { spatial } = qualifiedSpatialFixture(now);
  Object.assign(spatial, { routeId: route.routeId, routeVersion: route.routeVersion, mapId: route.mapId });
  const floorId = point.floorId ?? 'A';
  spatial.raw = { ...spatial.raw!, ...point, floorId, accuracy: 6 };
  spatial.floor.floorId = floorId;
  spatial.projected = { ...point, floorId, alongPathMeters: along, offRouteMeters: 0 };
  const segmentIndex = route.pathCoordinates?.length
    ? coordinateTransformationService.snapAtDistanceAlongPath(route.pathCoordinates,along)?.segmentIndex : 0;
  spatial.committed = { ...point, floorId, alongPathMeters: along, segmentIndex };
  spatial.display = { ...point, floorId };
  spatial.qualification!.mapId = route.mapId;
  spatial.qualification!.maxPositionErrorMeters = 8;
  return spatial;
}
