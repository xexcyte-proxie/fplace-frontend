import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THREE, runtime } from '../../test-support/ar-runtime';
import { installQualifiedArContext } from '../../test-support/qualified-ar-context';

const geo = (x: number, z: number, floorId = 'A', legId = 'walk') =>
  ({ latitude: -z / 111195, longitude: x / 111195, floorId, legId });
const route = (version = 1) => ({ version, pathCoordinates: [geo(0, 0), geo(0, -10), geo(0, -20), geo(0, -30), geo(0, -40)] });
function setup() {
  const { c, tick } = runtime();
  c.setTimeout = vi.fn(); c.clearTimeout = vi.fn();
  for (const file of ['geo-math', 'route-geometry', 'anchorEngine', 'visual-route-state', 'floor-transitions', 'spatial-alignment', 'alignment-request', 'pathGeometry', 'world-route-scene', 'xr-nav-scene']) {
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  }
  c.FplacesArDebug = { log: vi.fn(), warn: vi.fn() };
  c.FplacesLiveViewHud = { setStatus: vi.fn(), showAlignmentFeedback: vi.fn() };
  c.FplacesSlamHeading = { getRawYawDegrees: () => 0, calibrate: vi.fn() };
  c.FplacesOrientationCompass = { getRawCompassHeading: vi.fn(() => 0) };
  c.FplacesSlamPose = { deactivate: vi.fn(), calibrate: vi.fn() };
  const scene = new THREE.Group();
  const camera = { position: new THREE.Vector3(0, 1.5, 0), worldToLocal: (point: any) => point };
  const nav: any = { route: route(), _trackedFloorId: 'A', _authoritativeAlongPathM: 0,
    _displayAlongPathM: 0, getState: () => ({ arrived: nav.arrived }),
    getTargetBearingDegrees: () => 0,
    ensureSnap: () => ({ ...geo(0, 0), distanceAlongPathMeters: nav._authoritativeAlongPathM }) };
  c.__fplacesNavigator = nav;
  c.__fplacesXrScene = scene; c.__fplacesXrCamera = camera;
  c.FplacesCameraStart = { isStarted: () => true };
  installQualifiedArContext(c, nav);
  c.FplacesWorldRoute.attach({ THREE, scene, camera });
  const calibrate = (groundY = 0) => c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY, floorId: nav._trackedFloorId });
  calibrate();
  const build = () => c.FplacesWorldRoute.setRoute(nav);
  const trail = () => scene.getObjectByName(c.FplacesIncrementalPath.TRAIL_GROUP_NAME);
  return { c, tick, scene, camera, nav, calibrate, build, trail };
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
    expect(trail().children[0].position.y).toBeCloseTo(-.98);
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
    nav.route = { pathCoordinates: [geo(0, 0, 'B'), geo(0, -40, 'B')] }; nav._trackedFloorId = 'B';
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
    nav._authoritativeAlongPathM = 15; build();
    expect(scene.getObjectByName(c.FplacesIncrementalPath.DESTINATION_GROUP_NAME)).toBeUndefined();
    nav._trackedFloorId = 'B'; c.FplacesWorldRoute.ensureRibbon();
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY: 0 }); nav._authoritativeAlongPathM = 25;
    c.FplacesWorldRoute.ensureRibbon();
    expect(trail().children[0].userData.alongM).toBe(6);
  });
});

describe('ground reference and tracking gate', () => {
  it('labels missing ground as a fallback and validates finite inputs with retry', () => {
    const { c } = setup(); const anchor = c.FplacesAnchorEngine;
    anchor.calibrate(geo(0, 0)); expect(anchor.instance.ground.kind).toBe('estimated-origin-height');
    expect(anchor.calibrate(geo(0, 0), { groundY: NaN })).toBe(false); expect(anchor.isCalibrated).toBe(false);
    expect(anchor.calibrate(geo(0, 0), { groundY: -1.2 })).toBe(true);
    expect(anchor.instance.getGroundY()).toBeCloseTo(-1.18);
    expect(anchor.instance.ground.physicallyVerified).toBe(false);
    c.FPLACES_AR_CONFIG.groundOffsetM = .02; expect(anchor.instance.getGroundY()).toBeCloseTo(-1.18);
  });
  it.each(['Tracking interrupted.', 'Camera paused.', 'Camera resumed.', 'World frame changed.'])('hides stale geometry on %s and requires manual recovery', reason => {
    const { c, nav, build, trail } = setup(); build(); nav._authoritativeAlongPathM = 12;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); c.FplacesSpatialAlignment.invalidate(reason);
    expect(trail()).toBeUndefined(); expect(nav._authoritativeAlongPathM).toBe(12);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); expect(c.FplacesSpatialAlignment.canCalibrate(false)).toBe(false);
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
  });
  it('rejects manual calibration during LIMITED tracking and restores only after NORMAL', () => {
    const { c, build, trail } = setup(); build();
    c.FplacesSpatialAlignment.observe('LIMITED'); expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(false);
    expect(trail()).toBeUndefined(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
  });
  it('expires tracking samples rather than leaving stale arrows', () => {
    const { c, tick, build, trail } = setup(); build(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    for (let i = 0; i < 7; i++) tick();
    c.FplacesSpatialAlignment.checkFreshness(); expect(trail()).toBeUndefined();
  });
  it('one-tap alignment preserves a valid ground estimate and parent progress', () => {
    const { c, nav, camera } = setup(); nav._authoritativeAlongPathM = 12;
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY: .3, floorId: 'A', groundWorldSessionId:c.FplacesArReadiness.worldSessionId });
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(.3);
    expect(nav._authoritativeAlongPathM).toBe(12);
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
  it('keeps retained transforms fixed until geometry identity changes', () => {
    const { c, scene } = setup();
    const points = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -40 }];
    const options = { cameraX: 0, cameraZ: 0, alongPathM: 0, floorY: 0 };
    const group = c.FplacesIncrementalPath.extend(THREE, scene, points, options); const arrow = group.children[0];
    points[1].x = 40; points[1].z = 0;
    c.FplacesIncrementalPath.extend(THREE, scene, points, { ...options, floorY: -1 });
    expect(group.children[0]).toBe(arrow);
    expect(arrow.position.x).toBe(0); expect(arrow.position.y).toBe(0); expect(arrow.position.z).toBe(-2);
    const rebuilt = c.FplacesIncrementalPath.extend(THREE, scene, points, { ...options, floorY: -1, geometryIdentity: 'new-anchor' });
    expect(rebuilt.children[0]).not.toBe(arrow); expect(rebuilt.children[0].position.x).toBe(2);
    expect(rebuilt.children[0].position.y).toBe(-1);
  });
});

