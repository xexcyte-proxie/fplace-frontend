import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhysicalWalkNavigation } from './navigation';
import { StepDetector, type MotionStatus } from './step-detector';
import { offset } from './transform';
import { PhysicalWalkRecorder } from './recorder';
import { PHYSICAL_WALK_TUNING } from './tuning';
import type { RoutePayload } from '../../types';

const anchor = { latitude: 0, longitude: 0, floorId: 'g' };
const pt = (east: number, north: number) => ({ ...offset(anchor, { east, north }), floorId: 'g' });
const physical = { latitude: 6.5, longitude: 3.4 };
const sessions: PhysicalWalkNavigation[] = [];
afterEach(() => { sessions.forEach(s => s.end()); sessions.length = 0; vi.unstubAllGlobals(); });
/** The demo's fixed stride: each counted step moves the walk this far. */
const STRIDE = PHYSICAL_WALK_TUNING.stride.defaultMeters;

type Gate = { motion: MotionStatus; walkedSteps?: number; onStep?: (() => void) | null; status(): MotionStatus };
const gateOf = (motion: MotionStatus = 'still'): Gate => ({ motion, walkedSteps: 0, onStep: null, status() { return this.motion; } });
/** A route-guided demo walk on a 60 m route; GPS fixes can be fed but must be ignored. */
function guided(gate: Gate | null) {
  let now = 1000;
  const host = { acquire: vi.fn(), release: vi.fn(), render() {}, progress() {} };
  const geo = { watchPosition: vi.fn(() => 1), clearWatch() {} };
  const nav = new PhysicalWalkNavigation(host, () => now, gate); sessions.push(nav);
  nav.start({ sessionId: 's', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(60, 0)], durationSeconds: 50 } as RoutePayload,
    geo as unknown as Geolocation, 'route-guided');
  const gps = (e: number, t: number) => { now = t; nav.ingest({ ...offset(physical, { east: e, north: 0 }), timestamp: t, accuracy: 8, source: 'gps' }); };
  const step = (t: number) => { now = t; gate!.motion = 'stepping'; gate!.walkedSteps = (gate!.walkedSteps ?? 0) + 1; gate!.onStep?.(); };
  return { nav, host, geo, gps, step, at: (t: number) => { now = t; nav.update(); } };
}

describe('route-guided demo walk ignores GPS', () => {
  it('never watches GPS; location is asked for by the app, not used by the walk', () => {
    const h = guided(gateOf());
    expect(h.geo.watchPosition).not.toHaveBeenCalled();
  });
  it('GPS drift or walking-speed fixes never move it; only steps do', () => {
    const h = guided(gateOf());
    for (let s = 1; s <= 20; s++) h.gps(s, 1000 + s * 1000);
    expect(h.nav.metrics!.alongMeters).toBe(0);
    h.step(22_000); h.step(22_500);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(2 * STRIDE, 5);
  });
  it('reports a waiting status until the motion sensor delivers data', () => {
    const h = guided(gateOf('waiting')); h.at(4000);
    expect(h.nav.running).toBe(true);
    expect(h.nav.status).toContain('Waiting for motion sensor');
    expect(h.nav.progressSnapshot!.positionReliable).toBe(false);
  });
  it.each([['no motion sensor', null], ['Motion access denied', gateOf('unavailable')]] as const)(
    'stops with the motion dialog reason when there is %s', (_case, gate) => {
      const h = guided(gate as Gate | null); h.at(2000);
      expect(h.nav.running).toBe(false);
      expect(h.nav.status).toContain('Motion access needed');
      expect(h.host.release).toHaveBeenCalledExactlyOnceWith('motion-unavailable');
    });
});

describe('StepDetector', () => {
  const g = 9.81;
  function feed(d: StepDetector, seconds: number, stepHz: number, start: number) {
    // 50 Hz samples; walking adds a ~3 m/s² vertical bounce at the step rate.
    for (let i = 0; i < seconds * 50; i++) {
      const t = start + i * 20;
      d.sample(0, 0, g + (stepHz ? 3 * Math.sin(2 * Math.PI * stepHz * (i / 50)) : 0.05 * Math.sin(i)), t);
    }
    return start + seconds * 1000;
  }
  it('is still for a phone held steady and stepping while walking', () => {
    const d = new StepDetector(() => 0);
    let t = feed(d, 3, 0, 0);
    expect(d.status(t)).toBe('still'); expect(d.steps).toBe(0);
    t = feed(d, 3, 1.8, t);
    expect(d.status(t)).toBe('stepping'); expect(d.steps).toBeGreaterThanOrEqual(4);
    t = feed(d, 2, 0, t);
    expect(d.status(t)).toBe('still');
  });
  it('treats a single bump as not walking', () => {
    const d = new StepDetector(() => 0);
    let t = feed(d, 2, 0, 0);
    for (let i = 0; i < 10; i++) d.sample(0, 0, g + 4, t + i * 20);
    t = feed(d, 0.3, 0, t + 200);
    expect(d.status(t)).toBe('still');
  });
  it('is unavailable without a motion API', () => {
    expect(new StepDetector().status(0)).toBe('unavailable');
  });
});

