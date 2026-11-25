import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArChannel, AR_PROTOCOL_VERSION } from './ar-channel';
import { offset } from './physical-walk/transform';

const arNav = path.resolve(__dirname, '../../../ar-nav');
const ORIGIN = 'https://app.example';
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
afterEach(() => vi.unstubAllGlobals());

const anchor = { latitude: 0, longitude: 0, floorId: 'g' };
const pt = (east: number, north: number) => ({ ...offset(anchor, { east, north }), floorId: 'g' });
const routePayload = (routeVersion = 1) => ({
  routeId: 'r1', routeVersion, destinationName: 'Cafe', durationSeconds: 50,
  pathCoordinates: [anchor, pt(30, 0), pt(30, 20)],
  maneuvers: [
    { instruction: 'Head east', actionType: 'Departure', distanceMeters: 30 },
    { instruction: 'Turn left', bearing: 'Left', distanceMeters: 20 },
  ],
});
const progress = (alongPathMeters: number) => ({ alongPathMeters, routeTraveledMeters: alongPathMeters, routeRemainingMeters: null,
  routeSimulating: false, routeSimulationComplete: false, routeId: 'r1', floorId: 'g', positionReliable: true });

/** Parent ArChannel + AR ar-channel.js wired through real MessagePorts. */
function harness(options: { protocols?: number[]; arOrigin?: string; readyState?: string; lateHandlers?: boolean } = {}) {
  vi.stubGlobal('window', { location: { href: `${ORIGIN}/map` } });
  const arListeners: Array<(e: unknown) => void> = [];
  const parentWindow: Record<string, unknown> = {};
  const frameWindow = {
    postMessage(data: unknown, origin: string, transfer?: MessagePort[]) {
      for (const l of arListeners) l({ data, origin: ORIGIN, source: parentWindow, ports: transfer ?? [], targetOrigin: origin });
    },
  };
  const frame = { src: `${options.arOrigin ?? ORIGIN}/ar/index.html`, contentWindow: frameWindow } as unknown as HTMLIFrameElement;
  let n = 0;
  const parent = new ArChannel({ findFrame: () => frame, now: () => 1000, newSessionId: () => `s${++n}` });
  parentWindow.postMessage = (data: unknown) => parent.handleWindowMessage({ data, source: frameWindow, origin: ORIGIN } as MessageEvent);

  const received: Array<{ kind: string; payload: unknown; seq: number }> = [];
  const arWindow: Record<string, unknown> = {
    parent: parentWindow, location: { origin: ORIGIN }, FPLACES_AR_CONFIG: {},
    addEventListener: (type: string, l: (e: unknown) => void) => { if (type === 'message') arListeners.push(l); },
    setInterval: () => 1, clearInterval: () => {},
  };
  if (options.protocols) {
    // Simulate an AR build that speaks a different protocol.
    parentWindow.postMessage = (data: Record<string, unknown>) =>
      parent.handleWindowMessage({ data: { ...data, protocols: options.protocols }, source: frameWindow, origin: ORIGIN } as MessageEvent);
  }
  const docListeners: Record<string, () => void> = {};
  const arDocument = { referrer: `${ORIGIN}/map`, readyState: options.readyState ?? 'complete',
    addEventListener: (type: string, l: () => void) => { docListeners[type] = l; } };
  arWindow.addEventListener = (type: string, l: (e: unknown) => void) => { if (type === 'message') arListeners.push(l); };
  vm.runInNewContext(readFileSync(path.join(arNav, 'js/ar-channel.js'), 'utf8'),
    { window: arWindow, document: arDocument, URL, JSON, Date, Map, Set });
  const ar = arWindow.FplacesArChannel as { on(k: string, f: (p: unknown, e: { seq: number }) => void): void; connected: boolean;
    sessionId: string; refused: string | null; stats: Record<string, unknown>; _receive(e: unknown): void };
  const register = () => { for (const kind of ['route', 'guidance', 'progress', 'reset']) ar.on(kind, (payload, env) => received.push({ kind, payload, seq: env.seq })); };
  if (!options.lateHandlers) register();
  return { parent, ar, received, arWindow, frameWindow, parentWindow, register, domReady: () => docListeners.DOMContentLoaded?.() };
}