describe('XR8 pipeline wiring', () => {
  function pipeline() {
    const env = setup(); const { c, nav } = env;
    c.THREE = { ...THREE, HemisphereLight: class extends THREE.Group {} };
    c.document = { getElementById: () => ({ addEventListener: vi.fn() }) };
    c.addEventListener = vi.fn();
    const module = (name: string) => ({ pipelineModule: () => ({ name }) });
    c.XR8 = { GlTextureRenderer: module('GlTextureRenderer'), Threejs: module('Threejs'),
      XrController: { configure: vi.fn(), pipelineModule: vi.fn(() => ({ name: 'XrController' })) }, addCameraPipelineModules: vi.fn() };
    c.XRExtras = { FullWindowCanvas: module('FullWindowCanvas') };
    c.FplacesXrRendererPatch = { createModule: () => ({ name: 'rendererPatch' }) };
    c.FplacesXrNavScene.start({ navigator: nav, hud: { update: vi.fn() } });
    const modules = c.XR8.addCameraPipelineModules.mock.calls[0][0];
    return { ...env, modules, module: modules.at(-1) };
  }
  function readyScene(env: ReturnType<typeof pipeline>) {
    const { c, nav, scene, camera } = env;
    const element = { style: {}, addEventListener: vi.fn() };
    c.document = { getElementById: () => element,
      body: { classList: { add: vi.fn(), remove: vi.fn(), contains: () => false } } };
    c.FplacesXrRendererPatch.readXrScene = () => ({ scene, camera });
    c.FplacesRouteBridge = { sendToFlutter: vi.fn() };
    c.FPLACES_AR_CONFIG.useGpsProgress = false;
    nav.notify = vi.fn();
    vm.runInContext(readFileSync(new URL('../../../ar-nav/js/trail-stability.js', import.meta.url), 'utf8'), c);
  }
  it('configures meter-based tracking before creating the controller pipeline', () => {
    const { c } = pipeline();
    expect(c.XR8.XrController.configure).toHaveBeenCalledWith({ enableLighting: false, scale: 'absolute' });
    expect(c.XR8.XrController.configure.mock.invocationCallOrder[0]).toBeLessThan(c.XR8.XrController.pipelineModule.mock.invocationCallOrder[0]);
    expect(c.__fplacesXrScaleMode).toBe('absolute');
  });
  it('preserves pipeline order and consumes reality tracking status', () => {
    const { c, modules, module, build, trail } = pipeline(); build();
    expect(modules.map((m: any) => m.name)).toEqual(['GlTextureRenderer', 'Threejs', 'rendererPatch', 'XrController', 'FullWindowCanvas', 'fplaces-runtime-error', 'fplaces-navigation']);
    module.onUpdate({ processCpuResult: { reality: { trackingStatus: 'LIMITED' } } });
    expect(trail()).toBeUndefined(); expect(c.FplacesSpatialAlignment.status).toBe('LIMITED');
  });
  it.each([true, false])('renders the first healthy frame only with qualified position=%s', reliable => {
    const env = pipeline(); readyScene(env);
    const { c, module, trail, nav } = env;
    c.performance.now = () => 50;
    c.FplacesSpatialAlignment.beginCameraSession();
    c.__fplacesNavigationProgress = { navigationAuthority: 'parent-live', positionReliable: reliable };
    c.__fplacesTryAutoCalibrate = vi.fn((reason: string) => reason === 'first-tracked-frame'
      ? c.executeDemoCalibrationFlow({ quiet: true }) : false);
    module.onUpdate({ processCpuResult: { reality: { trackingStatus: 'NORMAL' } } });
    if (!reliable) {
      expect(c.__fplacesTryAutoCalibrate).not.toHaveBeenCalledWith('first-tracked-frame');
      expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
      expect(trail()).toBeUndefined();
      expect(nav._authoritativeAlongPathM).toBe(0);
      return;
    }
    expect(c.__fplacesTryAutoCalibrate).toHaveBeenCalledWith('first-tracked-frame');
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(true);
    expect(trail().children.length).toBeGreaterThan(0);
    expect(trail().userData.trackingVisible).toBe(true);
    expect(trail().children[0].children[0].material.visible).not.toBe(false);
    expect(nav._authoritativeAlongPathM).toBe(0);
    expect(c.__fplacesNavigationProgress.positionReliable).toBe(true);
  });
  it('starts a fresh visual alignment on a new camera run while preserving accepted navigation progress', () => {
    const env = pipeline(); readyScene(env);
    const { c, nav } = env;
    nav._authoritativeAlongPathM = 12;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    c.FplacesSpatialAlignment.invalidate('Camera detached.');
    expect(c.FplacesSpatialAlignment.needsManual).toBe(true);
    const begin = vi.spyOn(c.FplacesSpatialAlignment, 'beginCameraSession');
    c.XR8.run = vi.fn(); c.XR8.XrConfig = { device: () => ({ ANY: 'ANY' }) };
    c.__fplacesRunXrEngine();
    expect(c.XR8.run).toHaveBeenCalledOnce(); expect(begin).toHaveBeenCalledOnce();
    expect(c.FplacesSpatialAlignment.needsManual).toBe(false);
    expect(c.FplacesSpatialAlignment.canCalibrate(false)).toBe(false);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.FplacesSpatialAlignment.canCalibrate(false)).toBe(true);
    expect(c.executeDemoCalibrationFlow({ quiet: true })).toBe(true);
    expect(nav._authoritativeAlongPathM).toBe(12);
    const revision = c.FplacesAnchorEngine.instance.revision;
    c.__fplacesXrSessionActive = true; c.__fplacesRunXrEngine();
    expect(begin).toHaveBeenCalledOnce(); expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it.each(['onPaused', 'onResume'])('invalidates via the actual %s callback', callback => {
    const { c, module, build, trail } = pipeline(); build(); module[callback]();
    expect(trail()).toBeUndefined(); expect(c.FplacesSpatialAlignment.needsManual).toBe(true);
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
    const { c, camera } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    const manual = { manual: true };
    c.FplacesSlamHeading.getRawYawDegrees = () => null;
    expect(c.executeDemoCalibrationFlow(manual)).toBe(false);
    c.FplacesSlamHeading.getRawYawDegrees = () => 0;
    camera.position.y = NaN;
    expect(c.executeDemoCalibrationFlow(manual)).toBe(false);
    camera.position.y = 1.5;
    expect(c.executeDemoCalibrationFlow(manual)).toBe(true);
  });
  it('rebuilds via the actual navigator setRoute acceptance path', () => {
    const { c, trail } = setup();
    vm.runInContext(readFileSync(new URL('../../../ar-nav/js/route-navigator.js', import.meta.url), 'utf8'), c);
    c.FplacesArDebug.routeSummary = () => ({});
    const nav = new c.FplacesRouteNavigator(); c.__fplacesNavigator = nav;
    nav.notify = vi.fn(); nav.stopGps = vi.fn();
    nav.setRoute(route()); const first = trail(); expect(first).toBeTruthy();
    const next = route(2); next.pathCoordinates[1] = geo(5, -10);
    nav.setRoute(next); expect(trail()).not.toBe(first);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(true);
  });
});

describe('one-tap alignment recovery', () => {
  it('rejects LIMITED tracking, then restores the trail with no height input after recovery', () => {
    const { c, build, trail, nav } = setup(); build(); nav._authoritativeAlongPathM = 12;
    c.FplacesSpatialAlignment.observe('LIMITED');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(trail()).toBeUndefined();
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(trail()).toBeTruthy(); expect(nav._authoritativeAlongPathM).toBe(12);
    expect(c.FplacesAnchorEngine.instance.ground.kind).toBe('configured-height-estimate');
    expect(c.FplacesAnchorEngine.instance.ground.physicallyVerified).toBe(false);
  });
  it('does not reuse an old-floor height reference', () => {
    const { c } = setup();
    c.FplacesAnchorEngine.calibrate(geo(0, 0), { groundY: -3, floorId: 'B' });
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.kind).toBe('configured-height-estimate');
    expect(c.FplacesAnchorEngine.instance.ground.floorId).toBe('A');
  });
  it('starts one alignment request from the button click without opening a height form', () => {
    const { c, trail } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    let click: () => void = () => {};
    const create = vi.fn(() => ({ addEventListener: (_event: string, handler: () => void) => { click = handler; } }));
    c.document = { getElementById: (id: string) => id === 'fplaces-floor-height-btn' ? {} : null, createElement: create, body: { appendChild: vi.fn() } };
    c.FplacesArCalibrationUi.inject(); click();
    expect(c.FplacesAlignmentRequest.pending).toBe(true);
    c.setTimeout.mock.calls[0][0]();
    expect(c.FplacesAlignmentRequest.pending).toBe(false);
    expect(create).toHaveBeenCalledTimes(1); expect(create).toHaveBeenCalledWith('button');
    expect(trail()).toBeTruthy();
  });
});

