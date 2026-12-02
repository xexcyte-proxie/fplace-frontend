import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { THREE, runtime } from '../../test-support/ar-runtime';

const geo = (x: number, z: number, floorId = 'A', legId = 'walk') =>
  ({ latitude: -z / 111195, longitude: x / 111195, floorId, legId });
const route = (version = 1) => ({ version, pathCoordinates: [geo(0, 0), geo(0, -10), geo(0, -20), geo(0, -30), geo(0, -40)] });
function setup({ settled = true } = {}) {
  const { c, tick } = runtime();
  for (const file of ['geo-math', 'route-geometry', 'anchorEngine', 'visual-route-state', 'floor-transitions', 'spatial-alignment', 'pathGeometry', 'world-route-scene', 'xr-nav-scene']) {
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  }
  c.FplacesArDebug = { log: vi.fn(), warn: vi.fn() };
  c.FplacesLiveViewHud = { setStatus: vi.fn() };
  c.FplacesSlamHeading = { getRawYawDegrees: () => 0, calibrate: vi.fn() };
  c.FplacesOrientationCompass = { getRawCompassHeading: vi.fn(() => 0) };
  c.FplacesSlamPose = { deactivate: vi.fn(), calibrate: vi.fn() };
  const scene = new THREE.Group();
  const camera = { position: new THREE.Vector3(0, 1.5, 0), worldToLocal: (point: any) => point };
  // Minimal stand-in for the AR navigation store (2D progress + floor only).
  const nav: any = { route: route(), floorId: 'A', alongMeters: 0, getState: () => ({ arrived: nav.arrived }),
    getTargetBearingDegrees: () => 0,
    getDisplaySnap: () => ({ ...geo(0, 0), distanceAlongPathMeters: nav.alongMeters }) };
  c.__fplacesNavigator = nav;
  c.__fplacesXrScene = scene; c.__fplacesXrCamera = camera;
  c.FplacesCameraStart = { isStarted: () => true };
  c.FplacesWorldRoute.attach({ THREE, scene, camera });
  const calibrate = (groundY = 0) => c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY, floorId: nav.floorId });
  calibrate();
  const settleTracking = () => {
    c.FplacesSpatialAlignment.observe('NORMAL');
    for (let i = 0; i < 3; i++) { tick(250); c.FplacesSpatialAlignment.observe('NORMAL'); }
  };
  if (settled) settleTracking();
  const build = () => c.FplacesWorldRoute.setRoute(nav);
  const trail = () => scene.getObjectByName(c.FplacesIncrementalPath.TRAIL_GROUP_NAME);
  return { c, tick, scene, camera, nav, calibrate, build, trail, settleTracking };
}

describe('route snapshot and floor selection', () => {
  it('covers every interior coordinate and route version', () => {
    const { c } = setup(); const a = route(); const b = route(); b.pathCoordinates[1] = geo(7, -10);
    const prepare = c.FplacesVisualRouteState.prepare;
    expect(prepare(a).signature).not.toBe(prepare(b).signature);
    expect(prepare(a).signature).not.toBe(prepare(route(2)).signature);
  });
  it('selects repeated floor visits by global progress and excludes elevator edges', () => {
    const { c } = setup(); const v = c.FplacesVisualRouteState;
    const snapshot = v.prepare({ pathCoordinates: [geo(0, 0), geo(0, -10), geo(0, -10, 'B'), geo(0, -30, 'B'), geo(0, -30), geo(0, -40)] });
    expect(snapshot.sections).toHaveLength(3);
    expect(v.select(snapshot, 'A', 5).id).toBe(0);
    expect(v.select(snapshot, 'A', 35).id).toBe(2);
    expect(v.select(snapshot, 'B', 15).pathCoordinates.every((p: any) => p.floorId === 'B')).toBe(true);
    expect(v.select(snapshot, 'A', 35).startAlong).toBeCloseTo(30, 2);
  });
  it('splits same-floor legs at their shared endpoint', () => {
    const { c } = setup(); const r = route();
    const s = c.FplacesVisualRouteState.prepare({ ...r, legs: [{ legId: 'a', startIndex: 0, endIndex: 2 }, { legId: 'b', startIndex: 2, endIndex: 4 }] }).sections;
    expect(s).toHaveLength(2);
    expect(s[0].pathCoordinates.at(-1)).toEqual(s[1].pathCoordinates[0]);
    expect(s[0].isFinalSection).toBe(false);
  });
});

