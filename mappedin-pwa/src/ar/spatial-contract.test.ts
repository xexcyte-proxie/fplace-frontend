import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import '../../../ar-nav/js/spatial-contract.js';
import { qualifiedSpatialFixture } from '../../test-support/qualified-spatial-fixture';
import { runtime, THREE } from '../../test-support/ar-runtime';

const policy = () => globalThis.FplacesSpatialContract;
function input() { return { ...qualifiedSpatialFixture(10000), now: 10000,
  cameraReady: true, trackingReady: true, worldSessionId: 1, arrived: false }; }

describe('one spatial readiness policy', () => {
  it('separates qualified calibration from qualified rendered guidance', () => {
    const state = input();
    expect(policy().evaluate(state)).toMatchObject({ canCalibrate: true, canShowWorldGuidance: true });
    expect(policy().evaluate({ ...state, registration: null })).toMatchObject({
      canCalibrate: true, canShowWorldGuidance: false, reason: 'registration-required' });
  });
  it('requires reopening after an unrecoverable session error', () => {
    expect(policy().evaluate({ ...input(), sessionError: true })).toMatchObject({
      reason: 'session-error', canCalibrate: false, canShowWorldGuidance: false });
  });
  it.each(['gps', 'ble_beacon', 'indoor_atlas'] as const)('does not qualify %s from its name or numerical accuracy', source => {
    const state = input(); state.spatial.raw!.source = source; state.spatial.raw!.accuracy = .1;
    state.spatial.qualification = null;
    expect(policy().evaluate(state)).toMatchObject({ canCalibrate: false, canShowWorldGuidance: false, reason: 'localization-unqualified' });
  });
  it.each([
    ['stale measurement', (s: ReturnType<typeof input>) => { s.spatial.raw!.timestamp = -6000; }],
    ['unknown floor', (s: ReturnType<typeof input>) => { s.spatial.floor.provenance = 'display-selected'; s.spatial.qualification!.floor.provenance = 'display-selected'; }],
    ['wrong floor', (s: ReturnType<typeof input>) => { s.spatial.committed!.floorId = 'B'; }],
    ['off route', (s: ReturnType<typeof input>) => { s.spatial.projected!.offRouteMeters = 5; }],
    ['rejected fix', (s: ReturnType<typeof input>) => { s.spatial.accepted = false; }],
    ['stale route', (s: ReturnType<typeof input>) => { s.spatial.routeVersion = 0; }],
    ['expired evidence', (s: ReturnType<typeof input>) => { s.spatial.qualification!.validUntil = 9999; }],
    ['unmeasured confidence', (s: ReturnType<typeof input>) => { s.spatial.qualification!.floor.confidence = null; }],
    ['position too inaccurate', (s: ReturnType<typeof input>) => { s.spatial.raw!.accuracy = 10; }],
  ])('suppresses calibration, arrows and instructions on %s', (_name, mutate) => {
    const state = input(); mutate(state);
    expect(policy().evaluate(state)).toMatchObject({ canCalibrate: false, canShowWorldGuidance: false, canGiveNavigationInstruction: false });
  });
  it('preserves registration while temporarily unavailable, then recovers without a new anchor', () => {
    const state = input(), registration = state.registration;
    state.spatial.accepted = false;
    expect(policy().evaluate(state).canShowWorldGuidance).toBe(false);
    state.spatial.accepted = true;
    expect(policy().evaluate(state).canShowWorldGuidance).toBe(true);
    expect(state.registration).toBe(registration);
  });
  it('requires the current world session and keeps map completion distinct from verified arrival', () => {
    const state = input(); state.worldSessionId = 2;
    expect(policy().evaluate(state).canShowWorldGuidance).toBe(false);
    state.arrived = true; state.spatial.qualification = null;
    expect(policy().evaluate(state).arrivalPresentation).toBe('route-complete');
  });
  it('does not present physical arrival on an unverified destination floor', () => {
    const state = input(); state.arrived = true;
    state.route.pathCoordinates.at(-1)!.floorId = 'B';
    expect(policy().evaluate(state).arrivalPresentation).toBe('route-complete');
    state.route.pathCoordinates.at(-1)!.floorId = 'A';
    expect(policy().evaluate(state).arrivalPresentation).toBe('arrived');
  });
});

