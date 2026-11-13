import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { runtime } from '../../test-support/ar-runtime';
import { CommittedRouteFixture, offset } from '../../test-support/committed-route-fixture';

function setup() {
  const { c, tick } = runtime();
  c.FPLACES_AR_CONFIG.useGpsProgress = false;
  c.FplacesArDebug = new Proxy({}, { get: () => () => {} });
  c.location = { hash: '', search: '', origin: 'https://fplaces.test' };
  c.addEventListener = vi.fn(); c.parent = { postMessage: vi.fn() };
  c.navigator = { geolocation: { watchPosition: vi.fn(), clearWatch: vi.fn() } };
  c.sessionStorage = { getItem: () => null };
  for (const file of ['live-guidance', 'geo-math', 'route-geometry', 'anchorEngine', 'visual-route-state', 'floor-transitions', 'spatial-alignment', 'indoor-position', 'slam-pose-bridge', 'route-navigator', 'route-bridge']) {
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  }
  const origin = { latitude: 0, longitude: 0, floorId: 'A' };
  const path = [origin, offset(origin, { east: 0, north: 10 }), offset(origin, { east: 40, north: 10 })];
  const accepted = new CommittedRouteFixture(path);
  const nav = new c.FplacesRouteNavigator(); c.__fplacesNavigator = nav;
  const route = { routeId: 'mvp-route', routeVersion: 3, pathCoordinates: path, origin, maneuvers: [] };
  nav.setRoute(route);
  let sequence = 0;
  const snapshot = () => ({
    ...accepted.at(), alongPathMeters: accepted.progress, routeTraveledMeters: accepted.progress,
    routeRemainingMeters: accepted.remaining, routeSimulating: true, routeSimulationComplete: false,
    navigationAuthority: 'parent-live', source: 'pwa', positionReliable: true,
    routeId: route.routeId, routeVersion: route.routeVersion, navigationSequence: ++sequence,
  });
  const deliver = (progress = snapshot()) => c.FplacesRouteBridge.applyNavigationSync(progress, 'mvp');
  const move = (meters: number) => { accepted.commit({ meters }); deliver(); };
  deliver();
  return { c, nav, tick, accepted, snapshot, deliver, move, route };
}

describe('AR consumes real MVP navigation without driving the 2D map', () => {
  it('uses the exact accepted map progress, including an L-turn and remaining distance', () => {
    const h = setup(); h.move(12);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
    expect(h.nav.getDisplaySnap().longitude).toBeCloseTo(h.accepted.at().longitude, 10);
    expect(h.nav.getState().distanceRemainingMeters).toBeCloseTo(h.accepted.remaining, 7);
    expect(h.nav.getTargetBearingDegrees()).toBeCloseTo(90, 1);
  });
  it('cannot advance from elapsed time, compass rotations, SLAM, or independent position packets', () => {
    const h = setup(); h.move(12); const before = h.nav.getDisplaySnap();
    h.nav._moveSpeedMps = 3;
    for (let i = 0; i < 40; i++) { h.tick(); h.nav.advanceAlongPath(); h.nav.getDisplayDistanceMeters(); }
    h.deliver({ ...h.snapshot(), heading: 180 });
    h.nav.applyPosition({ latitude: 1, longitude: 1, source: 'gps', alongPathMeters: 49 });
    h.nav.applySimulatorPosition({ latitude: 1, longitude: 1, alongPathMeters: 49 });
    h.c.FplacesRouteBridge.applyPosition({ latitude: 1, longitude: 1, source: 'gps' }, 'other');
    h.nav.startGps();
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
    expect(h.nav.getDisplaySnap()).toEqual(before);
    expect(h.accepted.progress).toBe(12);
    expect(h.c.FplacesSlamPose.shouldUseFusion(h.nav)).toBe(false);
    expect(h.c.navigator.geolocation.watchPosition).not.toHaveBeenCalled();
  });
  it('rejects stale sequences, old route versions, and competing progress streams', () => {
    const h = setup(); h.move(12); const progress = h.snapshot(); h.deliver(progress);
    for (const stale of [
      { ...progress, alongPathMeters: 40 },
      { ...progress, navigationSequence: 0, alongPathMeters: 40 },
      { ...progress, routeId: 'old-route', navigationSequence: 100, alongPathMeters: 40 },
      { ...progress, routeVersion: 2, navigationSequence: 100, alongPathMeters: 40 },
      { ...progress, navigationAuthority: 'parent-simulator', navigationSequence: 100, alongPathMeters: 40 },
    ]) h.deliver(stale);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
    expect(h.c.__fplacesNavigationProgress.alongPathMeters).toBe(12);
  });
  it('leaves arrival to the original 2D logic, including when close to the endpoint', () => {
    const h = setup(); h.move(48);
    h.nav.applyArrivalLatch(1, { forceComplete: true }); h.nav.advanceAlongPath();
    expect(h.nav.arrived).toBe(false);
    h.deliver({ ...h.snapshot(), routeRemainingMeters: 0.5 });
    expect(h.nav.arrived).toBe(false);
    h.deliver({ ...h.snapshot(), routeRemainingMeters: 0, routeSimulationComplete: true });
    expect(h.nav.arrived).toBe(true);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(48);
    expect(h.nav.getState().distanceRemainingMeters).toBe(0);
    expect(h.accepted.progress).toBe(48);
  });
  it('restores current progress across AR restarts and accepts new floor and route snapshots', () => {
    const h = setup(); h.move(12); const progress = h.snapshot();
    h.nav.setRoute({ ...h.route, navigationProgress: progress });
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
    expect(h.accepted.progress).toBe(12);
    h.deliver({ ...h.snapshot(), floorId: 'B' });
    expect(h.nav.getState().floorId).toBe('B');
    h.nav.setRoute({ ...h.route, routeVersion: 4 });
    h.deliver(progress); expect(h.nav.isParentLiveAuthority()).toBe(false);
    h.deliver({ ...h.snapshot(), routeVersion: 4 }); expect(h.nav.isParentLiveAuthority()).toBe(true);
  });
  it('suppresses walking cues on stale or degraded fixes without altering accepted metres', () => {
    const h = setup(); h.move(4);
    h.deliver({ ...h.snapshot(), positionReliable: false });
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
    h.deliver(); expect(h.nav.getLiveGuidance(0).primary.label).toBe('Head straight');
    for (let i = 0; i < 45; i++) h.tick();
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
    expect(h.nav.getDisplayAlongPathMeters()).toBe(4);
  });
});