describe('conditional alignment control', () => {
  it('stays hidden during normal navigation, including looking away and returning', () => {
    const { c, build, camera, tick } = setup();
    const button = { hidden: false }; c.document = { getElementById: () => button };
    c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); build();
    camera.worldToLocal = (p: any) => { p.z = -p.z; return p; }; tick();
    expect(button.hidden).toBe(true);
    camera.worldToLocal = (p: any) => p; tick();
    expect(button.hidden).toBe(true);
  });
  it('waits for valid tracking and facing before showing recovery, then hides after alignment', () => {
    const { c, build, trail, tick } = setup();
    const button = { hidden: true }; c.document = { getElementById: () => button };
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); build();
    c.FplacesSpatialAlignment.observe('LIMITED');
    expect(button.hidden).toBe(true); expect(trail()).toBeUndefined();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(button.hidden).toBe(true);
    tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); expect(button.hidden).toBe(false);
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(trail()).toBeTruthy(); expect(button.hidden).toBe(true);
  });
  it('shows a late-created control when recalibration was already required', () => {
    const { c, tick } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick(); c.FplacesSpatialAlignment.invalidate('World frame changed.'); c.__testSettleTracking();
    let button: any = null;
    c.document = { getElementById: () => button,
      createElement: () => ({ addEventListener: vi.fn() }), body: { appendChild: (node: any) => { button = node; } } };
    c.FplacesArCalibrationUi.inject(); expect(button.hidden).toBe(false);
  });
});