describe('world route lifecycle', () => {
  it.each(['interior', 'version', 'replacement'])('rebuilds a same-floor %s change without resetting calibration', kind => {
    const { c, nav, build, trail, scene } = setup(); build(); const before = trail(); const revision = c.FplacesAnchorEngine.instance.revision;
    if (kind === 'interior') nav.route.pathCoordinates[1] = geo(6, -10);
    else nav.route = route(2);
    build(); expect(trail()).not.toBe(before);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
    expect(scene.children).not.toContain(before);
  });
  it('reprojects after recalibration and applies height offset', () => {
    const { c, build, trail } = setup(); build(); const old = trail();
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { slamX: 5, slamZ: 3, yawOffsetDeg: 90, groundY: -1 });
    c.FplacesWorldRoute.ensureRibbon();
    expect(trail()).not.toBe(old);
    expect(trail().children[0].position.y).toBeCloseTo(-.96);
    expect(trail().children[0].position.x).toBeGreaterThan(5);
  });
  it('does not rebuild or hash during normal updates and preserves the world anchor', () => {
    const { c, nav, build, camera, trail, tick } = setup(); build();
    const initial = trail(); const revision = c.FplacesAnchorEngine.instance.revision;
    const prepare = vi.spyOn(c.FplacesVisualRouteState, 'prepare');
    const generate = vi.spyOn(c.FplacesPathGeometry, 'generateWorldMeshPath');
    for (let i = 0; i < 50; i++) { camera.position.x = i / 10; tick(); c.FplacesWorldRoute.update({ navigator: nav }); }
    expect(prepare).not.toHaveBeenCalled(); expect(generate).not.toHaveBeenCalled();
    expect(trail()).toBe(initial); expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
    expect(trail().children.length).toBeLessThanOrEqual(8);
  });
  it('clears on a floor change and rebuilds only after calibration on the new floor', () => {
    const { c, nav, build, trail, calibrate } = setup(); build();
    nav.route = { pathCoordinates: [geo(0, 0, 'B'), geo(0, -40, 'B')] }; nav.floorId = 'B';
    build(); expect(trail()).toBeUndefined(); expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
    calibrate(-2); c.FplacesWorldRoute.ensureRibbon(); expect(trail()).toBeTruthy();
  });
  it('clears removed routes and releases resources across repeated replacement/open/close', () => {
    const { c, nav, build, trail, scene, camera } = setup();
    for (let i = 0; i < 20; i++) {
      nav.route = route(i); build(); const material = trail().children[0].children[0].material;
      const dispose = vi.spyOn(material, 'dispose');
      c.FplacesWorldRoute.detach(); expect(dispose).toHaveBeenCalledOnce(); expect(scene.children).toHaveLength(0);
      c.FplacesWorldRoute.attach({ THREE, scene, camera });
    }
    build(); nav.route = null; build(); expect(scene.children).toHaveLength(0);
  });
  it('uses section-local progress and does not show a goal at a floor connector', () => {
    const { c, nav, build, trail, scene } = setup();
    nav.route = { pathCoordinates: [geo(0, 0), geo(0, -20), geo(0, -20, 'B'), geo(0, -60, 'B')] };
    nav.alongMeters = 15; build();
    expect(scene.getObjectByName(c.FplacesIncrementalPath.DESTINATION_GROUP_NAME)).toBeUndefined();
    nav.floorId = 'B'; c.FplacesWorldRoute.ensureRibbon();
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY: 0 }); nav.alongMeters = 25;
    c.FplacesWorldRoute.ensureRibbon();
    expect(trail().children[0].userData.alongM).toBe(6);
  });
});

describe('ground reference and tracking gate', () => {
  it.each([0, .8, 2.2, -.4])('anchors the SLAM floor 1.5m below camera Y=%s on fresh alignment', cameraY => {
    const { c, camera, trail } = setup();
    camera.position.y = cameraY;
    c.FplacesAnchorEngine.reset(); c.FplacesSpatialAlignment.observe('NORMAL');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    const ground = c.FplacesAnchorEngine.instance.ground;
    expect(camera.position.y - ground.y).toBeCloseTo(1.5);
    expect(ground.kind).toBe('estimated-camera-height');
    expect(ground.physicallyVerified).toBe(false);
    expect(trail().children.length).toBeGreaterThan(0);
    trail().children.forEach((arrow: any) => expect(arrow.position.y).toBeCloseTo(cameraY - 1.5 + .04));
  });
  it('keeps the estimated floor fixed as the phone moves and recalculates it after tracking recovery', () => {
    const { c, camera, trail, nav, tick, settleTracking } = setup();
    camera.position.y = 0; c.FplacesAnchorEngine.reset(); c.FplacesSpatialAlignment.observe('NORMAL');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    const arrow = trail().children[0];
    camera.position.y = .5; tick(); c.FplacesWorldRoute.update({ navigator: nav });
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(-1.5);
    expect(trail().children[0]).toBe(arrow); expect(arrow.position.y).toBeCloseTo(-1.46);
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(-1.5);
    c.FplacesSpatialAlignment.observe('LOST'); settleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(-1);
    expect(trail().children[0].position.y).toBeCloseTo(-.96);
  });
  it('labels missing ground as a fallback and validates finite inputs with retry', () => {
    const { c } = setup(); const anchor = c.FplacesAnchorEngine;
    anchor.calibrate(geo(0, 0)); expect(anchor.instance.ground.kind).toBe('estimated-origin-height');
    expect(anchor.calibrate(geo(0, 0), { groundY: NaN })).toBe(false); expect(anchor.isCalibrated).toBe(false);
    expect(anchor.calibrate(geo(0, 0), { groundY: -1.2 })).toBe(true);
    expect(anchor.instance.getGroundY()).toBeCloseTo(-1.16);
    expect(anchor.instance.ground.physicallyVerified).toBe(false);
    c.FPLACES_AR_CONFIG.groundOffsetM = .02; expect(anchor.instance.getGroundY()).toBeCloseTo(-1.18);
  });
  it.each(['Tracking interrupted.', 'Camera paused.', 'Camera resumed.', 'World frame changed.'])('hides stale geometry on %s and requires manual recovery', reason => {
    const { c, nav, build, trail, settleTracking } = setup(); build(); nav.alongMeters = 12;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.FplacesSpatialAlignment.invalidate(reason);
    expect(trail()).toBeUndefined(); expect(nav.alongMeters).toBe(12);
    c.FplacesSpatialAlignment.observe('NORMAL'); expect(c.FplacesSpatialAlignment.canCalibrate(false)).toBe(false);
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(false); settleTracking();
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
  });
  it('LIMITED tracking hides the arrows, refuses alignment, and brings them back once NORMAL settles', () => {
    const { c, build, trail, settleTracking } = setup(); build();
    const original = trail(); const revision = c.FplacesAnchorEngine.instance.revision;
    c.FplacesSpatialAlignment.observe('LIMITED'); expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(false);
    expect(trail()).toBe(original); expect(trail().visible).toBe(false); expect(c.FplacesSpatialAlignment.suspended).toBe(true);
    settleTracking();
    expect(trail()).toBe(original); expect(trail().visible).toBe(true);
    expect(c.FplacesSpatialAlignment.suspended).toBe(false); expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it('hides arrows when tracking samples stop, and drops the alignment if they never return', () => {
    const { c, tick, build, trail } = setup(); build(); c.FplacesSpatialAlignment.observe('NORMAL');
    for (let i = 0; i < 7; i++) tick();
    c.FplacesSpatialAlignment.checkFreshness(); expect(trail().visible).toBe(false);
    tick(16000); c.FplacesSpatialAlignment.checkFreshness();
    expect(trail()).toBeUndefined(); expect(c.FplacesSpatialAlignment.needsManual).toBe(true);
  });
  it('one-tap alignment preserves a valid ground estimate and parent progress', () => {
    const { c, nav, camera } = setup(); nav.alongMeters = 12;
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY: .3, floorId: 'A' });
    c.FplacesSpatialAlignment.observe('NORMAL');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(.3);
    expect(nav.alongMeters).toBe(12);
    camera.position.y = 2; expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(.3);
  });
});

