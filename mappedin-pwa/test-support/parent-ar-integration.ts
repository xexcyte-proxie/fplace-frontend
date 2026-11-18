import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { vi } from 'vitest';
import { MapApp } from '../src/services/map-app';
import { initialAppState, type RoutePayload, type RouteCoordinate } from '../src/types';
import { coordinateTransformationService as coordinates } from '../src/routing/coordinate-transformation-service';
import { buildProductionRoutePayload } from '../src/routing/build-route-payload';
import { navigationStateSynchronizer } from '../src/routing/navigation-state-synchronizer';
import { buildArRoutePayload, legInstructions } from '../src/utils/route-helpers';
import { beginArSession, deliverRouteWithRetry, installArMessageBridge, syncNavigationToAr } from '../src/position/bridge';
import { runtime, THREE } from './ar-runtime';
import { qualifiedSpatialFixture } from './qualified-spatial-fixture';
import { offset } from './committed-route-fixture';

export function authorityRoute(points: number[][] = [[0, 0], [0, 10], [40, 10]], instructions?: any[]): RoutePayload {
  const origin = { latitude: 0, longitude: 0, floorId: 'A' };
  const path = points.map(([east, north, floor]) => ({ ...offset(origin, { east, north }), floorId: floor ? String(floor) : 'A' }));
  return buildProductionRoutePayload({ coordinates: path, instructions: instructions ?? [
    { action: { type: 'Continue', bearing: 'Straight' }, distance: 10 },
    { action: { type: 'Turn', bearing: 'Right' }, distance: 40 },
  ], distance: 50 } as any, { destinationName: 'Gate A', mapId: 'authority-test-map', origin: path[0], destination: path.at(-1) });
}

/** Real parent snapshots, payload builder, bridge, navigator and visual modules.
 * SDK/network/DOM/Three constructors and sensor qualification are synthetic.
 * postMessage is queued and structured-cloned; direct calls retain their real semantics.
 */
