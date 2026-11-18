import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { qualifiedProgressSpatial, qualifiedSpatialFixture } from '../../test-support/qualified-spatial-fixture';
import { runtime } from '../../test-support/ar-runtime';
import { CommittedRouteFixture, offset } from '../../test-support/committed-route-fixture';

function setup(initialReliable = true) {
  const { c, tick } = runtime();
  const epoch = Date.now(), start = c.performance.now();
  c.Date = { now: () => epoch + c.performance.now() - start };
  c.FPLACES_AR_CONFIG.useGpsProgress = false;
  c.FplacesArDebug = new Proxy({}, { get: () => () => {} });
  c.location = { hash: '', search: '', origin: 'https://fplaces.test' };
  c.addEventListener = vi.fn(); c.parent = { postMessage: vi.fn() };
  c.navigator = { geolocation: { watchPosition: vi.fn(), clearWatch: vi.fn() } };
  c.sessionStorage = { getItem: () => null };
  for (const file of ['spatial-contract', 'ar-readiness', 'live-guidance', 'geo-math', 'route-geometry', 'anchorEngine', 'visual-route-state', 'floor-transitions', 'spatial-alignment', 'indoor-position', 'slam-pose-bridge', 'route-navigator', 'route-bridge']) {
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  }
  const origin = { latitude: 0, longitude: 0, floorId: 'A' };
  const path = [origin, offset(origin, { east: 0, north: 10 }), offset(origin, { east: 40, north: 10 })];
  const accepted = new CommittedRouteFixture(path);
  const nav = new c.FplacesRouteNavigator(); c.__fplacesNavigator = nav;
  const route = { routeId: 'mvp-route', routeVersion: 3, mapId: 'surveyed-test-map', pathCoordinates: path, origin, maneuvers: [] };
  nav.setRoute(route);
  c.FplacesCameraStart = { isStarted: () => true };
  c.__fplacesXrCamera = {}; c.__fplacesXrScene = {};
  c.FplacesSpatialAlignment.isVisualTrackingStable = () => true;
  c.FplacesOrientationCompass = { getHeadingObservation: () => qualifiedSpatialFixture(c.Date.now()).heading };
  c.FplacesAnchorEngine.calibrate(origin, {groundY:0,
    registration:{...qualifiedSpatialFixture().registration,worldSessionId:0}});
  let sequence = 0;
  const snapshot = () => ({
    ...accepted.at(), alongPathMeters: accepted.progress, routeTraveledMeters: accepted.progress,
    routeRemainingMeters: accepted.remaining, routeSimulating: true, routeSimulationComplete: false,
    navigationAuthority: 'parent-live', source: 'pwa', positionReliable: initialReliable,
    positionTimestamp: c.Date.now(), positionAccuracy: 6,
    routeId: route.routeId, routeVersion: route.routeVersion, navigationSequence: ++sequence,
  });
  const deliver = (progress = snapshot()) => c.FplacesRouteBridge.applyNavigationSync({
    ...progress, spatial: qualifiedProgressSpatial(route, progress, progress.alongPathMeters, progress.positionTimestamp),
  }, 'mvp');
  const move = (meters: number) => { accepted.commit({ meters }); deliver(); };
  deliver();
  return { c, nav, tick, accepted, snapshot, deliver, move, route };
}