describe('visual progress and retained instances', () => {
  it('gives navigation priority, suppresses jitter, and allows reverse travel', () => {
    const { c } = setup(); const reconcile = c.FplacesVisualRouteState.reconcile;
    expect(reconcile(10, 10.2, 30)).toBe(10);
    expect(reconcile(10, 9.8, 30)).toBe(10);
    expect(reconcile(10, 8, 30)).toBe(8);
    expect(reconcile(null, null, 4)).toBe(4);
  });
  it('updates retained transforms when coordinates change with the same placement keys', () => {
    const { c, scene } = setup();
    const points = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -40 }];
    const options = { cameraX: 0, cameraZ: 0, alongPathM: 0, floorY: 0 };
    const group = c.FplacesIncrementalPath.extend(THREE, scene, points, options); const arrow = group.children[0];
    points[1].x = 40; points[1].z = 0;
    c.FplacesIncrementalPath.extend(THREE, scene, points, { ...options, floorY: -1 });
    expect(group.children[0]).toBe(arrow); expect(arrow.position.x).toBe(2);
    expect(arrow.position.y).toBe(-1); expect(arrow.position.z).toBe(0); expect(arrow.rotation.y).not.toBe(0);
  });
});

describe('XR8 pipeline wiring', () => {
  function pipeline() {
    const env = setup(); const { c, nav } = env;
    c.document = { getElementById: () => ({ setAttribute: vi.fn(), addEventListener: vi.fn() }) };
    c.addEventListener = vi.fn();
    const module = (name: string) => ({ pipelineModule: () => ({ name }) });
    c.XR8 = { GlTextureRenderer: module('GlTextureRenderer'), Threejs: module('Threejs'),
      XrController: module('XrController'), addCameraPipelineModules: vi.fn() };
    c.XRExtras = { FullWindowCanvas: module('FullWindowCanvas') };
    c.FplacesXrRendererPatch = { createModule: () => ({ name: 'rendererPatch' }) };
    c.FplacesXrNavScene.start({ navigator: nav, hud: { update: vi.fn() } });
    const modules = c.XR8.addCameraPipelineModules.mock.calls[0][0];
    return { ...env, modules, module: modules.at(-1) };
  }
  it('preserves pipeline order and consumes reality tracking status', () => {
    const { c, modules, module, build, trail } = pipeline(); build();
    expect(modules.map((m: any) => m.name)).toEqual(['GlTextureRenderer', 'Threejs', 'rendererPatch', 'XrController', 'FullWindowCanvas', 'fplaces-runtime-error', 'fplaces-navigation']);
    module.onUpdate({ processCpuResult: { reality: { trackingStatus: 'LIMITED' } } });
    expect(trail().visible).toBe(false); expect(c.FplacesSpatialAlignment.status).toBe('LIMITED');
  });

  it('forwards the engine initialization reason from status events and per-frame tracking data', () => {
    const { c, module } = pipeline();
    const observe = vi.spyOn(c.FplacesSpatialAlignment, 'observe');
    module.listeners.find((listener: any) => listener.event === 'reality.trackingstatus')
      .process({ detail: { status: 'NORMAL', reason: 'INITIALIZING' } });
    expect(observe).toHaveBeenLastCalledWith('NORMAL', 'INITIALIZING');
    module.onUpdate({ processCpuResult: { reality: { trackingStatus: 'NORMAL', trackingReason: 'UNSPECIFIED' } } });
    expect(observe).toHaveBeenLastCalledWith('NORMAL', 'UNSPECIFIED');
  });
  it('per-frame camera-layer upkeep writes nothing to the page once layers are set (frame-rate guard)', () => {
    const { c } = pipeline();
    let writes = 0;
    const countingStyle = () => new Proxy({} as Record<string, string>, { set(target, key, value) { writes++; target[key as string] = value; return true; } });
    const elements: Record<string, any> = { camera: { style: countingStyle() }, camerafeed: { style: countingStyle() } };
    const classes = new Set<string>(['lv-compass-camera']);
    c.document = { ...c.document, getElementById: (id: string) => elements[id] ?? null,
      body: { classList: { contains: (n: string) => classes.has(n), add: (n: string) => { writes++; classes.add(n); }, remove: (n: string) => { writes++; classes.delete(n); } } } };
    const renderer = { domElement: { style: countingStyle() } };
    c.FplacesXrNavScene._ensureCameraFeedVisible(renderer);
    expect(writes).toBeGreaterThan(0); // the first frame sets the layers
    writes = 0;
    for (let i = 0; i < 30; i++) c.FplacesXrNavScene._ensureCameraFeedVisible(renderer);
    expect(writes).toBe(0);
  });

  it('a camera pause keeps the alignment suspended; resume restores it once tracking settles', () => {
    const { c, module, build, trail, settleTracking } = pipeline(); build(); const original = trail();
    module.onPaused();
    expect(trail().visible).toBe(false); expect(c.FplacesSpatialAlignment.needsManual).toBe(false);
    expect(c.FplacesSpatialAlignment.suspended).toBe(true);
    module.onResume(); expect(c.FplacesSpatialAlignment.suspended).toBe(true);
    settleTracking();
    expect(trail()).toBe(original); expect(trail().visible).toBe(true); expect(c.FplacesSpatialAlignment.aligned).toBe(true);
  });
  it('distinguishes initial camera configuration from an explicit recenter', () => {
    const { c, module, build, trail } = pipeline(); build();
    const event = module.listeners.find((l: any) => l.event === 'reality.cameraconfigured');
    event.process({ detail: { recenter: false } }); expect(trail()).toBeTruthy();
    event.process({ detail: { recenter: true } }); expect(trail()).toBeUndefined();
    const tracking = module.listeners.find((l: any) => l.event === 'reality.trackingstatus');
    tracking.process({ detail: { status: 'NORMAL' } });
    expect(c.FplacesSpatialAlignment.canCalibrate(false)).toBe(false);
  });
});