describe('2D → AR channel', () => {
  it('connects, then sends a full snapshot in order: route, guidance, progress', async () => {
    const h = harness();
    h.parent.publishRoute(routePayload());
    h.parent.publishProgress(progress(12));
    await tick();
    expect(h.ar.connected).toBe(true);
    expect(h.parent.stats.connected).toBe(true);
    expect(h.received.map(r => r.kind)).toEqual(['route', 'guidance', 'progress']);
    expect(h.received.map(r => r.seq)).toEqual([1, 2, 3]);
    expect(h.received[1].payload).toMatchObject({ stepIndex: 0, label: 'Head out', next: { label: 'Turn left' } });
    expect((h.received[1].payload as { distanceToNextMeters: number }).distanceToNextMeters).toBeCloseTo(18, 6);
    expect(h.received[2].payload).toEqual({ alongMeters: 12, floorId: 'g', positionReliable: true });
  });

  it('streams guidance and progress as 2D progress changes', async () => {
    const h = harness();
    h.parent.publishRoute(routePayload());
    h.parent.publishProgress(progress(0));
    await tick();
    h.received.length = 0;
    h.parent.publishProgress(progress(31));
    await tick();
    expect(h.received.map(r => r.kind)).toEqual(['guidance', 'progress']);
    expect(h.received[0].payload).toMatchObject({ stepIndex: 1, label: 'Turn left', symbol: 'turn_left' });
  });

  it('ignores hellos from any window other than the AR iframe, or from another origin', () => {
    const h = harness();
    const before = h.parent.stats.refusedHellos;
    h.parent.handleWindowMessage({ data: { type: 'fplaces_ar_hello', protocols: [1] }, source: {}, origin: ORIGIN } as MessageEvent);
    h.parent.handleWindowMessage({ data: { type: 'fplaces_ar_hello', protocols: [1] }, source: h.frameWindow, origin: 'https://evil.example' } as MessageEvent);
    expect(h.parent.stats.refusedHellos).toBe(before + 2);
  });

  it('refuses an AR build that does not speak protocol v1, and AR says so', async () => {
    const h = harness({ protocols: [2] });
    await tick();
    expect(h.parent.stats.connected).toBe(false);
    expect(h.ar.refused).toBe('unsupported-protocol');
    expect(AR_PROTOCOL_VERSION).toBe(1);
  });

  it('drops duplicate or out-of-order messages', async () => {
    const h = harness();
    h.parent.publishRoute(routePayload());
    await tick();
    const count = h.received.length;
    h.ar._receive({ v: 1, kind: 'progress', sessionId: h.ar.sessionId, seq: 1, routeId: 'r1', routeVersion: 1, payload: { alongMeters: 99 } });
    h.ar._receive({ v: 1, kind: 'progress', sessionId: 'other', seq: 999, routeId: 'r1', routeVersion: 1, payload: { alongMeters: 99 } });
    h.ar._receive({ v: 2, kind: 'progress', sessionId: h.ar.sessionId, seq: 999, payload: {} });
    expect(h.received.length).toBe(count);
    expect(h.ar.stats).toMatchObject({ dropped: { stale: 1, otherSession: 1, invalid: 1 } });
  });

  it('holds guidance/progress for a route it has not received, then releases the newest after the route', async () => {
    const h = harness();
    h.parent.publishRoute(routePayload());
    await tick();
    h.received.length = 0;
    const s = h.ar.sessionId;
    h.ar._receive({ v: 1, kind: 'progress', sessionId: s, seq: 10, routeId: 'r1', routeVersion: 2, payload: { alongMeters: 1 } });
    h.ar._receive({ v: 1, kind: 'progress', sessionId: s, seq: 11, routeId: 'r1', routeVersion: 2, payload: { alongMeters: 2 } });
    expect(h.received).toHaveLength(0);
    h.ar._receive({ v: 1, kind: 'route', sessionId: s, seq: 12, routeId: 'r1', routeVersion: 2, payload: routePayload(2) });
    expect(h.received.map(r => r.kind)).toEqual(['route', 'progress']);
    expect(h.received[1].payload).toEqual({ alongMeters: 2 });
  });

  it('a reloaded AR page gets a new session and a fresh snapshot', async () => {
    const h = harness();
    h.parent.publishRoute(routePayload());
    h.parent.publishProgress(progress(5));
    await tick();
    const first = h.ar.sessionId;
    h.received.length = 0;
    (h.parentWindow.postMessage as (d: unknown) => void)({ type: 'fplaces_ar_hello', protocols: [1] });
    await tick();
    expect(h.ar.sessionId).not.toBe(first);
    expect(h.received.map(r => r.kind)).toEqual(['route', 'guidance', 'progress']);
    expect(h.received[0].seq).toBe(1);
  });

  it('reset clears the route on both sides; no route means AR gets reset on connect', async () => {
    const h = harness();
    await tick();
    expect(h.received.map(r => r.kind)).toEqual(['reset']);
    h.parent.publishRoute(routePayload());
    h.parent.publishReset();
    await tick();
    expect(h.received.map(r => r.kind)).toEqual(['reset', 'route', 'reset']);
    expect(h.parent.guidance).toBeNull();
  });

  it('progress for a different route id is ignored by the parent', async () => {
    const h = harness();
    h.parent.publishRoute(routePayload());
    await tick();
    h.received.length = 0;
    h.parent.publishProgress({ ...progress(10), routeId: 'other' });
    await tick();
    expect(h.received).toHaveLength(0);
  });
});

