import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteGuidedWalk } from './route-guided';
import { PhysicalWalkNavigation } from './navigation';
import { PositionInterpolation } from './render-interpolation';
import { offset } from './transform';
import { coordinateTransformationService as geometry } from '../../routing/coordinate-transformation-service';
import type { RoutePayload } from '../../types';
import type { MotionStatus } from './step-detector';
import { PHYSICAL_WALK_TUNING } from './tuning';
const STRIDE = PHYSICAL_WALK_TUNING.stride.defaultMeters;
const anchor = { latitude: 0, longitude: 0, floorId: 'g' };
const point = (east: number, north: number) => ({ ...offset(anchor, { east, north }), floorId: 'g' });
const path = [anchor, point(10, 0), point(10, 15)];
const physical = { latitude: 6.5, longitude: 3.4 };
const sessions: PhysicalWalkNavigation[] = [];
afterEach(() => { sessions.forEach(s => s.end()); sessions.length = 0; vi.unstubAllGlobals(); });
/** A demo walk driven by a fake step gate; GPS fixes can be fed but the walk ignores them. */
function harness() {
  let now = 1000;
  const host = { acquire: vi.fn(), release: vi.fn(), render: vi.fn(), progress: vi.fn() };
  const geo = { watchPosition: vi.fn(() => 1), clearWatch: vi.fn() } as unknown as Geolocation;
  const gate = { motion: 'still' as MotionStatus, walkedSteps: 0, onStep: null as (() => void) | null, status() { return this.motion; } };
  const nav = new PhysicalWalkNavigation(host, () => now, gate); sessions.push(nav);
  let selected = { pathCoordinates: path.map(p => ({ ...p })), durationSeconds: 1 } as RoutePayload;
  const start = () => nav.start({ sessionId: String(now), mapId: 'remote', floorId: 'g', anchor }, selected, geo, 'route-guided');
  const send = (east: number, north: number, t: number, timestamp = t, accuracy = 4) => {
    now = t; nav.ingest({ ...offset(physical, { east, north }), timestamp, accuracy, source: 'gps' });
  };
  const walk = (steps: number, t: number) => { for (let i = 0; i < steps; i++) { now = t + i * 500; gate.motion = 'stepping'; gate.walkedSteps++; gate.onStep?.(); } };
  start();
  return { nav, host, geo, gate, send, walk, start, selected, replace: () => { selected = { ...selected, pathCoordinates: [...selected.pathCoordinates] }; }, time: (t: number) => { now = t; } };
}
describe('route-guided engine', () => {
  it('a step that leaves 1 m or less arrives and moves to the end of the route', () => {
    const e = new RouteGuidedWalk([anchor, point(25, 0)]);
    e.commit({ sequence: 1, meters: e.length - 1.2, timestamp: 1 }); expect(e.arrived).toBe(false);
    expect(e.remaining).toBeCloseTo(1.2, 6);
    expect(e.commit({ sequence: 2, meters: 0.6, timestamp: 2 })).toBeCloseTo(1.2, 6); // 0.6 m left -> arrived
    expect(e.arrived).toBe(true); expect(e.remaining).toBe(0); expect(e.progress).toBe(e.length);
  });

  it('commits 5m as 5m once and follows the L turn at 12m', () => {
    const e = new RouteGuidedWalk(path); const event = { sequence: 1, meters: 5, timestamp: 1 };
    expect(e.commit(event)).toBe(5); expect(e.progress).toBe(5); expect(e.commit(event)).toBe(0);
    e.commit({ sequence: 2, meters: 7, timestamp: 2 }); expect(e.at().segmentIndex).toBe(1);
    expect(e.at().latitude).toBeCloseTo(point(10, 2).latitude, 9); expect(e.at().longitude).toBeCloseTo(point(10, 2).longitude, 9);
  });
  it('keeps animated points on the polyline and retargets from the last drawn position', () => {
    const animation = new PositionInterpolation(); animation.setRoute(path);
    animation.setTarget({ ...path[2], distanceAlongRoute: 20 }, 1000);
    for (let t = 1000; t < 1400; t++) {
      const p = animation.sample(t)!; animation.markRendered(p);
      expect(geometry.snapToRoute(path, p.latitude, p.longitude)!.offRouteMeters).toBeLessThan(0.00001);
    }
    const drawn = animation.sample(1400)!; animation.markRendered(drawn);
    animation.setTarget({ ...path[2], distanceAlongRoute: 25 }, 1500);
    expect(animation.sample(1500)).toEqual(drawn);
    for (let t = 1500; t <= 2100; t++) expect(geometry.snapToRoute(path, animation.sample(t)!.latitude, animation.sample(t)!.longitude)!.offRouteMeters).toBeLessThan(0.00001);
  });
  it('arrives only by committed distance despite endpoint proximity and clamps overshoot', () => {
    const e = new RouteGuidedWalk([anchor, point(10, 0), anchor]); expect(e.arrived).toBe(false);
    e.commit({ sequence: 1, meters: 18.5, timestamp: 1 }); expect(e.arrived).toBe(false); // 1.5 m left
    e.commit({ sequence: 2, meters: 4, timestamp: 2 }); expect(e.arrived).toBe(true); expect(e.progress).toBe(e.length); expect(e.remaining).toBe(0);
  });
  it('validates geometry and preserves the original route', () => {
    expect(() => new RouteGuidedWalk([])).toThrow(); expect(() => new RouteGuidedWalk([anchor, anchor])).toThrow();
    expect(() => new RouteGuidedWalk([anchor, { ...path[1], floorId: 'other' }])).toThrow();
    const original = JSON.stringify(path); const e = new RouteGuidedWalk(path); e.commit({ sequence: 1, meters: 12, timestamp: 1 }); expect(JSON.stringify(path)).toBe(original);
  });
});
describe('route-guided physical integration', () => {
  it('never moves on GPS: jitter, walking-speed fixes, jumps and stale fixes are all ignored', () => {
    const h = harness();
    expect(h.geo.watchPosition).not.toHaveBeenCalled();
    for (let t = 2000; t < 13000; t += 1000) h.send(t % 2000 ? 0.1 : -0.1, 0, t);
    for (let n = 1; n <= 10; n++) h.send(0, n * 1.2, 13000 + n * 1000);
    h.send(100, 0, 30000, 12000);
    for (let i = 0; i < 10; i++) h.nav.update();
    expect(h.nav.metrics).toMatchObject({ physicalMeters: 0, alongMeters: 0, arrived: false });
  });
  it('follows a virtual turn on steps and holds arrival', () => {
    const h = harness(); h.walk(Math.ceil(25 / STRIDE), 2000);
    expect(h.nav.metrics!.arrived).toBe(true); expect(h.nav.metrics!.remainingMeters).toBe(0);
    const last = h.host.render.mock.calls.at(-1)![0]; expect(last.latitude).toBeCloseTo(path[2].latitude, 9); expect(last.longitude).toBeCloseTo(path[2].longitude, 9);
    const count = h.host.render.mock.calls.length; h.walk(5, 60000); expect(h.host.render).toHaveBeenCalledTimes(count);
  });
  it('commits each step once and derives ETA with explicit 1.2m/s policy', () => {
    const h = harness(); h.walk(8, 2000);
    const meters = h.nav.metrics!.alongMeters; expect(meters).toBeCloseTo(8 * STRIDE, 8); expect(h.nav.metrics!.physicalMeters).toBeCloseTo(meters, 8);
    h.nav.update(); h.nav.update(); expect(h.nav.metrics!.alongMeters).toBe(meters);
    expect(h.nav.metrics!.remainingSeconds).toBeCloseTo(h.nav.metrics!.remainingMeters / 1.2, 8);
  });
  it('resets route progress on restart; steps from the old walk do not carry over', () => {
    const h = harness(); h.walk(6, 2000); expect(h.nav.metrics!.alongMeters).toBeGreaterThan(0);
    h.replace(); h.time(12000); h.start(); expect(h.nav.metrics!.alongMeters).toBe(0);
    h.walk(1, 13000); expect(h.nav.metrics!.alongMeters).toBeCloseTo(STRIDE, 8);
  });
  it('stops when active route geometry changes', () => {
    const h = harness(); h.selected.pathCoordinates[1].latitude += 0.0001; h.nav.update(); expect(h.nav.running).toBe(false);
  });
  it('pauses on background instead of ending', () => {
    const listeners = new Map<string, () => void>();
    const doc = { visibilityState: 'visible', addEventListener: vi.fn((name, cb) => listeners.set(name, cb)), removeEventListener: vi.fn() };
    vi.stubGlobal('document', doc); const h = harness(); doc.visibilityState = 'hidden'; listeners.get('visibilitychange')!();
    expect(h.nav.running).toBe(true);
    expect(h.nav.status).toContain('Paused');
  });
});

it('exports mode, build, commit, segment and arrival diagnostics without physical coordinates', () => {
  const h = harness(); for (let n = 1; n <= 5; n++) h.send(0, n, 2000 + n * 1000);
  h.walk(Math.ceil(25 / STRIDE), 10000);
  const report = h.nav.recorder.report(); const events = JSON.parse(report).events;
  expect(events.find((e: any) => e.type === 'demo.mode').data).toMatchObject({ mode: 'route-guided', buildFingerprint: expect.any(String) });
  const arrival = events.find((e: any) => e.type === 'route-guided.commit' && e.data.arrived);
  expect(arrival.data).toMatchObject({ reason: 'steps-reached-route-end', segmentIndex: 1, remainingMeters: 0 });
  for (const event of events) {
    expect(event.data).not.toHaveProperty('latitude'); expect(event.data).not.toHaveProperty('longitude');
    expect(Object.values(event.data)).not.toContain(physical.latitude); expect(Object.values(event.data)).not.toContain(physical.longitude);
  }
});