describe('calibration and route acceptance regression', () => {
  it('rejects missing heading and invalid camera pose, then succeeds on retry', () => {
    const { c, camera } = setup(); c.FplacesSpatialAlignment.observe('NORMAL');
    const manual = { manual: true };
    c.FplacesSlamHeading.getRawYawDegrees = () => null;
    expect(c.executeDemoCalibrationFlow(manual)).toBe(false);
    c.FplacesSlamHeading.getRawYawDegrees = () => 0;
    camera.position.y = NaN;
    expect(c.executeDemoCalibrationFlow(manual)).toBe(false);
    camera.position.y = 1.5;
    expect(c.executeDemoCalibrationFlow(manual)).toBe(true);
  });
  it('rebuilds via the actual navigation store setRoute acceptance path', () => {
    const { c, trail } = setup();
    vm.runInContext(readFileSync(new URL('../../../ar-nav/js/navigation-store.js', import.meta.url), 'utf8'), c);
    const nav = new c.FplacesNavigationStore(); c.__fplacesNavigator = nav;
    nav.notify = vi.fn();
    nav.setRoute(route()); const first = trail(); expect(first).toBeTruthy();
    const next = route(2); next.pathCoordinates[1] = geo(5, -10);
    nav.setRoute(next); expect(trail()).not.toBe(first);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(true);
  });
});

describe('one-tap alignment recovery', () => {
  it('rejects alignment during LIMITED tracking, then can re-align with no height input after recovery', () => {
    const { c, build, trail, nav, settleTracking } = setup(); build(); nav.alongMeters = 12;
    c.FplacesSpatialAlignment.observe('LIMITED');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(trail().visible).toBe(false);
    settleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(trail()).toBeTruthy(); expect(trail().visible).toBe(true); expect(nav.alongMeters).toBe(12);
    // The world survived LIMITED, so its floor height is reused rather than re-estimated.
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0);
    expect(c.FplacesAnchorEngine.instance.ground.physicallyVerified).toBe(false);
  });
  it('does not reuse an old-floor height reference', () => {
    const { c } = setup();
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY: -3, floorId: 'B' });
    c.FplacesSpatialAlignment.observe('NORMAL');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.kind).toBe('estimated-camera-height');
    expect(c.FplacesAnchorEngine.instance.ground.floorId).toBe('A');
  });
  it('aligns directly from the button click without opening a height form', async () => {
    const { c, trail } = setup(); c.FplacesSpatialAlignment.observe('NORMAL');
    let click: () => unknown = () => {};
    c.requestAnimationFrame = (callback: () => void) => callback();
    const create = vi.fn(() => ({ setAttribute: vi.fn(), addEventListener: (_event: string, handler: () => unknown) => { click = handler; } }));
    c.document = { getElementById: () => null, createElement: create, body: { appendChild: vi.fn() } };
    c.FplacesArCalibrationUi.inject(); await click();
    expect(create).toHaveBeenCalledTimes(1); expect(create).toHaveBeenCalledWith('button');
    expect(trail()).toBeTruthy();
  });
});