describe('realtime step-driven progress', () => {
  it('moves the dot one fixed stride on each step', () => {
    const renders: number[] = [];
    const h = guided(gateOf());
    (h.host as { render: unknown }).render = (p: { distanceAlongRoute?: number }) => { if (p.distanceAlongRoute != null) renders.push(p.distanceAlongRoute); };
    h.step(1300); expect(h.nav.metrics!.alongMeters).toBeCloseTo(STRIDE, 5);
    h.step(1850); expect(h.nav.metrics!.alongMeters).toBeCloseTo(2 * STRIDE, 5);
    expect(h.nav.progressSnapshot!.simulationSequence).toBe(2);
  });
  it('keeps the fixed stride whatever GPS reports (no GPS calibration)', () => {
    const h = guided(gateOf());
    for (let s = 1; s <= 20; s++) { h.step(1000 + s * 1000 - 500); h.step(1000 + s * 1000 - 1); h.gps(s, 1000 + s * 1000); }
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(40 * STRIDE, 5);
  });
});

describe('route-guided walk indoors (15 Dec field log)', () => {
  it('keeps walking on steps for as long as it takes; there is no GPS timeout', () => {
    const h = guided(gateOf());
    for (let i = 1; i <= 18; i++) h.step(1000 + i * 1500);
    h.at(120_000);
    expect(h.nav.running).toBe(true);
    expect(h.host.release).not.toHaveBeenCalled(); // The 2D dot stays with the walk.
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(18 * STRIDE, 5);
    h.step(121_000);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(19 * STRIDE, 5);
    expect(h.nav.status).toBe('Walking along the route');
  });
  it('reports an ordinary end (reset, new route) as ended, opening no dialog', () => {
    const h = guided(gateOf());
    h.nav.end();
    expect(h.host.release).toHaveBeenCalledExactlyOnceWith('ended');
  });
});

describe('StepDetector motion permission', () => {
  it('reports unavailable once iOS denies Motion & Fitness access', async () => {
    vi.stubGlobal('DeviceMotionEvent', { requestPermission: () => Promise.resolve('denied') });
    const d = new StepDetector(() => 0);
    d.attach({ addEventListener() {}, removeEventListener() {} } as unknown as Window);
    expect(d.status(0)).toBe('waiting');
    await Promise.resolve(); await Promise.resolve();
    expect(d.status(0)).toBe('unavailable');
  });
  it('keeps waiting when the request only failed for lack of a tap (it retries on the next tap)', async () => {
    vi.stubGlobal('DeviceMotionEvent', { requestPermission: () => Promise.reject(new Error('requires a user gesture')) });
    const d = new StepDetector(() => 0);
    d.attach({ addEventListener() {}, removeEventListener() {} } as unknown as Window);
    await Promise.resolve(); await Promise.resolve();
    expect(d.status(0)).toBe('waiting');
  });
});

describe('StepDetector walking chain', () => {
  it('credits steps only once they form a walking chain', () => {
    const d = new StepDetector(() => 0); let calls = 0; d.onStep = () => calls++;
    const g = 9.81;
    for (let i = 0; i < 100; i++) d.sample(0, 0, g, i * 20);
    for (let i = 0; i < 10; i++) d.sample(0, 0, g + 4, 2000 + i * 20);
    for (let i = 0; i < 100; i++) d.sample(0, 0, g, 2200 + i * 20);
    expect(d.steps).toBe(1); expect(d.walkedSteps).toBe(0); expect(calls).toBe(0);
    for (let i = 0; i < 150; i++) d.sample(0, 0, g + 3 * Math.sin(2 * Math.PI * 1.8 * (i / 50)), 4200 + i * 20);
    expect(d.walkedSteps).toBeGreaterThanOrEqual(4); expect(calls).toBeGreaterThan(0);
  });
});

