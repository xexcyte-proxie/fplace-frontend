import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { MapApp } from './map-app';
import { initialAppState } from '../types';
import { syncNavigationToAr } from './ar-service';
import { syncNavigationToAr as sendSnapshot } from '../position/bridge';
vi.mock('@mappedin/mappedin-js', () => ({}));
vi.mock('@mappedin/blue-dot', () => ({}));
vi.mock('./ar-service', () => ({ syncNavigationToAr: vi.fn(), isArFrameVisible: () => false }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
function harness() {
  const state = initialAppState();
  state.route = { routeId: 'live-route', routeVersion: 2, pathCoordinates: [
    { latitude: 6, longitude: 3, floorId: 'A' }, { latitude: 6.001, longitude: 3, floorId: 'A' },
  ], distanceMeters: 110 } as any;
  state.routeTraveledMeters = 25; state.routeRemainingMeters = 85;
  state.routeSimulating = true; state.blueDotStatus = 'active';
  const app = Object.create(MapApp.prototype) as any;
  Object.assign(app, {
    store: { get: () => state, patch: (patch: object) => Object.assign(state, patch) },
    positionProvider: { isRunning: true, start: vi.fn(), stop: vi.fn() },
    activePositionSource: 'gps', liveRouteTracking: true,
    lastProviderFix: { latitude: 6.0002, longitude: 3, timestamp: Date.now(), accuracy: 6 },
    navigationSyncSequence: 0,
    blueDotService: { getLastPosition: () => ({ coordinate: { latitude: 6.0002, longitude: 3 }, floorId: 'A', heading: 180 }),
      enableHeading: vi.fn().mockResolvedValue(undefined), startTracking: vi.fn(), stopTracking: vi.fn() },
    startRouteMovement: vi.fn(), syncRouteProgress: vi.fn(),
  });
  return { app, state };
}
describe('MVP real 2D navigation preservation', () => {
  it('keeps raw, projection, committed progress and display coordinates distinct', () => {
    const { app, state } = harness(); const before = structuredClone(state);
    app.lastSpatialRaw = { ...app.lastProviderFix, source: 'gps', longitude: 3.0001 };
    app.lastSpatialProjected = { ...app.lastSpatialRaw, longitude: 3, alongPathMeters: 28, offRouteMeters: 11, segmentIndex: 0 };
    app.lastSpatialAccepted = true; app.lastSpatialDeltaMeters = 2.4;
    app.previousSpatialRaw = { ...app.lastSpatialRaw, timestamp: app.lastSpatialRaw.timestamp - 1000 };
    const snapshot = app.getNavigationProgressSnapshot();
    expect(snapshot.spatial).toMatchObject({ raw: app.lastSpatialRaw,
      projected: { alongPathMeters: 28, offRouteMeters: 11, segmentIndex: 0 },
      committed: { alongPathMeters: 25, longitude: 3 },
      display: { latitude: 6.0002, longitude: 3 }, qualification: null,
      decision: { kind: 'position-correction', physicalMovementVerified: false } });
    expect(snapshot.spatial.committed.latitude).not.toBe(snapshot.spatial.display.latitude);
    expect(state).toEqual(before);
  });
  it('publishes the existing map progress and independent heading without mutating state', () => {
    const { app, state } = harness(); const before = structuredClone(state);
    const first = app.getNavigationProgressSnapshot(); const second = app.getNavigationProgressSnapshot();
    expect(first).toMatchObject({ navigationAuthority: 'parent-live', source: 'pwa', routeId: 'live-route', routeVersion: 2,
      alongPathMeters: 25, routeTraveledMeters: 25, routeRemainingMeters: 85, heading: 180, positionReliable: true });
    expect(second.navigationSequence).toBe(first.navigationSequence + 1);
    expect(state).toEqual(before);
    expect(app.positionProvider.stop).not.toHaveBeenCalled();
  });
  it('warms only heading while the original provider continues to own map positions', async () => {
    const { app, state } = harness(); const before = structuredClone(state);
    await app.warmArSensors();
    expect(app.blueDotService.enableHeading).toHaveBeenCalledWith({ forceDuringSimulator: true });
    expect(app.blueDotService.startTracking).not.toHaveBeenCalled();
    expect(app.positionProvider.stop).not.toHaveBeenCalled(); expect(state).toEqual(before);
  });
  it.each([false, true])('opening AR preserves progress and completed=%s without restarting tracking', async complete => {
    const { app, state } = harness();
    state.routeSimulationComplete = complete;
    if (complete) { app.liveRouteTracking = false; state.routeSimulating = false; state.routeRemainingMeters = 0; }
    const before = structuredClone(state);
    await app.resumeRouteNavigation(app.getNavigationProgressSnapshot());
    expect(app.startRouteMovement).not.toHaveBeenCalled();
    expect(syncNavigationToAr).toHaveBeenCalledWith(expect.objectContaining({ alongPathMeters: 25, routeSimulationComplete: complete }));
    expect(state).toEqual(before);
  });
  it('cannot let the AR child confirm an early arrival in 2D', () => {
    const { app, state } = harness(); const before = structuredClone(state);
    app.lockNavigationArrival(); expect(state).toEqual(before); expect(app.liveRouteTracking).toBe(true);
  });
  it('marks stale or degraded positioning unreliable while retaining committed map progress', () => {
    const { app, state } = harness();
    app.lastProviderFix.timestamp = Date.now() - 15_000;
    expect(app.getNavigationProgressSnapshot()).toMatchObject({ alongPathMeters: 25, positionReliable: false });
    app.lastProviderFix.timestamp = Date.now(); state.blueDotStatus = 'inactive';
    expect(app.getNavigationProgressSnapshot().positionReliable).toBe(false);
  });
  it('distinguishes first acquisition from signal loss and preserves observation age', () => {
    const { app, state } = harness();
    app.lastProviderFix = null; state.blueDotStatus = 'starting';
    expect(app.getNavigationProgressSnapshot()).toMatchObject({ positionStatus: 'acquiring', positionReliable: false });
    app.lastProviderFix = { timestamp: Date.now() - 12_000, accuracy: 6 }; state.blueDotStatus = 'active';
    const current = app.getNavigationProgressSnapshot();
    expect(current).toMatchObject({ positionStatus: 'ready', positionReliable: true,
      positionTimestamp: app.lastProviderFix.timestamp, positionAccuracy: 6 });
    app.lastProviderFix.timestamp = Date.now() - 20_000;
    expect(app.getNavigationProgressSnapshot()).toMatchObject({ positionStatus: 'unavailable', positionReliable: false });
  });
  it('resends current evidence after camera startup without restarting providers or navigation', () => {
    const { app, state } = harness(); state.arPresentation = 'fullscreen';
    const before = structuredClone(state);
    app.syncArNavigation('live-route', 2);
    expect(syncNavigationToAr).toHaveBeenCalledWith(expect.objectContaining({ positionStatus: 'ready', alongPathMeters: 25 }));
    expect(app.positionProvider.start).not.toHaveBeenCalled(); expect(app.positionProvider.stop).not.toHaveBeenCalled();
    expect(app.startRouteMovement).not.toHaveBeenCalled(); expect(state).toEqual(before);
    vi.mocked(syncNavigationToAr).mockClear();
    app.syncArNavigation('retired-route', 2); app.syncArNavigation('live-route', 1);
    state.arPresentation = 'closed'; app.syncArNavigation('live-route', 2);
    expect(syncNavigationToAr).not.toHaveBeenCalled();
  });
  it('delivers one atomic live snapshot, without a competing raw GPS position packet', () => {
    const { app } = harness(); const progress = app.getNavigationProgressSnapshot();
    const frame = { src: 'https://fplaces.test/ar/', contentWindow: { postMessage: vi.fn() } };
    vi.stubGlobal('window', { location: { origin: 'https://fplaces.test', href: 'https://fplaces.test/' } });
    vi.stubGlobal('document', { querySelector: (selector: string) => selector === '#ar-pip-shell' ? { hidden: false } : selector === '#ar-frame' ? frame : null });
    sendSnapshot(progress);
    expect(frame.contentWindow.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'fplaces_navigation_sync', progress }, 'https://fplaces.test');
  });
  it('retains the MVP map and real services without a walking demo or sample forum repository', () => {
    const env = readFileSync(new URL('../../.env.production', import.meta.url), 'utf8');
    expect(env).toContain('VITE_MAPPEDIN_MAP_ID=65c0ff7430b94e3fabd5bb8c');
    expect(env).toContain('VITE_ALLOW_REMOTE_AR=0'); expect(env).toContain('VITE_ALLOW_REMOTE_POSTING=0');
    const source = readFileSync(new URL('./map-app.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/physical-walk\/|PhysicalWalkNavigation|startPhysicalWalkDemo/);
    const forum = readFileSync(new URL('../forum/data/forum-repository-impl.ts', import.meta.url), 'utf8');
    expect(forum).not.toMatch(/demo-forum|demo-mode/);
  });
});