describe('Align route control (corridor alignment, no compass)', () => {
  function headingSetup() {
    const h = setup();
    const posted: any[] = [];
    h.c.FplacesArTelemetry = { post: (m: any) => posted.push(m) };
    let heading = 0;
    Object.assign(h.c.FplacesSlamHeading, { isActive: () => true, isCalibrated: () => true, getHeadingDegrees: () => heading });
    const button: any = { hidden: true, style: {} }; h.c.document = { getElementById: () => button };
    h.c.FplacesSpatialAlignment.calibrated(); // already aligned once this AR entry (mid-walk cases)
    return { ...h, button, posted, setHeading: (d: number) => { heading = d; } };
  }

  it('appears only when (re)alignment is needed, never while navigation works', () => {
    const { c, nav, button, build, trail, tick } = headingSetup();
    const gate = c.FplacesSpatialAlignment;
    gate.syncButton();
    expect(button.hidden).toBe(true); // aligned and working
    gate.invalidate('World frame changed.');
    expect(button.hidden).toBe(false); expect(button.textContent).toBe('Align route');
    c.FplacesAnchorEngine.calibrate(geo(0, 0)); gate.calibrated(); build();
    expect(button.hidden).toBe(true);
    trail().visible = false; gate.observe('NORMAL');
    gate.observeArrowVisibility(false, 1000); tick(); gate.observeArrowVisibility(false, 2000);
    expect(button.hidden).toBe(false); expect(button.textContent).toBe('Re-align'); // arrows missing while facing the route
    gate.observeArrowVisibility(true, 2100); expect(button.hidden).toBe(true);
    gate.invalidate('Camera paused.');
    nav.arrived = true; gate.syncButton(); expect(button.hidden).toBe(true);
    nav.arrived = false; c.__fplacesLiveViewParked = true; gate.syncButton(); expect(button.hidden).toBe(true);
    c.__fplacesLiveViewParked = false; c.FplacesCameraStart.isStarted = () => false;
    gate.syncButton(); expect(button.hidden).toBe(true);
  });

  it('aligns the route to the direction the camera faces, without any compass reading', () => {
    const { c, nav, settleTracking, trail } = headingSetup();
    c.FplacesOrientationCompass.getRawCompassHeading = () => null;
    nav.getAlignmentBearingDegrees = () => 90;
    c.FplacesSlamHeading.getRawYawDegrees = () => 30;
    c.FplacesSpatialAlignment.invalidate('World frame changed.'); settleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.yawOffsetDeg).toBeCloseTo(-60);
    expect(c.FplacesSlamHeading.calibrate).toHaveBeenCalledWith(c.__fplacesXrCamera, 90);
    expect(trail()).toBeTruthy(); expect(c.FplacesSpatialAlignment.aligned).toBe(true);
  });

  it('never aligns without a tap', () => {
    const { c, trail } = headingSetup();
    c.FplacesSpatialAlignment.invalidate('World frame changed.');
    expect(c.FplacesSpatialAlignment.canCalibrate(false)).toBe(false);
    expect(c.executeDemoCalibrationFlow()).toBe(false);
    expect(trail()).toBeUndefined(); expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
  });

  describe('automatic alignment on AR entry', () => {
    function entry(dir = { x: 0, y: -0.3, z: -0.95 }) {
      const h = headingSetup();
      h.nav.getAlignmentBearingDegrees = () => 90;
      h.c.FplacesSlamHeading.getRawYawDegrees = () => 30;
      h.camera.getWorldDirection = (v: any) => v.set(dir.x, dir.y, dir.z);
      // Previous AR visit ended with the camera detached.
      h.c.FplacesSpatialAlignment.invalidate('Camera detached.');
      h.c.FplacesSpatialAlignment.resetSession('live-view-opened');
      return { ...h, auto: () => h.c.FplacesXrNavScene._tryAutoAlign(h.camera) };
    }

    it('aligns by itself once tracking settles, exactly like a tap on Align route', () => {
      const { c, auto, settleTracking, trail, posted } = entry();
      c.FplacesSpatialAlignment.observe('NORMAL', 'INITIALIZING'); // start-up reset before any alignment
      expect(auto()).toBe(false); // not settled yet
      settleTracking();
      expect(auto()).toBe(true);
      expect(c.FplacesAnchorEngine.instance.yawOffsetDeg).toBeCloseTo(-60);
      expect(c.FplacesSlamHeading.calibrate).toHaveBeenCalledWith(c.__fplacesXrCamera, 90);
      expect(trail()).toBeTruthy(); expect(c.FplacesSpatialAlignment.aligned).toBe(true);
      expect(posted.some(m => m.message === 'auto-aligned')).toBe(true);
    });

    it('does not report the previous visit as an interruption', () => {
      const { c } = entry();
      expect(c.FplacesSpatialAlignment.diagnosticSnapshot?.()?.lastInvalidReason ?? null).toBeNull();
      expect(c.FplacesSpatialAlignment.lastInvalidReason ?? null).toBeNull();
    });

    it('never flashes the Align card or button while auto-alignment is imminent', () => {
      const { c, button, auto, settleTracking, tick } = entry({ x: 0, y: -0.95, z: -0.3 });
      const gate = c.FplacesSpatialAlignment;
      gate.observe('NORMAL'); gate.syncButton();
      expect(gate.autoAlignPending).toBe(true); expect(gate.needsControl).toBe(false); expect(button.hidden).toBe(true);
      settleTracking(); auto(); gate.syncButton();
      expect(button.hidden).toBe(true); // phone at the floor: still waiting quietly
      for (let i = 0; i < 24; i++) { tick(250); gate.observe('NORMAL'); } // 6 s later
      expect(gate.autoAlignPending).toBe(false); expect(button.hidden).toBe(false); // fallback: Align route
      expect(button.textContent).toBe('Align route');
    });

    it('waits while the phone points at the floor', () => {
      const { c, auto, settleTracking, posted } = entry({ x: 0, y: -0.95, z: -0.3 });
      settleTracking();
      expect(auto()).toBe(false); expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
      expect(posted.find(m => m.message === 'auto-align waiting')?.detail.reason).toBe('camera-not-level');
    });

    it('never re-aligns by itself after an alignment is lost mid-walk', () => {
      const { c, auto, settleTracking } = entry();
      settleTracking(); expect(auto()).toBe(true);
      c.FplacesSpatialAlignment.invalidate('World frame changed.'); settleTracking();
      expect(auto()).toBe(false); expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
      expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true); // the button still works
    });
  });

  it('refuses while tracking is not ready, says why on screen and in the log', () => {
    const { c, posted } = headingSetup();
    c.FplacesSpatialAlignment.observe('LIMITED');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(c.FplacesLiveViewHud.setStatus).toHaveBeenCalledWith(expect.stringContaining('not ready'), true);
    expect(posted.find(m => m.message === 'align refused')?.detail.reason).toBe('tracking-not-normal');
  });

  it('a disagreeing or swinging compass never discards a valid alignment', () => {
    const { c, tick, setHeading } = headingSetup();
    setHeading(80); c.FplacesOrientationCompass.getRawCompassHeading = () => 0;
    c.FplacesOrientationCompass.getCompassAccuracy = () => 5;
    for (let i = 0; i < 10; i++) { tick(500); c.FplacesSpatialAlignment.observe('NORMAL'); c.FplacesSpatialAlignment.checkFreshness(); }
    expect(c.FplacesSpatialAlignment.needsManual).toBe(false); expect(c.FplacesAnchorEngine.isCalibrated).toBe(true);
  });

  it('measures facing with the aligned camera heading, and has none before alignment', () => {
    const { c, nav, setHeading } = headingSetup();
    nav.getTargetBearingDegrees = () => 10;
    setHeading(355); expect(c.FplacesSpatialAlignment.facingRoute()).toBe(true);
    expect(c.FplacesSpatialAlignment.facingDeltaDegrees()).toBeCloseTo(15);
    setHeading(100); expect(c.FplacesSpatialAlignment.facingRoute()).toBe(false);
    expect(c.FplacesSpatialAlignment.facingDeltaDegrees()).toBeCloseTo(-90);
    c.FplacesSpatialAlignment.invalidate('World frame changed.');
    expect(c.FplacesSpatialAlignment.facingDeltaDegrees()).toBeNull();
  });

  it('asks for re-alignment only after arrows are missing for 800 ms while facing the route', () => {
    const { c, tick, build, trail } = headingSetup(); build(); trail().visible = false;
    const revision = c.FplacesAnchorEngine.instance.revision; const gate = c.FplacesSpatialAlignment;
    gate.observe('NORMAL');
    gate.observeArrowVisibility(false, 1000);
    tick(); gate.observeArrowVisibility(false, 1500); expect(gate.needsControl).toBe(false);
    tick(); gate.observeArrowVisibility(false, 2000); expect(gate.needsControl).toBe(true);
    gate.observeArrowVisibility(true, 2000); expect(gate.needsControl).toBe(false);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });

  it('records why alignment was lost, once per loss', () => {
    const { c, posted } = headingSetup();
    c.FplacesSpatialAlignment.invalidate('Camera paused.');
    const revision = c.FplacesAnchorEngine.instance.revision;
    c.FplacesSpatialAlignment.invalidate('Camera paused.'); c.FplacesSpatialAlignment.invalidate('Camera resumed.');
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
    expect(posted.filter(m => m.message === 'alignment lost').map(m => m.detail.reason)).toEqual(['Camera paused.']);
    expect(c.FplacesSpatialAlignment.lastInvalidReason).toBe('Camera paused.');
  });

  it('does not rebuild geometry, reset the anchor, or re-anchor during routine stable refreshes', () => {
    const { c, build, tick, trail, camera } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); build();
    const group = trail(), arrows = [...group.children], revision = c.FplacesAnchorEngine.instance.revision;
    const positions = arrows.map(a => ({ x: a.position.x, y: a.position.y, z: a.position.z, yaw: a.rotation.y }));
    const create = vi.spyOn(c.FplacesFloorArrows, 'createTrailSegment');
    for (let i = 0; i < 12; i++) {
      camera.position.x = Math.sin(i) * .05;
      tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.FplacesWorldRoute.update({ navigator: c.__fplacesNavigator });
    }
    expect(trail()).toBe(group); expect(group.children).toEqual(arrows); expect(create).not.toHaveBeenCalled();
    expect(arrows.map(a => ({ x: a.position.x, y: a.position.y, z: a.position.z, yaw: a.rotation.y }))).toEqual(positions);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });

  it('the AR start-up path never aligns by itself', () => {
    const src = readFileSync(new URL('../../../ar-nav/js/xr-nav-scene.js', import.meta.url), 'utf8') +
      readFileSync(new URL('../../../ar-nav/js/bootstrap.js', import.meta.url), 'utf8');
    expect(src).not.toMatch(/executeDemoCalibrationFlow\?\.\(\)|TryAutoCalibrate|autoCalibrate/);
  });
});

