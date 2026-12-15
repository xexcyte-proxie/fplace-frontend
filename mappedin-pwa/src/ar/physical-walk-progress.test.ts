import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { THREE, runtime } from '../../test-support/ar-runtime';
import { RouteGuidedWalk } from '../position/physical-walk/route-guided';
import { offset } from '../position/physical-walk/transform';
import { deriveGuidance } from '../routing/navigation-guidance';

const origin = { latitude: 0, longitude: 0, floorId: 'A' };
const point = (east: number, north: number) => ({ ...offset(origin, { east, north }), floorId: 'A' });
const path = [origin, point(0, 10), point(40, 10)];
const maneuvers = [
  { instruction: 'Head north', actionType: 'Departure', distanceMeters: 10 },
  { instruction: 'Turn right', bearing: 'Right', distanceMeters: 40 },
];

/** The real 2D walk engine + 2D guidance producer feeding the real AR store, as the channel would. */
function setup() {
  const { c, tick } = runtime();
  c.FplacesArDebug = new Proxy({}, { get: () => () => {} });
  c.location = { hash: '', search: '', origin: 'https://fplaces.test' };
  c.addEventListener = vi.fn(); c.parent = { postMessage: vi.fn() };
  c.navigator = { geolocation: { watchPosition: vi.fn(() => 8), clearWatch: vi.fn() } };
  for (const file of ['live-guidance', 'geo-math', 'route-geometry', 'anchorEngine', 'visual-route-state', 'floor-transitions', 'spatial-alignment', 'pathGeometry', 'world-route-scene', 'navigation-store']) {
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  }
  const engine = new RouteGuidedWalk(path);
  const route = { routeId: 'r', routeVersion: 1, geometryHash: 'g1', pathCoordinates: path, origin, maneuvers, destinationName: 'Cafe', durationSeconds: 50 };
  const nav = new c.FplacesNavigationStore(); c.__fplacesNavigator = nav;
  nav.setRoute({ ...route });
  let seq = 0;
  const snapshot = (extra: Record<string, unknown> = {}) => ({
    alongPathMeters: engine.progress, routeTraveledMeters: engine.progress, routeRemainingMeters: engine.remaining,
    routeSimulating: false, routeSimulationComplete: engine.arrived, floorId: 'A', positionReliable: true, ...extra,
  });
  /** What the channel delivers: 2D guidance, then 2D progress. */
  const deliver = (progress = snapshot()) => {
    nav.applyGuidance(deriveGuidance({ route, progress }));
    nav.applyProgress({ alongMeters: progress.alongPathMeters, floorId: progress.floorId, positionReliable: progress.positionReliable });
  };
  const walk = (meters: number) => { engine.commit({ sequence: ++seq, meters, timestamp: seq }); deliver(); };
  deliver();
  const camera = { position: new THREE.Vector3(0, 1.5, 0), worldToLocal: (p: any) => p };
  const scene = new THREE.Group();
  c.__fplacesXrScene = scene; c.__fplacesXrCamera = camera;
  c.FplacesAnchorEngine.calibrate(origin, { floorId: 'A', groundY: 0 });
  c.FplacesWorldRoute.attach({ THREE, scene, camera }); c.FplacesWorldRoute.setRoute(nav);
  const update = () => { tick(); c.FplacesWorldRoute.update({ navigator: nav }); tick(); c.FplacesWorldRoute.update({ navigator: nav }); };
  const trail = () => scene.getObjectByName(c.FplacesIncrementalPath.TRAIL_GROUP_NAME);
  return { c, nav, route, engine, walk, deliver, snapshot, camera, scene, update, trail, tick };
}