describe('debug log coverage', () => {
  it('records step, motion and stride events with their details and a live context', () => {
    let now = 1000;
    const gate = { motion: 'still' as MotionStatus, walkedSteps: 0, onStep: null as (() => void) | null, status() { return this.motion; } };
    const nav = new PhysicalWalkNavigation({ acquire() {}, release() {}, render() {}, progress() {} }, () => now, gate); sessions.push(nav);
    nav.start({ sessionId: 'd', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(60, 0)], durationSeconds: 50 } as RoutePayload,
      { watchPosition: () => 1, clearWatch() {} } as unknown as Geolocation, 'route-guided');
    now = 3500; gate.motion = 'stepping'; gate.walkedSteps = 2; gate.onStep?.();
    const report = JSON.parse(nav.recorder.report());
    expect(report.current).toMatchObject({ motion: 'stepping', walkedSteps: 2, strideMeters: STRIDE });
    const commit = report.events.find((e: { type: string }) => e.type === 'step.commit');
    expect(commit.data).toMatchObject({ steps: 2, strideMeters: STRIDE });
    expect(report.events.some((e: { type: string; data: { motion?: string } }) => e.type === 'motion.status' && e.data.motion === 'stepping')).toBe(true);
  });
  it('forwards detector diagnostics into the recorder', () => {
    const detector = new StepDetector(() => 0);
    const nav = new PhysicalWalkNavigation({ acquire() {}, release() {}, render() {}, progress() {} }, () => 0, detector); sessions.push(nav);
    for (let i = 0; i < 400; i++) detector.sample(0, 0, 9.81 + 3 * Math.sin(2 * Math.PI * 1.8 * (i / 50)), i * 20);
    const types = new Set(JSON.parse(nav.recorder.report()).events.map((e: { type: string }) => e.type));
    expect(types).toContain('motion.sensor-ready'); expect(types).toContain('step.detected'); expect(types).toContain('motion.window');
  });
});

describe('walk survives the page hiding', () => {
  function guidedWithDocument() {
    let now = 1000; let visibility = 'visible'; let onVisibility: (() => void) | null = null;
    vi.stubGlobal('document', { get visibilityState() { return visibility; },
      addEventListener: (t: string, f: () => void) => { if (t === 'visibilitychange') onVisibility = f; }, removeEventListener: () => {} });
    const gate = { motion: 'still' as MotionStatus, walkedSteps: 0, onStep: null as (() => void) | null, status() { return this.motion; } };
    const nav = new PhysicalWalkNavigation({ acquire() {}, release() {}, render() {}, progress() {} }, () => now, gate); sessions.push(nav);
    nav.start({ sessionId: 'v', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(60, 0)], durationSeconds: 50 } as RoutePayload,
      { watchPosition: () => 1, clearWatch() {} } as unknown as Geolocation, 'route-guided');
    const step = (t: number) => { now = t; gate.motion = 'stepping'; gate.walkedSteps++; gate.onStep?.(); };
    const setVisibility = (v: string, t: number) => { now = t; visibility = v; onVisibility?.(); };
    return { nav, step, setVisibility };
  }
  it('counts steps from the moment the walk starts', () => {
    const h = guidedWithDocument();
    h.step(1100); h.step(1600);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(2 * STRIDE, 5);
    expect(h.nav.progressSnapshot!.positionReliable).toBe(true);
  });
  it('a brief page hide pauses the walk (no steps counted) and resumes with progress kept', () => {
    const h = guidedWithDocument();
    h.step(1100); h.step(1600);
    h.setVisibility('hidden', 2000);
    expect(h.nav.running).toBe(true);
    h.step(2200); h.step(2400);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(2 * STRIDE, 5);
    h.setVisibility('visible', 2700);
    h.step(3000);
    expect(h.nav.running).toBe(true);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(3 * STRIDE, 5);
  });
});

describe('LOG retention under a flood of routine AR lines', () => {
  it('evicts routine ar.log lines before decisions, warnings and AR metrics', () => {
    const recorder = new PhysicalWalkRecorder(10);
    recorder.record('ar.alignment', { message: 'aligned' }, 1);
    recorder.record('ar.metrics', { fps: 30 }, 2);
    recorder.record('ar.log', { level: 'warn', message: 'check failed' }, 3);
    for (let i = 0; i < 20; i++) recorder.record('ar.log', { level: 'log', message: `routine ${i}` }, 10 + i);
    const types = JSON.parse(recorder.report()).events.map((e: { type: string; data: { level?: string } }) => `${e.type}:${e.data.level ?? ''}`);
    expect(types).toContain('ar.alignment:'); expect(types).toContain('ar.metrics:'); expect(types).toContain('ar.log:warn');
  });
});

it('ends the walk session once on arrival, however many steps follow', () => {
  let now = 1000;
  const gate = { motion: 'still' as MotionStatus, walkedSteps: 0, onStep: null as (() => void) | null, status() { return this.motion; } };
  const nav = new PhysicalWalkNavigation({ acquire() {}, release() {}, render() {}, progress() {} }, () => now, gate); sessions.push(nav);
  nav.start({ sessionId: 'arr', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(3, 0)], durationSeconds: 3 } as RoutePayload,
    { watchPosition: () => 1, clearWatch() {} } as unknown as Geolocation, 'route-guided');
  for (let i = 1; i <= 12; i++) { now += 500; gate.motion = 'stepping'; gate.walkedSteps++; gate.onStep?.(); }
  expect(nav.metrics!.arrived).toBe(true);
  const ended = JSON.parse(nav.recorder.report()).events.filter((e: { type: string; data: { state?: string; sessionId?: string } }) =>
    e.type === 'session.state' && e.data.state === 'ended' && e.data.sessionId === 'arr');
  expect(ended).toHaveLength(1);
});