describe('Align Route acceptance: direction, visibility and stable recovery', () => {
  it('requires 800ms missing arrows; short disappearances never show recovery or change the anchor', () => {
    const { c, tick, build, trail } = setup(); build(); trail().visible = false;
    const button = { hidden: false }; c.document = { getElementById: () => button };
    const revision = c.FplacesAnchorEngine.instance.revision;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    c.FplacesSpatialAlignment.observeArrowVisibility(false, 1000);
    tick(); c.FplacesSpatialAlignment.observeArrowVisibility(false, 1500); expect(button.hidden).toBe(true);
    tick(); c.FplacesSpatialAlignment.observeArrowVisibility(false, 2000); expect(button.hidden).toBe(false);
    c.FplacesSpatialAlignment.observeArrowVisibility(true, 2000); expect(button.hidden).toBe(true);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it('never offers recovery when facing away; requires facing the route steadily on return', () => {
    const { c, tick } = setup(); const button = { hidden: true }; c.document = { getElementById: () => button };
    let heading = 180; c.FplacesOrientationCompass.getRawCompassHeading = () => heading;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); c.FplacesSpatialAlignment.invalidate('World frame changed.');
    for (let i = 0; i < 3; i++) { tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); }
    expect(button.hidden).toBe(true);
    // An independent true-north reading permits calibration at any facing.
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
    heading = 0; c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
    tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); expect(button.hidden).toBe(false);
    heading = 90; c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); expect(button.hidden).toBe(true);
  });
  it.each([null, undefined, NaN])('rejects missing heading %s even if a stale button click is delivered', heading => {
    const { c, tick, build } = setup(); build(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    tick(); c.FplacesSpatialAlignment.invalidate('World frame changed.'); c.__testSettleTracking();
    c.FplacesOrientationCompass.getRawCompassHeading = () => heading;
    const revision = c.FplacesAnchorEngine.instance.revision;
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it('does not substitute route direction for an independently verified heading', () => {
    const { c, nav } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    nav.getTargetBearingDegrees = () => 350;
    c.FplacesOrientationCompass.getRawCompassHeading = () => 10;
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
    nav.getTargetBearingDegrees = () => 90;
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
    c.FplacesOrientationCompass.getRawCompassHeading = () => 90;
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(true);
  });
  it('requests heading no older than 1500ms and hides when that evidence becomes stale', () => {
    const { c, tick } = setup(); const button = { hidden: true }; c.document = { getElementById: () => button };
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick(); c.FplacesSpatialAlignment.invalidate('World frame changed.'); c.__testSettleTracking();
    expect(button.hidden).toBe(false);
    const raw = vi.fn((maxAge: number) => maxAge <= 1500 ? null : 0); c.FplacesOrientationCompass.getRawCompassHeading = raw;
    c.FplacesSpatialAlignment.syncButton(); expect(raw).toHaveBeenCalledWith(1500); expect(button.hidden).toBe(true);
  });
  it('binds a reused hidden button once and removes legacy inline hiding only when recovery is eligible', () => {
    const { c, tick, build, trail } = setup(); build();
    const handlers: Array<() => void> = [];
    const button = { hidden: true, style: { display: 'none', visibility: 'hidden', opacity: '0' },
      addEventListener: (_: string, fn: () => void) => handlers.push(fn) };
    c.document = { getElementById: () => button };
    c.FplacesArCalibrationUi.inject(); c.FplacesArCalibrationUi.inject(); expect(handlers).toHaveLength(1);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick(); c.FplacesSpatialAlignment.invalidate('World frame changed.'); c.__testSettleTracking();
    expect(button.hidden).toBe(false); expect(button.style.display).toBe('');
    handlers[0](); expect(button.disabled).toBe(true);
    c.setTimeout.mock.calls[0][0]();
    expect(trail()).toBeTruthy(); expect(button.hidden).toBe(true); expect(button.disabled).toBe(false);
  });
  it('does not offer recovery after arrival, at intentional trail clearing, or while AR is parked', () => {
    const { c, nav, tick } = setup(); const button = { hidden: true }; c.document = { getElementById: () => button };
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick(); c.FplacesSpatialAlignment.invalidate('World frame changed.'); c.__testSettleTracking();
    nav.arrived = true; c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
    nav.arrived = false; c.__fplacesLiveViewParked = true; c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
    c.__fplacesLiveViewParked = false; c.FplacesAnchorEngine.calibrate(geo(0, 0)); c.FplacesSpatialAlignment.calibrated();
    nav.distanceRemainingToDestinationMeters = () => 1;
    c.FplacesSpatialAlignment.observeArrowVisibility(false, 1000); tick(); tick(); c.FplacesSpatialAlignment.observeArrowVisibility(false, 2000);
    expect(button.hidden).toBe(true);
  });
  it('does not rebuild geometry, reset the anchor, or re-anchor during routine stable refreshes', () => {
    const { c, build, tick, trail, camera } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); build();
    const group = trail(), arrows = [...group.children], revision = c.FplacesAnchorEngine.instance.revision;
    const positions = arrows.map(a => ({ x: a.position.x, y: a.position.y, z: a.position.z, yaw: a.rotation.y }));
    const create = vi.spyOn(c.FplacesFloorArrows, 'createTrailSegment');
    for (let i = 0; i < 12; i++) {
      camera.position.x = Math.sin(i) * .05;
      tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); c.FplacesWorldRoute.update({ navigator: c.__fplacesNavigator });
    }
    expect(trail()).toBe(group); expect(group.children).toEqual(arrows); expect(create).not.toHaveBeenCalled();
    expect(arrows.map(a => ({ x: a.position.x, y: a.position.y, z: a.position.z, yaw: a.rotation.y }))).toEqual(positions);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it('invalidates a lost world once and never treats repeated loss notifications as new anchor frames', () => {
    const { c } = setup(); c.FplacesSpatialAlignment.invalidate('Camera paused.');
    const revision = c.FplacesAnchorEngine.instance.revision;
    c.FplacesSpatialAlignment.invalidate('Camera paused.'); c.FplacesSpatialAlignment.invalidate('Camera resumed.');
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
});

describe('source-branch automatic calibration safeguards', () => {
  function bootstrap() {
    const h = setup(), { c, nav } = h;
    c.FplacesRouteNavigator = function () { return nav; };
    c.FPLACES_AR_CONFIG.xrMode = 'fallback'; c.FPLACES_AR_CONFIG.autoCalibrate = true;
    c.FplacesRouteBridge = { onRoute: vi.fn() };
    c.setTimeout = vi.fn(); c.setInterval = vi.fn(); c.addEventListener = vi.fn();
    c.document = { addEventListener: vi.fn(), getElementById: () => null };
    vm.runInContext(readFileSync(new URL('../../../ar-nav/js/bootstrap.js', import.meta.url), 'utf8'), c);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    return h;
  }
  it('does not recalibrate a valid anchor when arrows are temporarily missing or offscreen', () => {
    const { c, build } = bootstrap(); build(); const revision = c.FplacesAnchorEngine.instance.revision;
    const calibrate = vi.spyOn(c, 'executeDemoCalibrationFlow');
    c.FplacesPathGeometry.hasRibbon = () => false;
    for (let i = 0; i < 20; i++) c.__fplacesTryAutoCalibrate('retry');
    expect(calibrate).not.toHaveBeenCalled(); expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it('reports a failed initial calibration and never auto-recovers a manually invalidated world', () => {
    const { c } = bootstrap(); c.FplacesAnchorEngine.reset();
    c.executeDemoCalibrationFlow = vi.fn(() => false);
    expect(c.__fplacesTryAutoCalibrate('initial')).toBe(false);
    expect(c.executeDemoCalibrationFlow).toHaveBeenCalledOnce();
    c.FplacesSpatialAlignment.invalidate('World frame changed.'); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.__fplacesTryAutoCalibrate('after-reset')).toBe(false);
    expect(c.executeDemoCalibrationFlow).toHaveBeenCalledOnce();
  });
  it('places the first trail as soon as healthy tracking arrives after the startup retry window', () => {
    const { c, trail } = bootstrap();
    const heartbeat = c.setInterval.mock.calls[0][0];
    c.FplacesAnchorEngine.reset();
    c.__fplacesXrScaleMode = 'absolute';
    c.performance.now = () => 20_000;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    heartbeat();
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(true);
    expect(trail().children.length).toBeGreaterThan(0);
    const revision = c.FplacesAnchorEngine.instance.revision;
    heartbeat();
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
  });
  it('does not auto-place arrows after parking or while the document is hidden', () => {
    const { c } = bootstrap();
    const heartbeat = c.setInterval.mock.calls[0][0];
    c.FplacesAnchorEngine.reset();
    const calibrate = vi.spyOn(c, 'executeDemoCalibrationFlow');
    c.__fplacesLiveViewParked = true; heartbeat();
    c.__fplacesLiveViewParked = false; c.document.visibilityState = 'hidden'; heartbeat();
    expect(calibrate).not.toHaveBeenCalled();
  });
  it('refreshes parent navigation on camera start and while stationary', () => {
    const { c, nav } = bootstrap();
    const heartbeat = c.setInterval.mock.calls[0][0];
    nav.route.routeId = 'live-route'; nav.route.routeVersion = 2;
    nav.isParentLiveAuthority = () => true;
    c.parent = { postMessage: vi.fn() }; c.location.origin = 'https://fplaces.test';
    c.__fplacesOnCameraStarted(); heartbeat();
    expect(c.parent.postMessage).toHaveBeenCalledTimes(2);
    expect(c.parent.postMessage).toHaveBeenLastCalledWith({
      type: 'fplaces_ar_request_navigation', routeId: 'live-route', routeVersion: 2,
    }, c.location.origin);
    c.__fplacesLiveViewParked = true; heartbeat();
    expect(c.parent.postMessage).toHaveBeenCalledTimes(2);
  });
});

describe('AR malfunction detection', () => {
  function driftSetup() {
    const h = setup();
    const button = { hidden: true };
    h.c.document = { getElementById: () => button };
    Object.assign(h.c.FplacesSlamHeading, {
      isActive: () => true, isCalibrated: () => true, getHeadingDegrees: () => 80, getRawYawDegrees: () => 80,
    });
    h.c.FplacesOrientationCompass.getCompassAccuracy = () => 5;
    h.c.FplacesAnchorEngine.instance.registration = {mode:'absolute-heading',worldSessionId:h.c.FplacesArReadiness.worldSessionId,
      mapId:h.nav.route.mapId,evidenceId:h.nav.spatial.qualification.evidenceId,floorId:'A',headingReference:'true'};
    return { ...h, button };
  }
  it('requires sustained AR/compass disagreement, then offers manual recovery without moving progress', () => {
    const { c, tick, button, nav } = driftSetup();
    const progress = nav._authoritativeAlongPathM;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); expect(button.hidden).toBe(true);
    for (let i = 0; i < 3; i++) { tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); }
    expect(c.FplacesSpatialAlignment.needsManual).toBe(true);
    expect(button.hidden).toBe(false);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
    expect(nav._authoritativeAlongPathM).toBe(progress);
    c.FplacesSpatialAlignment.calibrated(); expect(button.hidden).toBe(true);
  });
  it('does not flag a brief mismatch or an inaccurate compass', () => {
    const { c, tick } = driftSetup();
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick();
    c.FplacesSlamHeading.getRawYawDegrees = () => 0;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick();
    c.FplacesSlamHeading.getRawYawDegrees = () => 80;
    c.FplacesOrientationCompass.getCompassAccuracy = () => 70;
    for (let i = 0; i < 5; i++) { tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); }
    expect(c.FplacesSpatialAlignment.needsManual).toBe(false);
  });
  it('handles north wraparound without reporting drift', () => {
    const { c, tick } = driftSetup();
    c.FplacesSlamHeading.getRawYawDegrees = () => 355;
    c.FplacesOrientationCompass.getRawCompassHeading = () => 5;
    for (let i = 0; i < 5; i++) { tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); }
    expect(c.FplacesSpatialAlignment.needsManual).toBe(false);
  });
  it('hides recovery during explicit loss and offers it after tracking returns', () => {
    const { c, tick, button } = driftSetup();
    c.FplacesSlamHeading.getRawYawDegrees = () => 0;
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); tick();
    c.FplacesSpatialAlignment.observe('LOST');
    expect(c.FplacesSpatialAlignment.needsManual).toBe(true); expect(button.hidden).toBe(true);
    tick(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); expect(button.hidden).toBe(false);
  });
});