describe('AR displays committed 2D progress and guidance', () => {
  it('shows the same progress, remaining distance and step as the 2D layer', () => {
    const h = setup(); h.walk(12);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
    expect(h.nav.getDisplaySnap().latitude).toBeCloseTo(h.engine.at().latitude, 10);
    expect(h.nav.getDisplaySnap().longitude).toBeCloseTo(h.engine.at().longitude, 10);
    expect(h.nav.getState().distanceRemainingMeters).toBeCloseTo(h.engine.remaining, 8);
    expect(h.nav.getState()).toMatchObject({ maneuverIndex: 1, instruction: 'Turn right' });
    expect(h.nav.getTargetBearingDegrees()).toBeCloseTo(90, 1);
  });

  it('updates the existing six-arrow trail from committed metres, preserving fixed spacing and retained meshes', () => {
    const h = setup(); h.update();
    const initial = [...h.trail().children]; expect(initial).toHaveLength(6);
    const initialMarks = initial.map((m: any) => m.userData.alongM);
    h.walk(4); h.camera.position.z -= 4; h.update(); // walked 4 m north, physically and in 2D
    const next = h.trail().children; expect(next).toHaveLength(6);
    // The passed chevrons leave; the rest keep their meshes (passed meshes are pooled for reuse).
    const nextMarks = next.map((m: any) => m.userData.alongM);
    expect(nextMarks).not.toContain(initialMarks[0]);
    expect(nextMarks[0]).toBeGreaterThan(initialMarks[0]);
    expect(next.some((m: any) => initial.includes(m))).toBe(true);
    for (let i = 1; i < next.length; i++) {
      const a = next[i - 1].position, b = next[i].position;
      // Consecutive points straddling the right angle have chord <= the 2m arc spacing.
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(2.001);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1);
    }
  });

  it('has no way to move itself: no GPS, positions, simulator or camera-driven progress', () => {
    const h = setup(); h.walk(12); const before = h.nav.getDisplaySnap();
    for (const entry of ['applyPosition', 'startGps', 'advanceAlongPath', 'applySimulatorPosition', 'applyNavigationSync', 'applyArrivalLatch']) {
      expect(h.nav[entry], entry).toBeUndefined();
    }
    for (let i = 0; i < 20; i++) { h.camera.position.z -= 2; h.update(); h.nav.getState(); h.nav.getLiveGuidance(170); }
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12); expect(h.nav.getDisplaySnap()).toEqual(before);
    expect(h.c.navigator.geolocation.watchPosition).not.toHaveBeenCalled();
    expect(h.c.parent.postMessage).not.toHaveBeenCalled();
  });

  it('never arrives by itself near the end; only the 2D arrival latch completes the route', () => {
    const h = setup(); h.walk(48);
    expect(h.nav.getState().arrived).toBe(false); expect(h.nav.getState().distanceRemainingMeters).toBeCloseTo(2, 5);
    h.walk(5); expect(h.nav.getState().arrived).toBe(true); expect(h.nav.getState().distanceRemainingMeters).toBe(0);
    expect(h.c.parent.postMessage).not.toHaveBeenCalled();
  });

  it('ignores progress before a route and clamps progress to the route length', () => {
    const h = setup();
    h.nav.setRoute(null);
    h.nav.applyProgress({ alongMeters: 5, floorId: 'A', positionReliable: true });
    expect(h.nav.alongMeters).toBeNull();
    h.nav.setRoute({ ...h.route });
    h.nav.applyProgress({ alongMeters: 500, floorId: 'A', positionReliable: true });
    expect(h.nav.getDisplayAlongPathMeters()).toBeCloseTo(h.engine.length, 6);
  });

  it('keeps progress when the same route is re-sent (AR reopen) and restarts on a new route version', () => {
    const h = setup(); h.walk(12);
    h.c.FplacesWorldRoute.detach(); h.nav.setRoute({ ...h.route });
    h.c.FplacesWorldRoute.attach({ THREE, scene: h.scene, camera: h.camera }); h.c.FplacesWorldRoute.setRoute(h.nav);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12); expect(h.engine.progress).toBe(12);
    h.walk(3); expect(h.nav.getDisplayAlongPathMeters()).toBe(15);
    h.nav.setRoute({ ...h.route, routeVersion: 2 });
    expect(h.nav.alongMeters).toBeNull(); expect(h.nav.guidance).toBeNull();
  });
});