describe('AR consumes real MVP navigation without driving the 2D map', () => {
  it('withholds guidance when nested evidence contradicts the parent clock or observation', () => {
    const h = setup();
    for (const change of [
      (s: any) => { s.committed.alongPathMeters = 30; },
      (s: any) => { s.raw.timestamp -= 1000; },
      (s: any) => { s.raw.accuracy = .1; },
    ]) {
      const progress = h.snapshot();
      const spatial = qualifiedProgressSpatial(h.route, progress, progress.alongPathMeters, progress.positionTimestamp);
      change(spatial);
      h.c.FplacesRouteBridge.applyNavigationSync({ ...progress, spatial }, 'mvp');
      expect(h.nav.getLiveGuidance(0).uncertain).toBe(true);
      expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
    }
  });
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
  it('keeps parent completion while presenting it as limited when location is unqualified', () => {
    const h = setup(); h.move(48);
    h.deliver({ ...h.snapshot(), positionReliable: false, routeSimulationComplete: true });
    expect(h.nav.arrived).toBe(true);
    expect(h.nav.getLiveGuidance(0)).toMatchObject({ primary: { label: 'Route complete' }, uncertain: true });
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
    h.deliver(); expect(h.nav.getLiveGuidance(0).primary.label).toBe('Turn right in 6 m');
    for (let i = 0; i < 45; i++) h.tick();
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
    expect(h.nav.getDisplayAlongPathMeters()).toBe(4);
  });
  it('acquires the first position, then shows navigation without reopening AR or advancing progress', () => {
    const h = setup();
    h.deliver({ ...h.snapshot(), positionReliable: false, positionStatus: 'acquiring' } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Finding your location');
    h.deliver({ ...h.snapshot(), positionStatus: 'ready', positionTimestamp: Date.now(), positionAccuracy: 6 } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Turn right in 10 m');
    expect(h.nav.lastPosition.accuracy).toBe(6);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
    expect(h.nav.arrived).toBe(false);
  });
  it('does not revive an expired observation when a stationary heartbeat arrives', () => {
    const h = setup();
    h.deliver({ ...h.snapshot(), positionTimestamp: Date.now() - 20_000 } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
    h.deliver({ ...h.snapshot(), positionTimestamp: h.c.Date.now() } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Turn right in 10 m');
  });
  it('withholds guidance while the first live position is pending', () => {
    const h = setup(false);
    h.c.FplacesCameraStart = { isStarted: () => true };
    h.c.FplacesSpatialAlignment.isVisualTrackingStable = () => true;
    h.c.FplacesAnchorEngine.calibrate(h.route.origin, { groundY: 0 });
    h.c.FplacesPathGeometry = { hasRibbon: () => true };
    h.nav.beginArGuidance();
    expect(h.nav.getLiveGuidance(0)).toMatchObject({
      primary: { label: 'Position uncertain' }, uncertain: true,
    });
    expect(h.c.__fplacesNavigationProgress.positionReliable).toBe(false);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
    expect(h.nav.arrived).toBe(false);
    h.c.FplacesAnchorEngine.reset();
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
  });
  it.each(['unavailable', 'acquiring'])('bounds the first %s position wait even while heartbeats continue', positionStatus => {
    const h = setup(false); h.c.FplacesCameraStart = { isStarted: () => true };
    h.nav.beginArGuidance();
    h.deliver({ ...h.snapshot(), positionStatus } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe(positionStatus === 'acquiring' ? 'Finding your location' : 'Position uncertain');
    for (let i = 0; i < 20; i++) { h.tick(); h.deliver({ ...h.snapshot(), positionStatus } as any); }
    expect(h.nav.getLiveGuidance(0).primary.label).toBe(positionStatus === 'acquiring' ? 'Finding your location' : 'Position uncertain');
    for (let i = 0; i < 11; i++) { h.tick(); h.deliver({ ...h.snapshot(), positionStatus } as any); }
    expect(h.nav.getLiveGuidance(0).primary.label).toBe(positionStatus === 'acquiring' ? 'Finding your location' : 'Position uncertain');
    h.deliver({ ...h.snapshot(), positionReliable: true, positionTimestamp: h.c.Date.now() } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Turn right in 10 m');
  });
  it('does not hide loss of an established position during a launched camera session', () => {
    const h = setup(false); h.c.FplacesCameraStart = { isStarted: () => true };
    h.nav.beginArGuidance();
    h.deliver({ ...h.snapshot(), positionReliable: true, positionTimestamp: h.c.Date.now() } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Turn right in 10 m');
    h.deliver();
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
  });
  it('reacquires a stale map handoff at launch without treating its timestamp as fresh', () => {
    const h = setup();
    const timestamp = Date.now() - 20_000;
    h.deliver({ ...h.snapshot(), positionTimestamp: timestamp } as any);
    h.c.FplacesCameraStart = { isStarted: () => true }; h.nav.beginArGuidance();
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
    expect(h.c.__fplacesNavigationProgress.positionTimestamp).toBe(timestamp);
    for (let i = 0; i < 31; i++) h.tick();
    h.deliver({ ...h.snapshot(), positionTimestamp: timestamp } as any);
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Position uncertain');
  });
});