describe('Finding your direction recovery button', () => {
  it('withholds alignment controls without qualified heading or tracking', () => {
    const { c, nav } = setup();
    const button = { hidden: true }; c.document = { getElementById: () => button };
    c.FplacesOrientationCompass.getRawCompassHeading = () => null;
    c.FplacesSpatialAlignment.setFindingDirection(true);
    expect(button.hidden).toBe(true);
    expect(c.FplacesSpatialAlignment.canCalibrate(true)).toBe(false);
    c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
    c.FplacesSpatialAlignment.setFindingDirection(false); expect(button.hidden).toBe(true);
    c.FplacesSpatialAlignment.setFindingDirection(true);
    nav.arrived = true; c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
    nav.arrived = false; c.__fplacesLiveViewParked = true;
    c.FplacesSpatialAlignment.syncButton(); expect(button.hidden).toBe(true);
  });
});

describe('configured camera-height floor placement', () => {
  it('keeps the floor fixed as the phone moves and ignores obsolete per-call adjustments', () => {
    const { c, camera, nav } = setup();
    c.FplacesAnchorEngine.reset(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true, phoneHeightM: 1.4 })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0);
    const progress = nav._authoritativeAlongPathM;
    camera.position.y = 2;
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0);
    expect(nav._authoritativeAlongPathM).toBe(progress);
    expect(c.executeDemoCalibrationFlow({ manual: true, phoneHeightM: 1.6 })).toBe(true);
    expect(c.FplacesAnchorEngine.instance.ground.y).toBeCloseTo(0);
  });
  it('rejects invalid internal height configuration on a new registration', () => {
    const { c } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    for (const height of [NaN, Infinity, 0, -1]) {
      c.FplacesAnchorEngine.reset();
      c.FPLACES_AR_CONFIG.estimatedCameraHeightM = height;
      expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
      expect(c.FplacesAnchorEngine.instance.ground).toBeNull();
    }
  });
});