it('Align Route aligns to the camera at committed progress and restores the trail without changing 2D progress', () => {
  const h = setup(); h.walk(12); const committed = h.snapshot();
  h.c.FplacesCameraStart = { isStarted: () => true };
  // No compass anywhere: corridor alignment uses only the camera and the route.
  h.c.FplacesOrientationCompass = { getRawCompassHeading: () => null };
  h.c.FplacesSlamHeading = { getRawYawDegrees: () => 15, calibrate: vi.fn() };
  vm.runInContext(readFileSync(new URL('../../../ar-nav/js/xr-nav-scene.js', import.meta.url), 'utf8'), h.c);
  h.c.FplacesSpatialAlignment.observe('NORMAL'); h.c.FplacesSpatialAlignment.invalidate('World frame changed.');
  // Unsettled tracking: refused, and nothing about 2D progress changes.
  expect(h.c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
  expect(h.snapshot()).toEqual(committed); expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
  for (let i = 0; i < 4; i++) { h.tick(250); h.c.FplacesSpatialAlignment.observe('NORMAL'); }
  expect(h.c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
  expect(h.c.FplacesAnchorEngine.instance.origin.latitude).toBeCloseTo(h.engine.at().latitude, 10);
  expect(h.c.FplacesAnchorEngine.instance.origin.longitude).toBeCloseTo(h.engine.at().longitude, 10);
  // At 12 m the user is on the eastbound segment: the camera's yaw is declared to be 90°.
  expect(h.c.FplacesAnchorEngine.instance.yawOffsetDeg).toBeCloseTo(15 - 90, 0);
  expect(h.c.FplacesSlamHeading.calibrate).toHaveBeenCalledWith(h.camera, expect.closeTo(90, 0));
  expect(h.snapshot()).toEqual(committed);
  // The trail comes back ahead of the committed 12 m, on the fixture's 2 m grid, within
  // the draw window (the rounded corner at 10 m makes the path slightly shorter than the
  // route, so the window holds five chevrons here rather than six).
  h.update();
  const marks = h.trail().children.map((m: any) => m.userData.alongM);
  expect(marks.length).toBeGreaterThanOrEqual(5);
  expect(marks[0]).toBe(14);
  marks.slice(1).forEach((m: number, i: number) => expect(m - marks[i]).toBe(2));
  expect(marks[marks.length - 1]).toBeLessThanOrEqual(12 + h.c.FPLACES_AR_CONFIG.trailPath.drawDistanceM);
  h.walk(3); h.update(); expect(h.nav.getDisplayAlongPathMeters()).toBe(15); expect(h.engine.progress).toBe(15);
});

it('a route reset clears arrival and navigation without touching 2D progress', () => {
  const h = setup(); h.walk(60); expect(h.nav.arrived).toBe(true);
  const progress = h.engine.progress;
  h.nav.setRoute(null);
  expect(h.nav.route).toBeNull(); expect(h.nav.arrived).toBe(false); expect(h.nav.guidance).toBeNull();
  expect(h.engine.progress).toBe(progress);
});

it('shows 2D readiness loss and recovery without advancing, and asks to face the route without a heading', () => {
  const h = setup();
  const along = h.nav.getDisplayAlongPathMeters();
  h.deliver(h.snapshot({ positionReliable: false }) as any);
  expect(h.nav.getLiveGuidance(0).primary.label).toBe('Location accuracy low.');
  expect(h.nav.getDisplayAlongPathMeters()).toBe(along);
  h.deliver(h.snapshot({ positionReliable: true }) as any);
  // Heading north at the start; the upcoming 2D step is "Turn right" in 10 m.
  expect(h.nav.getLiveGuidance(0)).toMatchObject({ primary: { label: 'Turn right', symbol: 'turn_right' }, distanceLabel: 'in 10 m' });
  expect(h.nav.getLiveGuidance(null).requiresAlignment).toBe(true);
  expect(h.nav.getDisplayAlongPathMeters()).toBe(along);
});

describe('sharp turns follow 2D progress without false facing prompts', () => {
  // Route: 10 m north, then a 90-degree right turn, then 40 m east.
  it('walking straight toward the corner keeps the turn instruction, not "face the route"', () => {
    const h = setup(); h.walk(8); // 2 m before the corner
    expect(h.nav.getAlignmentDeltaDegrees(0)).toBeCloseTo(0, 0); // facing north along the current segment
    for (let i = 0; i < 4; i++) { h.tick(200); expect(h.nav.getLiveGuidance(0)).toMatchObject({ primary: { label: 'Turn right' }, distanceLabel: 'in 2 m' }); }
  });
  it('turning at the physical corner before 2D reaches it is not contradicted', () => {
    const h = setup(); h.walk(9.5); // 2D: 0.5 m before the corner; the user has already turned east
    expect(Math.abs(h.nav.getAlignmentDeltaDegrees(90))).toBeLessThan(5);
    h.walk(1.5); // 1 m past the corner, facing east
    for (let i = 0; i < 4; i++) { h.tick(200); expect(h.nav.getLiveGuidance(90).facing).toBeNull(); }
  });
  it('still guides the user round when they face the wrong way away from a turn', () => {
    const h = setup(); h.walk(20); // well past the corner, on the eastbound segment
    h.nav.getLiveGuidance(0); h.tick(300);
    expect(h.nav.getLiveGuidance(0)).toMatchObject({ primary: { label: 'Turn to your right' }, distanceLabel: 'to face the route' });
    h.nav.getLiveGuidance(90); h.tick(300);
    expect(h.nav.getLiveGuidance(90).facing).toBeNull();
  });
});

describe('the arrows keep up with the user (camera pose drives which arrows show)', () => {
  const firstAlong = (h: ReturnType<typeof setup>) => Math.min(...h.trail().children.map((m: any) => m.userData.alongM));
  it('follows the camera when the step count lags behind the user', () => {
    const h = setup(); h.update();
    h.walk(1); h.camera.position.z -= 6; h.update(); // 2D says 1 m; the camera has walked 6 m
    expect(firstAlong(h)).toBeGreaterThan(6);
    expect(h.trail().children).toHaveLength(6);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(1); // instructions still follow 2D
  });
  it('shows arrows round the upcoming corner well before reaching it', () => {
    const h = setup(); h.camera.position.z -= 2; h.update(); // 8 m before the right turn
    const eastbound = h.trail().children.filter((m: any) => m.userData.alongM > 10.5);
    expect(eastbound.length).toBeGreaterThanOrEqual(2);
  });
  it('falls back to 2D progress when the camera is not on the route', () => {
    const h = setup(); h.camera.position.x += 10; h.walk(6); h.update(); // camera 10 m to the side
    expect(firstAlong(h)).toBeGreaterThan(6);
  });
  it('stays with the camera when the step count runs far ahead of it (no jump down the route)', () => {
    const h = setup(); h.update();
    for (let m = 1; m <= 8; m++) { h.walk(2); h.camera.position.z -= 0.8; h.update(); } // 2D: 16 m, camera: 6.4 m
    expect(firstAlong(h)).toBeLessThan(10);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(16); // instructions still follow 2D
  });
  it('moves on by the metres walked, not to absolute 2D progress, when the camera leaves the route', () => {
    const h = setup(); h.update();
    h.walk(1); h.camera.position.z -= 4; h.update(); // camera at 4 m, 2D at 1 m
    const before = firstAlong(h);
    h.camera.position.x += 10; h.walk(9); h.update(); // camera off the route; 2D jumps to 10 m
    const after = firstAlong(h);
    expect(after - before).toBeGreaterThan(7); expect(after - before).toBeLessThan(11);
    expect(after).toBeGreaterThan(10.5); // 4 m camera + 9 m walked, not 2D's 10 m
  });
});