describe('AR page load order (Safari can run tasks between deferred scripts)', () => {
  it('says hello only after DOMContentLoaded when scripts run during the interactive phase', async () => {
    const h = harness({ readyState: 'interactive' });
    h.parent.publishRoute(routePayload());
    await tick();
    expect(h.ar.connected).toBe(false);
    h.domReady();
    await tick();
    expect(h.ar.connected).toBe(true);
    expect(h.received.map(r => r.kind)).toEqual(['route']);
  });

  it('holds messages that arrive before handlers register, then delivers them in order', async () => {
    const h = harness({ lateHandlers: true });
    h.parent.publishRoute(routePayload());
    h.parent.publishProgress(progress(12));
    await tick();
    expect(h.received).toHaveLength(0);
    h.register();
    expect(h.received.map(r => r.kind)).toEqual(['route', 'guidance', 'progress']);
    expect(h.received[2].payload).toEqual({ alongMeters: 12, floorId: 'g', positionReliable: true });
  });
});

describe('AR -> 2D pose (heading cone follows the aligned AR frame)', () => {
  it('delivers the aligned heading, throttles it, and releases it when alignment is lost or AR goes away', async () => {
    const h = harness();
    const poses: unknown[] = [];
    h.parent.setPoseListener((p) => poses.push(p));
    h.parent.publishRoute(routePayload());
    await tick();
    const ar = h.arWindow.FplacesArChannel as { sendPose(p: unknown): boolean };
    expect(ar.sendPose({ aligned: true, headingDeg: 186 })).toBe(true);
    expect(ar.sendPose({ aligned: true, headingDeg: 190 })).toBe(false); // < 100 ms later: throttled
    expect(ar.sendPose({ aligned: false, headingDeg: null })).toBe(true);
    expect(ar.sendPose({ aligned: false, headingDeg: null })).toBe(false); // sent once
    await tick();
    expect(poses).toEqual([{ aligned: true, headingDeg: 186 }, { aligned: false, headingDeg: null }]);
    h.parent.close();
    expect(poses.at(-1)).toEqual({ aligned: false, headingDeg: null });
  });
});