describe('Align route loading feedback', () => {
  function buttonSetup({ settled = true } = {}) {
    const env = setup({ settled }); const { c } = env;
    const attributes = new Map<string, string>();
    let click: () => Promise<boolean>;
    const frames: Array<() => void> = [];
    const button: any = {
      style: {}, hidden: true, disabled: false,
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      getAttribute: (name: string) => attributes.get(name) ?? null,
      addEventListener: (_event: string, callback: () => Promise<boolean>) => { click = callback; },
    };
    c.document = { getElementById: (id: string) => id === 'fplaces-calibrate-btn' ? button : null, body: {} };
    c.requestAnimationFrame = (callback: () => void) => frames.push(callback);
    // Start from a route that needs re-aligning after a loss mid-walk.
    c.FplacesSpatialAlignment.calibrated();
    c.FplacesSpatialAlignment.invalidate('World frame changed.');
    if (settled) env.settleTracking(); else c.FplacesSpatialAlignment.observe('NORMAL');
    c.FplacesArCalibrationUi.inject();
    return { ...env, button, click: () => click(), paint: () => frames.shift()!() };
  }

  it('paints loading before alignment, ignores repeated taps, and retains loading through HUD refreshes', async () => {
    const { c, button, click, paint } = buttonSetup();
    let finish: (result: boolean) => void = () => {};
    const align = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
    c.executeDemoCalibrationFlow = align;
    const pending = click();
    expect(button.disabled).toBe(true); expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toBe('Aligning…'); expect(await click()).toBe(false);
    paint(); expect(align).not.toHaveBeenCalled();
    paint(); await Promise.resolve(); expect(align).toHaveBeenCalledOnce();
    c.FplacesArCalibrationUi.inject();
    c.FplacesSpatialAlignment.syncButton();
    expect(button.hidden).toBe(false); expect(button.disabled).toBe(true); expect(button.textContent).toBe('Aligning…');
    finish(true); expect(await pending).toBe(true);
    expect(button.disabled).toBe(false); expect(button.getAttribute('aria-busy')).toBe('false');
    expect(button.textContent).toBe('Align route'); expect(button.hidden).toBe(false);
  });

  it.each(['not-ready', 'exception'])('clears loading after %s and allows another attempt', async failure => {
    const { c, button, click, paint, settleTracking } = buttonSetup();
    const align = vi.fn(() => { if (failure === 'exception') throw new Error('tracking interrupted'); return false; });
    c.executeDemoCalibrationFlow = align;
    const pending = click(); paint(); paint(); expect(await pending).toBe(false);
    expect(button.disabled).toBe(false); expect(button.getAttribute('aria-busy')).toBe('false');
    expect(button.textContent).toBe('Align route'); expect(button.hidden).toBe(false);
    if (failure === 'exception') expect(c.FplacesLiveViewHud.setStatus).toHaveBeenCalledWith(expect.stringContaining('try again'), true);
    settleTracking();
    align.mockImplementation(() => true);
    const retry = click(); paint(); paint(); expect(await retry).toBe(true);
    expect(align).toHaveBeenCalledTimes(2); expect(button.disabled).toBe(false);
  });

  it('keeps loading visible through actual calibration and restores the normal button afterward', async () => {
    const { c, button, click, paint, trail } = buttonSetup();
    const calibrate = c.FplacesAnchorEngine.calibrate;
    vi.spyOn(c.FplacesAnchorEngine, 'calibrate').mockImplementation((...args: unknown[]) => {
      expect(button.disabled).toBe(true); expect(button.textContent).toBe('Aligning…');
      return calibrate(...args);
    });
    const pending = click(); paint(); paint(); expect(await pending).toBe(true);
    expect(trail()).toBeTruthy(); expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Re-align'); expect(button.getAttribute('aria-busy')).toBe('false');
  });

  it('cancels alignment if the AR screen is parked while waiting for a paint', async () => {
    const { c, button, click, paint } = buttonSetup();
    const calibrate = vi.spyOn(c.FplacesAnchorEngine, 'calibrate');
    const pending = click(); c.__fplacesLiveViewParked = true; c.FplacesSpatialAlignment.syncButton();
    expect(button.hidden).toBe(true);
    paint(); paint(); expect(await pending).toBe(false);
    expect(calibrate).not.toHaveBeenCalled(); expect(button.disabled).toBe(false); expect(button.hidden).toBe(true);
  });

  it('holds the loading state until fresh tracking settles and then aligns once at unchanged route progress', async () => {
    const { c, nav, tick, button, click, paint, trail } = buttonSetup({ settled: false });
    nav.alongMeters = 12;
    const align = vi.spyOn(c, 'executeDemoCalibrationFlow');
    const pending = click(); paint(); paint(); await Promise.resolve();
    expect(button.textContent).toBe('Hold phone steady…'); expect(button.disabled).toBe(true);
    c.FplacesArCalibrationUi.inject(); c.FplacesSpatialAlignment.syncButton();
    expect(button.textContent).toBe('Hold phone steady…'); expect(await click()).toBe(false);
    for (let i = 0; i < 3; i++) {
      expect(align).not.toHaveBeenCalled();
      tick(250); c.FplacesSpatialAlignment.observe('NORMAL'); paint(); await Promise.resolve();
    }
    expect(await pending).toBe(true); expect(align).toHaveBeenCalledOnce();
    expect(nav.alongMeters).toBe(12); expect(trail()).toBeTruthy();
    expect(button.textContent).toBe('Re-align'); expect(button.disabled).toBe(false);
  });

  it('times out unsettled tracking without anchoring and allows a successful retry', async () => {
    const { c, tick, button, click, paint, settleTracking } = buttonSetup({ settled: false });
    c.FplacesSpatialAlignment.observe('NORMAL', 'INITIALIZING');
    const calibrate = vi.spyOn(c.FplacesAnchorEngine, 'calibrate');
    const pending = click(); paint(); paint(); await Promise.resolve();
    for (let i = 0; i < 5; i++) {
      tick(1000); c.FplacesSpatialAlignment.observe('NORMAL', 'INITIALIZING'); paint(); await Promise.resolve();
    }
    expect(await pending).toBe(false); expect(calibrate).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false); expect(button.getAttribute('aria-busy')).toBe('false');
    expect(c.FplacesLiveViewHud.setStatus).toHaveBeenCalledWith(expect.stringContaining('still settling'), true);
    settleTracking();
    const retry = click(); paint(); paint(); expect(await retry).toBe(true);
    expect(calibrate).toHaveBeenCalledOnce();
  });

  it.each(['parked', 'route-changed', 'camera-stopped', 'arrived'])('cancels a pending tracking wait when %s', async reason => {
    const { c, nav, button, click, paint } = buttonSetup({ settled: false });
    const calibrate = vi.spyOn(c.FplacesAnchorEngine, 'calibrate');
    const pending = click(); paint(); paint(); await Promise.resolve();
    if (reason === 'parked') c.__fplacesLiveViewParked = true;
    if (reason === 'route-changed') nav.route = route(2);
    if (reason === 'camera-stopped') c.FplacesCameraStart.isStarted = () => false;
    if (reason === 'arrived') nav.arrived = true;
    paint(); expect(await pending).toBe(false); expect(calibrate).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false); expect(button.textContent).toBe('Align route');
  });
});