describe('heading reference preservation', () => {
  it('records relative alpha without exposing it as geographic north', () => {
    const relative = policy().headingFromEvent({ alpha: 270, absolute: false }, 10000, 0)!;
    expect(relative).toMatchObject({ degrees: 90, reference: 'relative-device', source: 'relative-orientation', observedAt: 10000 });
    expect(policy().trueHeading(relative)).toBeNull();
    expect(policy().headingStatus(relative, 10000, 10)).toBe('heading-reference');
  });
  it('does not silently treat magnetic or unknown Earth references as true north', () => {
    const heading = policy().headingFromEvent({ webkitCompassHeading: 90, webkitCompassAccuracy: 3 }, 10000)!;
    expect(heading.northReference).toBe('magnetic');
    expect(policy().headingStatus(heading, 10000, 10)).toBe('heading-north-reference');
    heading.trueNorthCorrectionDegrees = 5;
    expect(policy().headingStatus(heading, 10000, 10)).toBe('heading-axis');
    heading.referenceAxis = 'camera-forward';
    expect(policy().headingStatus(heading, 10000, 10)).toBeNull();
    expect(policy().trueHeading(heading)).toBe(95);
    const unknown = policy().headingFromEvent({ alpha: 270, absolute: true }, 10000)!;
    expect(unknown).toMatchObject({ reference: 'earth', northReference: 'unknown', confidence: 'unknown' });
  });
  it('rejects stale, course and unmeasured heading for new calibration without invalidating a registered world', () => {
    const state = input(); state.heading.observedAt = 0;
    expect(policy().evaluate(state)).toMatchObject({ canCalibrate: false, canShowWorldGuidance: true });
    state.registration = null as any;
    expect(policy().evaluate(state).canShowWorldGuidance).toBe(false);
  });
});

function child() {
  const { c } = runtime(); let now = 10000;
  c.Date = { now: () => now }; c.performance.now = () => now;
  const load = (file: string) => vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  for (const file of ['spatial-contract', 'geo-math', 'anchorEngine', 'spatial-alignment', 'ar-readiness', 'trail-stability', 'xr-nav-scene']) load(file);
  const evidence = qualifiedSpatialFixture(now);
  const nav = { ...evidence, getTargetBearingDegrees: () => 0,
    getDisplaySnap: () => ({ ...evidence.spatial.committed, distanceAlongPathMeters: 0 }) };
  c.__fplacesNavigator = nav;
  c.__fplacesXrScene = new THREE.Group(); c.__fplacesXrCamera = { position: new THREE.Vector3(0, 1.5, 0) };
  c.FplacesCameraStart = { isStarted: () => true };
  c.FplacesSlamHeading = { getRawYawDegrees: () => 0, calibrate() {} };
  c.FplacesOrientationCompass = { getHeadingObservation: () => evidence.heading, getCompassAccuracy: () => 3 };
  c.FplacesArReadiness.beginWorldSession(); c.FplacesSpatialAlignment.observe('NORMAL');
  return { c, nav, evidence, advance: (ms: number) => { now += ms; } };
}

describe('actual calibration and material integration', () => {
  it('blocks both manual and automatic route-facing assumptions for missing location or heading', () => {
    const { c, nav, evidence } = child();
    nav.spatial.qualification = null;
    for (const manual of [false, true]) expect(c.executeDemoCalibrationFlow({ manual })).toBe(false);
    nav.spatial.qualification = qualifiedSpatialFixture(10000).spatial.qualification;
    evidence.heading.reference = 'relative-device';
    for (const manual of [false, true]) expect(c.executeDemoCalibrationFlow({ manual })).toBe(false);
    expect(c.FplacesAnchorEngine.isCalibrated).toBe(false);
  });
  it('calibrates identical qualified inputs in either mode, with explicit evidence provenance', () => {
    const { c } = child();
    for (const manual of [false, true]) {
      expect(c.executeDemoCalibrationFlow({ manual })).toBe(true);
      expect(c.FplacesAnchorEngine.instance.registration).toMatchObject({ mode: 'absolute-heading', evidenceId: 'synthetic-survey', headingReference: 'true' });
    }
  });
  it('hides real materials on degraded localization without resetting the valid transform or map progress', () => {
    const { c, nav } = child(); c.executeDemoCalibrationFlow({ manual: true });
    const scene = c.__fplacesXrScene;
    const group = new THREE.Group(); group.name = 'ar_navigation_incremental_path';
    const material = new THREE.MeshBasicMaterial({ visible: true }); group.add(new THREE.Mesh(new THREE.CylinderGeometry(), material)); scene.add(group);
    const revision = c.FplacesAnchorEngine.instance.revision;
    c.FplacesTrailStability.update(scene); expect(material.visible).toBe(true);
    nav.spatial.accepted = false;
    c.FplacesTrailStability.update(scene); expect(material.visible).toBe(false);
    expect(c.FplacesAnchorEngine.instance.revision).toBe(revision);
    expect(nav.spatial.committed!.alongPathMeters).toBe(0);
    nav.spatial.accepted = true; c.FplacesTrailStability.update(scene); expect(material.visible).toBe(true);
  });
});