describe('manual alignment feedback', () => {
  it('explains the unavailable compass instead of silently redrawing the prompt', () => {
    const { c } = setup(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    c.FplacesOrientationCompass.getRawCompassHeading = () => null;
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('absolute facing reference'), true);
  });
  it('distinguishes tracking failure from qualified absolute alignment', () => {
    const { c } = setup(); c.FplacesSpatialAlignment.observe('LIMITED');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('Camera tracking is not ready'), true);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    c.FplacesOrientationCompass.getRawCompassHeading = () => 180;
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    c.FplacesOrientationCompass.getRawCompassHeading = () => 0;
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('Alignment estimated'), false);
  });
});

describe('visual tracking settle period', () => {
  it('renders the first NORMAL frame immediately and settles again after an interruption', () => {
    const { c, tick } = setup(); const alignment = c.FplacesSpatialAlignment;
    expect(alignment.isVisualTrackingStable()).toBe(false);
    alignment.observe('NORMAL'); expect(alignment.isVisualTrackingStable()).toBe(true);
    tick(); tick(); alignment.observe('NORMAL'); expect(alignment.isVisualTrackingStable()).toBe(true);
    alignment.observe('LIMITED'); expect(alignment.isVisualTrackingStable()).toBe(false);
    alignment.observe('NORMAL'); expect(alignment.isVisualTrackingStable()).toBe(false);
    tick(); tick(); alignment.observe('NORMAL'); expect(alignment.isVisualTrackingStable()).toBe(true);
    for (let i = 0; i < 7; i++) tick();
    expect(alignment.isVisualTrackingStable()).toBe(false);
    alignment.observe('NORMAL'); expect(alignment.isVisualTrackingStable()).toBe(false);
  });
});