describe('tracking settles before anchoring', () => {
  it('waits for 750ms of fresh NORMAL samples and does not pass merely because time elapsed', () => {
    const { c, tick } = setup({ settled: false }); const gate = c.FplacesSpatialAlignment;
    c.FplacesAnchorEngine.reset();
    gate.observe('NORMAL'); tick(750);
    expect(gate.isTrackingSettled()).toBe(false); expect(gate.canCalibrate(true)).toBe(false);
    gate.observe('NORMAL');
    expect(gate.isTrackingSettled()).toBe(true); expect(gate.canCalibrate(true)).toBe(true);
  });

  it('rejects INITIALIZING even with NORMAL status and starts the settling period after initialization finishes', () => {
    const { c, tick, trail } = setup({ settled: false }); const gate = c.FplacesSpatialAlignment;
    c.FplacesAnchorEngine.reset();
    for (let i = 0; i < 5; i++) { tick(250); gate.observe('NORMAL', 'INITIALIZING'); }
    expect(gate.canCalibrate(true)).toBe(false);
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false); expect(trail()).toBeUndefined();
    gate.observe('NORMAL', 'UNSPECIFIED');
    for (let i = 0; i < 2; i++) { tick(250); gate.observe('NORMAL', 'UNSPECIFIED'); }
    expect(gate.canCalibrate(true)).toBe(false);
    tick(250); gate.observe('NORMAL', 'UNSPECIFIED');
    expect(gate.canCalibrate(true)).toBe(true);
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true); expect(trail()).toBeTruthy();
  });

  it('restarts the settling period after sample gaps and interrupted tracking', () => {
    const { c, tick, settleTracking } = setup(); const gate = c.FplacesSpatialAlignment;
    expect(gate.isTrackingSettled()).toBe(true);
    tick(1001); expect(gate.isTrackingSettled()).toBe(false);
    gate.observe('NORMAL'); expect(gate.isTrackingSettled()).toBe(false);
    settleTracking(); expect(gate.isTrackingSettled()).toBe(true);
    gate.observe('LIMITED'); gate.observe('NORMAL');
    expect(gate.canCalibrate(true)).toBe(false); settleTracking();
    expect(gate.canCalibrate(true)).toBe(true); expect(gate.canCalibrate(false)).toBe(false);
  });

  it('keeps existing arrows hidden during recovery and preserves committed progress and floor height', () => {
    const { c, nav, tick, build, trail, settleTracking } = setup(); const gate = c.FplacesSpatialAlignment;
    nav.alongMeters = 12; build(); const original = trail();
    gate.observe('NORMAL', 'INITIALIZING'); expect(trail()).toBeUndefined();
    gate.observe('NORMAL'); tick(500); gate.observe('NORMAL');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false); expect(trail()).toBeUndefined();
    settleTracking(); expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(trail()).not.toBe(original); expect(nav.alongMeters).toBe(12);
    expect(c.__fplacesXrCamera.position.y - c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(1.5);
  });

  it('keeps the alignment through a short renderer stall (1.1 s) while tracking stays NORMAL', () => {
    const { c, nav, tick, build, trail } = setup(); const gate = c.FplacesSpatialAlignment;
    const posted: any[] = []; c.FplacesArTelemetry = { post: (m: any) => posted.push(m) };
    nav.alongMeters = 12; build(); const before = trail(); const revision = c.FplacesAnchorEngine.instance.revision;
    tick(1120); gate.observe('NORMAL');
    expect(trail()).toBe(before); expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
    expect(gate.needsManual).toBe(false);
    expect(posted.find(m => m.message === 'tracking stall tolerated')?.detail.gapMs).toBe(1120);
  });

  it('a long tracking gap hides the arrows, then keeps the alignment if the camera did not jump', () => {
    const { c, nav, tick, build, trail, settleTracking } = setup(); const gate = c.FplacesSpatialAlignment;
    nav.alongMeters = 12; build(); const original = trail(); const revision = c.FplacesAnchorEngine.instance.revision;
    tick(2600); gate.observe('NORMAL');
    expect(trail().visible).toBe(false); expect(gate.suspended).toBe(true);
    settleTracking();
    expect(trail()).toBe(original); expect(trail().visible).toBe(true);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision); expect(nav.alongMeters).toBe(12);
  });

  it('drops the alignment if the AR world jumped while tracking recovered (likely a reset)', () => {
    const { c, tick, build, trail, camera, settleTracking } = setup(); const gate = c.FplacesSpatialAlignment;
    build(); tick(2600); gate.observe('NORMAL'); expect(gate.suspended).toBe(true);
    camera.position.x += 5; settleTracking();
    expect(trail()).toBeUndefined(); expect(gate.needsManual).toBe(true);
    expect(gate.lastInvalidReason).toContain('AR world moved');
  });

  it('LOST and engine re-initialization still require re-alignment immediately', () => {
    for (const [status, reason] of [['LOST', undefined], ['NORMAL', 'INITIALIZING']] as const) {
      const { c, build, trail } = setup(); build();
      c.FplacesSpatialAlignment.observe(status, reason);
      expect(trail()).toBeUndefined(); expect(c.FplacesSpatialAlignment.needsManual).toBe(true);
    }
  });

  it('gives up and asks to re-align if tracking stays degraded past the recovery window', () => {
    const { c, tick, build, trail } = setup(); const gate = c.FplacesSpatialAlignment;
    build(); gate.observe('LIMITED'); expect(gate.suspended).toBe(true);
    for (let i = 0; i < 8; i++) { tick(2000); gate.observe('LIMITED'); }
    expect(trail()).toBeUndefined(); expect(gate.needsManual).toBe(true);
    expect(gate.lastInvalidReason).toContain('did not recover');
  });
});