export async function parentArHarness(options: { route?: RoutePayload; crossOrigin?: boolean } = {}) {
  const { c, tick } = runtime();
  const epoch = Date.now(), initialTick = c.performance.now();
  const now = () => epoch + c.performance.now() - initialTick;
  c.Date = class extends Date { static now() { return now(); } };
  c.FPLACES_AR_CONFIG.useGpsProgress = false;
  c.FPLACES_AR_CONFIG.pwaOrigin = 'https://pwa.fplaces.test';
  c.FplacesArDebug = new Proxy({}, { get: () => () => {} });
  c.location = { origin: options.crossOrigin ? 'https://ar.fplaces.test' : 'https://pwa.fplaces.test', search: '', hash: '' };
  c.document = { hidden: false, getElementById: () => null };
  c.sessionStorage = { getItem: () => null };
  c.navigator = { geolocation: { watchPosition: vi.fn(), clearWatch: vi.fn() } };
  const parentListeners: Function[] = [], childListeners: Function[] = [];
  const queue: Array<() => void> = [];
  const traffic: Array<{ direction: 'parent-child' | 'child-parent'; data: any }> = [];
  const parent: any = {
    location: { origin: 'https://pwa.fplaces.test', href: 'https://pwa.fplaces.test/' },
    setTimeout, clearTimeout,
    addEventListener: (type: string, fn: Function) => { if (type === 'message') parentListeners.push(fn); },
    postMessage: (data: any) => {
      traffic.push({ direction: 'child-parent', data: structuredClone(data) });
      queue.push(() => parentListeners.forEach(fn => fn({ source: c, origin: c.location.origin, data: structuredClone(data) })));
    },
  };
  c.parent = parent;
  c.addEventListener = (type: string, fn: Function) => { if (type === 'message') childListeners.push(fn); };
  c.postMessage = (data: any) => {
    const copy = structuredClone(data);
    traffic.push({ direction: 'parent-child', data: copy });
    queue.push(() => childListeners.forEach(fn => fn({ source: parent, origin: parent.location.origin, data: copy })));
  };
  const frame = { hidden: false, src: `${c.location.origin}/ar/`, contentWindow: c };
  vi.stubGlobal('window', parent);
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === '#ar-frame' ? frame : selector === '#ar-pip-shell' ? { hidden: false } : null });
  vi.stubGlobal('sessionStorage', { setItem: vi.fn(), removeItem: vi.fn() });
  const load = (file: string) => vm.runInContext(readFileSync(new URL(`../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  for (const file of ['geo-math', 'spatial-contract', 'session-lifecycle', 'route-geometry', 'route-services', 'anchorEngine',
    'visual-route-state', 'floor-transitions', 'spatial-alignment', 'ar-readiness', 'live-guidance', 'indoor-position',
    'slam-pose-bridge', 'route-navigator', 'route-bridge', 'pathGeometry', 'world-route-scene', 'trail-stability']) load(file);
  const nav = new c.FplacesRouteNavigator(); c.__fplacesNavigator = nav;
  const scene = new THREE.Group(), camera = new THREE.Group();
  camera.position.set(0, 1.5, 0); camera.worldToLocal = (point: any) => point;
  c.__fplacesXrScene = scene; c.__fplacesXrCamera = camera;
  c.FplacesCameraStart = { isStarted: () => true };
  c.FplacesSpatialAlignment.isVisualTrackingStable = () => true;
  c.FplacesOrientationCompass = { getHeadingObservation: () => qualifiedSpatialFixture(now()).heading };
  const state = initialAppState();
  state.route = options.route ?? authorityRoute();
  state.routeInstructions = legInstructions(state.route.legs[0]);
  state.routeSimulating = true; state.blueDotStatus = 'active'; state.arPresentation = 'fullscreen';
  let display: RouteCoordinate = state.route.pathCoordinates[0];
  const app = Object.create(MapApp.prototype) as any;
  Object.assign(app, {
    store: { get: () => state, patch: (patch: object) => Object.assign(state, patch) },
    routePlanner: { selectLeg: vi.fn(), updateDestinationProximity: vi.fn() },
    positionProvider: { isRunning: true, start: vi.fn(), stop: vi.fn() },
    activePositionSource: 'indoor_atlas', liveRouteTracking: true, navigationSyncSequence: 0,
    blueDotService: { getLastPosition: () => ({ coordinate: display, floorId: display.floorId, heading: 0 }) },
  });
  navigationStateSynchronizer.reset();
  installArMessageBridge(app);
  let identity = beginArSession({ routeId: state.route.routeId, routeVersion: state.route.routeVersion });
  function flush() { while (queue.length) queue.shift()!(); }
  function position(meters: number, options: { floorId?: string; offRoute?: number; display?: RouteCoordinate; correction?: number; projectedSegment?: number } = {}) {
    const route = state.route!;
    const point = coordinates.snapAtDistanceAlongPath(route.pathCoordinates, meters)!;
    const floorId = options.floorId ?? point.floorId;
    const { spatial } = qualifiedSpatialFixture(now());
    const qualification = { ...spatial.qualification!, mapId: route.mapId!, floor: { ...spatial.floor, floorId } };
    const raw = { latitude: point.latitude, longitude: point.longitude, floorId, accuracy: 2, timestamp: now(),
      source: 'indoor_atlas', floorEvidence: { ...spatial.floor, floorId }, localizationQualification: qualification };
    app.previousSpatialRaw = options.correction ? { ...raw, timestamp: raw.timestamp - 1000 } : app.lastSpatialRaw;
    app.lastSpatialRaw = raw; app.lastProviderFix = raw; app.lastSpatialAccepted = true;
    app.lastSpatialProjected = { ...raw, alongPathMeters: meters, segmentIndex: options.projectedSegment ?? point.segmentIndex, offRouteMeters: options.offRoute ?? 0 };
    app.lastSpatialDeltaMeters = options.correction ?? 0;
    state.routeTraveledMeters = meters; state.routeRemainingMeters = Math.max(0, route.distanceMeters! - meters) + (options.offRoute ?? 0);
    state.currentFloorId = floorId; display = options.display ?? { ...point, floorId };
  }
  const snapshot = () => app.getNavigationProgressSnapshot();
  const send = (packet = snapshot()) => { syncNavigationToAr(packet); flush(); return packet; };
  const payload = () => buildArRoutePayload(state.route!, state.currentLegIndex, state.routeInstructions, null, state.floors, snapshot());
  async function handoff() { const promise = deliverRouteWithRetry(payload()); flush(); const result = await promise; flush(); return result; }
  function qualify() {
    const floorId = state.currentFloorId;
    c.FplacesAnchorEngine.calibrate(state.route!.origin, { groundY: 0, yawOffsetDeg: 35, slamX: 3, slamZ: -2, floorId,
      registration: { mode: 'absolute-heading', worldSessionId: c.FplacesArReadiness.worldSessionId,
        mapId: state.route!.mapId, evidenceId: 'synthetic-survey', floorId, headingReference: 'true' } });
  }
  function render() {
    c.FplacesWorldRoute.update({ navigator: nav }); c.FplacesTrailStability.update(scene);
    return scene.getObjectByName(c.FplacesIncrementalPath.TRAIL_GROUP_NAME);
  }
  async function replace(route: RoutePayload) {
    state.route = route; state.currentLegIndex = 0; state.routeInstructions = legInstructions(route.legs[0]);
    state.routeSimulationComplete = false; identity = beginArSession({ routeId: route.routeId, routeVersion: route.routeVersion }); position(0);
    return handoff();
  }
  position(0); await handoff(); qualify();
  c.FplacesWorldRoute.attach({ THREE, scene, camera }); c.FplacesWorldRoute.setRoute(nav);
  return { c, app, state, nav, scene, camera, tick, traffic, frame, parent, now, flush, position, snapshot, send,
    payload, handoff, qualify, render, replace, identity: () => identity, coordinates };
}
