import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { qualifiedSpatialFixture } from './qualified-spatial-fixture';

/** Explicit synthetic survey for legacy geometry/tracking unit fixtures, not app defaults. */
export function installQualifiedArContext(c: any, nav: any) {
  c.Date = { now: () => Date.now() };
  c.__testSettleTracking = () => {
    if (c.FplacesSpatialAlignment.isVisualTrackingStable()) return;
    const readNow = c.performance.now;
    c.performance.now = () => readNow() + 1000;
    c.FplacesSpatialAlignment.observe('NORMAL');
  };
  for (const name of ['spatial-contract', 'ar-readiness']) {
    vm.runInContext(readFileSync(new URL(`../../ar-nav/js/${name}.js`, import.meta.url), 'utf8'), c);
  }
  let acceptedRoute = nav.route;
  Object.defineProperty(nav, 'route', { configurable: true,
    get: () => acceptedRoute,
    set: next => { acceptedRoute = next ? { routeId: 'qualified-test-route', routeVersion: next.version ?? 1,
      mapId: 'surveyed-test-map', ...next } : null; } });
  nav.route = acceptedRoute;
  Object.defineProperty(nav, 'spatial', { configurable: true, get: () => {
    const { spatial } = qualifiedSpatialFixture();
    const floorId = nav._trackedFloorId ?? 'A';
    spatial.routeId = nav.route?.routeId; spatial.routeVersion = nav.route?.routeVersion; spatial.mapId = nav.route?.mapId;
    spatial.qualification!.mapId = spatial.mapId;
    spatial.floor.floorId = floorId; spatial.committed!.floorId = floorId;
    spatial.qualification!.floor.floorId = floorId;
    spatial.accepted = c.__fplacesNavigationProgress?.positionReliable !== false;
    return spatial;
  } });
  const observation = () => {
    const degrees = c.FplacesOrientationCompass?.getRawCompassHeading?.(1500);
    if (!Number.isFinite(degrees)) return null;
    return { ...qualifiedSpatialFixture().heading, degrees,
      accuracyDegrees: c.FplacesOrientationCompass?.getCompassAccuracy?.() ?? 3 };
  };
  Object.defineProperty(c.FplacesOrientationCompass, 'getHeadingObservation', { configurable: true, value: observation });
}