describe('floor height at alignment', () => {
  function withHits(ys: Array<number | null>, measure = true) {
    const h = setup(); h.c.FPLACES_AR_CONFIG = { ...h.c.FPLACES_AR_CONFIG, measureFloorAtAlignment: measure }; h.c.FplacesAnchorEngine.reset(); h.c.FplacesSpatialAlignment.invalidate('World frame changed.'); h.settleTracking();
    let i = 0;
    h.c.XR8 = { XrController: { hitTest: () => { const y = ys[i++ % ys.length]; return y == null ? [] : [{ position: { x: 0, y, z: -2 } }]; } } };
    return h;
  }
  it('uses a fixed 1.5 m camera height by default, ignoring hit tests', () => {
    const h = withHits([0.31, 0.29, 0.3, 0.32, 0.3], false);
    expect(h.c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(h.c.FplacesAnchorEngine.instance.ground).toMatchObject({ kind: 'estimated-camera-height', physicallyVerified: false });
    expect(h.c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0, 5); // camera at 1.5 m
  });
  it('uses the engine-detected floor when measuring is enabled and hit tests agree', () => {
    const h = withHits([0.31, 0.29, 0.3, 0.32, 0.3]); // camera at 1.5 m -> phone held 1.2 m above this floor
    expect(h.c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(h.c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0.304, 2);
    expect(h.c.FplacesAnchorEngine.instance.ground).toMatchObject({ kind: 'detected-surface', physicallyVerified: true });
  });
  it('falls back to the 1.5 m estimate when the floor cannot be seen or hits disagree', () => {
    for (const ys of [[null], [0.3, null, null, null, null], [0.1, 0.6, null, null, null], [1.4, 1.45, 1.42]]) {
      const h = withHits(ys);
      expect(h.c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
      expect(h.c.FplacesAnchorEngine.instance.ground).toMatchObject({ kind: 'estimated-camera-height', physicallyVerified: false });
      expect(h.c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0, 5);
    }
  });
});