describe('metric scale alignment and pose discontinuities', () => {
  it('anchors the initial metric route on the first healthy frame and rejects initializing tracking', () => {
    const { c } = setup(); c.__fplacesXrScaleMode = 'absolute';
    c.FplacesSpatialAlignment.beginCameraSession();
    c.FplacesSpatialAlignment.observe('LIMITED');
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(false);
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    expect(c.executeDemoCalibrationFlow({ manual: true })).toBe(true);
  });
  it('clears the old alignment on a sudden pose jump without changing route progress', () => {
    const { c, camera, nav } = setup(); let now = 1000; c.performance.now = () => now;
    const alignment = c.FplacesSpatialAlignment; alignment.observe('NORMAL');
    alignment.observePose(camera); now += 16; camera.position.x += 2;
    alignment.observePose(camera);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
    expect(alignment.needsManual).toBe(true); expect(nav._authoritativeAlongPathM).toBe(0);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('changed suddenly'), true);
  });
  it('allows ordinary motion, long frame gaps and explicit recalibration', () => {
    const { c, camera, calibrate } = setup(); let now = 1000; c.performance.now = () => now;
    const alignment = c.FplacesSpatialAlignment; alignment.observe('NORMAL'); alignment.observePose(camera);
    now += 16; camera.position.x += .02; alignment.observePose(camera);
    now += 600; camera.position.x += 2; alignment.observePose(camera);
    calibrate(); now += 16; camera.position.x += 3; alignment.observePose(camera);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(true); expect(alignment.needsManual).toBe(false);
  });
});

