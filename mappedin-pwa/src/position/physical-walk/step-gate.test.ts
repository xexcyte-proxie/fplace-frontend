import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhysicalWalkNavigation } from './navigation';
import { StepDetector, type MotionStatus } from './step-detector';
import { offset } from './transform';
import { PhysicalWalkRecorder } from './recorder';
import type { RoutePayload } from '../../types';

const anchor = { latitude: 0, longitude: 0, floorId: 'g' };
const pt = (east: number, north: number) => ({ ...offset(anchor, { east, north }), floorId: 'g' });
const physical = { latitude: 6.5, longitude: 3.4 };
const sessions: PhysicalWalkNavigation[] = [];
afterEach(() => { sessions.forEach(s => s.end()); sessions.length = 0; vi.unstubAllGlobals(); });

/** Seconds 1..40 after origin capture; `walking(s)` says whether steps are detected at that second. */
function run(trace: (s: number) => { e: number; n: number }, walking: (s: number) => boolean, gate = true) {
  let now = 1000; let motion: MotionStatus = 'still';
  const host = { acquire() {}, release() {}, render() {}, progress() {} };
  const geo = { watchPosition: () => 1, clearWatch() {} } as unknown as Geolocation;
  const nav = new PhysicalWalkNavigation(host, () => now, gate ? { status: () => motion } : null); sessions.push(nav);
  nav.start({ sessionId: 's', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(60, 0)], durationSeconds: 50 } as RoutePayload, geo, 'route-guided');
  const send = (e: number, n: number, t: number) => { now = t; nav.ingest({ ...offset(physical, { east: e, north: n }), timestamp: t, accuracy: 8, source: 'gps' }); };
  for (const t of [1000, 2000, 3000]) send(0, 0, t);
  for (let s = 1; s <= 40; s++) { motion = walking(s) ? 'stepping' : 'still'; const p = trace(s); send(p.e, p.n, 3000 + s * 1000); }
  return nav;
}
const driftOutAndBack = (s: number) => (s <= 16 ? s * 0.25 : Math.max(0, 4 - (s - 16) * 0.25));