describe('one-tap alignment request', () => {
  afterEach(() => vi.useRealTimers());
  function queued() {
    vi.useFakeTimers();
    const h = setup(), { c } = h;
    c.setTimeout = setTimeout; c.clearTimeout = clearTimeout;
    c.performance.now = () => Date.now();
    c.__fplacesXrScaleMode = 'absolute';
    const button = { hidden: true, disabled: false, textContent: '', attrs: new Map(),
      setAttribute(name: string, value: string) { this.attrs.set(name, value); } };
    c.document = { getElementById: () => button };
    const execute = vi.spyOn(c, 'executeDemoCalibrationFlow');
    return { ...h, button, execute };
  }
  it('shows a loader immediately, deduplicates taps, and completes when tracking settles', () => {
    const { c, button, execute, nav } = queued();
    c.FplacesSpatialAlignment.observe('LIMITED');
    c.FplacesAlignmentRequest.start(); c.FplacesAlignmentRequest.start(); c.FplacesAlignmentRequest.start();
    expect(button.hidden).toBe(false); expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Aligning route…'); expect(button.attrs.get('aria-busy')).toBe('true');
    expect(c.FplacesAlignmentRequest.message).toContain('Finding your surroundings');
    vi.advanceTimersByTime(450); expect(execute).not.toHaveBeenCalled();
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); vi.advanceTimersByTime(1200);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(button.disabled).toBe(false);
    expect(button.attrs.get('aria-busy')).toBe('false');
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith('Alignment estimated. Check the route against your surroundings.', false);
    expect(nav._authoritativeAlongPathM).toBe(0);
  });
  it('waits for verified heading then accepts independent facing', () => {
    const { c, execute } = queued();
    c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); vi.advanceTimersByTime(1000);
    c.FplacesOrientationCompass.getRawCompassHeading = () => null;
    c.FplacesAlignmentRequest.start(); vi.advanceTimersByTime(300);
    expect(c.FplacesAlignmentRequest.message).toContain('absolute facing reference'); expect(execute).not.toHaveBeenCalled();
    c.FplacesOrientationCompass.getRawCompassHeading = () => 180; vi.advanceTimersByTime(150);
    expect(c.FplacesAlignmentRequest.pending).toBe(false);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(execute).toHaveBeenCalledTimes(1);
  });
  it('times out and enables retry without extending the deadline on repeated taps', () => {
    const { c, button, execute } = queued(); c.FplacesSpatialAlignment.observe('LIMITED');
    c.FplacesAlignmentRequest.start(); vi.advanceTimersByTime(10000); c.FplacesAlignmentRequest.start();
    vi.advanceTimersByTime(10100);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(button.disabled).toBe(false);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('timed out'), true);
    expect(execute).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
    c.FplacesAlignmentRequest.start(); expect(c.FplacesAlignmentRequest.pending).toBe(true);
  });
  it.each(['park', 'arrival', 'route', 'floor', 'hidden', 'camera'])('cancels a stale request on %s', reason => {
    const { c, nav, execute, button } = queued(); c.FplacesSpatialAlignment.observe('LIMITED');
    c.FplacesAlignmentRequest.start();
    if (reason === 'park') c.__fplacesLiveViewParked = true;
    if (reason === 'arrival') nav.arrived = true;
    if (reason === 'route') nav.route = { ...nav.route };
    if (reason === 'floor') nav._trackedFloorId = 'B';
    if (reason === 'hidden') c.document.hidden = true;
    if (reason === 'camera') c.FplacesCameraStart.isStarted = () => false;
    vi.advanceTimersByTime(150);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(button.disabled).toBe(false);
    expect(execute).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it('does not let background auto-alignment race the pending request', () => {
    const { c } = queued(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking(); vi.advanceTimersByTime(1000);
    c.FplacesAlignmentRequest.start(); const revision = c.FplacesAnchorEngine.instance.revision;
    expect(c.executeDemoCalibrationFlow()).toBe(false); expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
    vi.advanceTimersByTime(150); expect(c.FplacesAlignmentRequest.pending).toBe(false);
    expect(c.FplacesAnchorEngine.instance.revision).toBeGreaterThan(revision);
  });
  it('clears the loader and permits retry if calibration throws', () => {
    const { c, execute, button } = queued(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    vi.advanceTimersByTime(1000); execute.mockImplementationOnce(() => { throw new Error('camera reset'); });
    c.FplacesAlignmentRequest.start(); vi.advanceTimersByTime(150);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(button.disabled).toBe(false);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('Could not align'), true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not revive a cancelled request when a motion permission result arrives late', async () => {
    const { c, button } = queued();
    c.FplacesOrientationCompass.getRawCompassHeading = () => null;
    let resolvePermission: (granted: boolean) => void = () => {};
    c.FplacesOrientationCompass.requestHeadingPermission = () => new Promise(resolve => { resolvePermission = resolve; });
    c.FplacesOrientationCompass.bindHeading = vi.fn();
    c.FplacesAlignmentRequest.start(); c.FplacesAlignmentRequest.cancel(); resolvePermission(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(button.disabled).toBe(false);
    expect(c.FplacesOrientationCompass.bindHeading).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it('requests motion access from the tap and clears the loader if permission is denied', async () => {
    const { c, button } = queued(); c.FplacesSpatialAlignment.observe('NORMAL'); c.__testSettleTracking();
    c.FplacesOrientationCompass.getRawCompassHeading = () => null;
    c.FplacesOrientationCompass.requestHeadingPermission = vi.fn(() => Promise.resolve(false));
    c.FplacesAlignmentRequest.start();
    expect(c.FplacesOrientationCompass.requestHeadingPermission).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.FplacesAlignmentRequest.pending).toBe(false); expect(button.disabled).toBe(false);
    expect(c.FplacesLiveViewHud.showAlignmentFeedback).toHaveBeenLastCalledWith(expect.stringContaining('Motion access is needed'), true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