describe('physical walk step gate', () => {
  it('does not advance while standing still, even when GPS drifts smoothly', () => {
    expect(run(s => ({ e: driftOutAndBack(s), n: 0 }), () => false).metrics!.alongMeters).toBe(0);
    expect(run(s => ({ e: 0, n: driftOutAndBack(s) }), () => false).metrics!.alongMeters).toBe(0);
  });
  it('without a motion API keeps GPS-only behaviour (control)', () => {
    expect(run(s => ({ e: driftOutAndBack(s), n: 0 }), () => false, false).metrics!.alongMeters).toBeGreaterThan(0);
  });
  it('advances by walked distance while stepping and stops as soon as steps stop', () => {
    const nav = run(s => ({ e: s <= 12 ? s : 12 + Math.min(3, (s - 12) * 0.5), n: 0 }), s => s <= 12);
    const along = nav.metrics!.alongMeters;
    expect(along).toBeGreaterThan(6);
    expect(along).toBeLessThan(12.01);
  });
  it('does not credit drift accumulated while standing when walking resumes', () => {
    // Stand 10s while GPS drifts 3m, then walk 10m.
    const nav = run(s => ({ e: s <= 10 ? s * 0.3 : 3 + (s - 10), n: 0 }), s => s > 10 && s <= 20);
    expect(nav.metrics!.alongMeters).toBeLessThan(10.01);
    expect(nav.metrics!.alongMeters).toBeGreaterThan(5);
  });
  it('reports a waiting status until the motion sensor delivers data', () => {
    let now = 1000;
    const nav = new PhysicalWalkNavigation({ acquire() {}, release() {}, render() {}, progress() {} }, () => now, { status: () => 'waiting' }); sessions.push(nav);
    nav.start({ sessionId: 'w', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(60, 0)], durationSeconds: 50 } as RoutePayload,
      { watchPosition: () => 1, clearWatch() {} } as unknown as Geolocation, 'route-guided');
    for (const t of [1000, 2000, 3000, 4000]) { now = t; nav.ingest({ ...physical, timestamp: t, accuracy: 8, source: 'gps' }); }
    expect(nav.status).toContain('Waiting for motion sensor');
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
  function setup() {
    let now = 1000;
    const gate = { motion: 'still' as MotionStatus, walkedSteps: 0, onStep: null as (() => void) | null, status() { return this.motion; } };
    const renders: number[] = [];
    const host = { acquire() {}, release() {}, render: (p: { distanceAlongRoute?: number }) => { if (p.distanceAlongRoute != null) renders.push(p.distanceAlongRoute); }, progress() {} };
    const nav = new PhysicalWalkNavigation(host, () => now, gate); sessions.push(nav);
    nav.start({ sessionId: 'r', mapId: 'm', floorId: 'g', anchor }, { pathCoordinates: [anchor, pt(60, 0)], durationSeconds: 50 } as RoutePayload,
      { watchPosition: () => 1, clearWatch() {} } as unknown as Geolocation, 'route-guided');
    const gps = (e: number, t: number) => { now = t; nav.ingest({ ...offset(physical, { east: e, north: 0 }), timestamp: t, accuracy: 8, source: 'gps' }); };
    for (const t of [1000, 2000, 3000]) gps(0, t);
    const step = (t: number) => { now = t; gate.motion = 'stepping'; gate.walkedSteps++; gate.onStep?.(); };
    return { nav, gate, gps, step, renders, setNow: (t: number) => { now = t; } };
  }
  it('moves the dot on each step, before any GPS fix confirms walking', () => {
    const h = setup();
    h.step(3300); expect(h.nav.metrics!.alongMeters).toBeCloseTo(0.7, 5);
    h.step(3850); expect(h.nav.metrics!.alongMeters).toBeCloseTo(1.4, 5);
    expect(h.renders.at(-1)).toBeCloseTo(1.4, 5);
    expect(h.nav.progressSnapshot!.simulationSequence).toBe(2);
  });
  it('does not move when no steps arrive, whatever GPS does', () => {
    const h = setup();
    for (let s = 1; s <= 10; s++) h.gps(s * 0.5, 3000 + s * 1000);
    expect(h.nav.metrics!.alongMeters).toBe(0);
  });
  it('calibrates stride from accepted GPS distance', () => {
    const h = setup();
    // Walk 1.0 m/s with 2 steps per second → true stride 0.5 m.
    for (let s = 1; s <= 20; s++) {
      h.step(3000 + s * 1000 - 500); h.step(3000 + s * 1000 - 1);
      h.gps(s, 3000 + s * 1000);
    }
    const along = h.nav.metrics!.alongMeters;
    expect(along).toBeLessThan(20 * 2 * 0.7); // Less than the uncalibrated default.
    expect(along).toBeGreaterThan(20 * 0.8);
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
    for (const t of [1000, 2000, 3000]) { now = t; nav.ingest({ ...physical, timestamp: t, accuracy: 8, source: 'gps' }); }
    now = 3500; gate.motion = 'stepping'; gate.walkedSteps = 2; gate.onStep?.();
    const report = JSON.parse(nav.recorder.report());
    expect(report.current).toMatchObject({ motion: 'stepping', walkedSteps: 2, strideMeters: 0.7 });
    const commit = report.events.find((e: { type: string }) => e.type === 'step.commit');
    expect(commit.data).toMatchObject({ steps: 2, strideMeters: 0.7 });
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

describe('walk survives the page hiding and starts before GPS is ready', () => {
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
  it('counts steps before GPS has captured a start point', () => {
    const h = guidedWithDocument();
    h.step(1100); h.step(1600);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(1.4, 5);
    expect(h.nav.progressSnapshot!.positionReliable).toBe(true);
  });
  it('a brief page hide pauses the walk (no steps counted) and resumes with progress kept', () => {
    const h = guidedWithDocument();
    h.step(1100); h.step(1600);
    h.setVisibility('hidden', 2000);
    expect(h.nav.running).toBe(true);
    h.step(2200); h.step(2400);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(1.4, 5);
    h.setVisibility('visible', 2700);
    h.step(3000);
    expect(h.nav.running).toBe(true);
    expect(h.nav.metrics!.alongMeters).toBeCloseTo(2.1, 5);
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
