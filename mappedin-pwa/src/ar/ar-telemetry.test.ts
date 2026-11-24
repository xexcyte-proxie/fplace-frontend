import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhysicalWalkRecorder } from '../position/physical-walk/recorder';
import { installArRelay, recordArMessage } from '../position/physical-walk/ar-relay';

const arNav = path.resolve(__dirname, '../../../ar-nav');
afterEach(() => vi.unstubAllGlobals());

type Posted = { message: Record<string, unknown>; origin: string };
function arrow(id: number, x: number, z: number) {
  return { visible: true, userData: { trailInstanceId: id }, position: { x, y: -1.5, z }, rotation: { y: 0 },
    matrixWorld: { elements: Object.assign(new Array(16).fill(0), { 12: x, 13: -1.5, 14: z }) }, updateMatrixWorld() {} };
}
function runtime(options: { pwaOrigin?: string; referrer?: string } = {}) {
  let clock = 0;
  const posted: Posted[] = [];
  const arrows = [arrow(1, 0, -2), arrow(2, 0, -4), arrow(3, 0, -6)];
  const anchor = { isCalibrated: true, revision: 3, ground: { kind: 'estimated-camera-height' } };
  const window: Record<string, unknown> = {
    location: { origin: 'https://app.example' },
    FPLACES_AR_CONFIG: { pwaOrigin: options.pwaOrigin },
    __fplacesXrScene: { getObjectByName: () => ({ children: arrows }) },
    FplacesAnchorEngine: { isCalibrated: true, instance: anchor },
    FplacesSpatialAlignment: { diagnosticSnapshot: () => ({ status: 'NORMAL', trackingReason: null, trackingSettled: true, needsManual: false }) },
    __fplacesNavigator: { _authoritativeAlongPathM: 7.7 },
    FplacesEngineLoader: { engine: { version: '1.0.0' } },
    __fplacesArMode: 'slam',
  };
  window.parent = { postMessage: (message: Record<string, unknown>, origin: string) => posted.push({ message, origin }) };
  const context = { window, document: { referrer: options.referrer ?? '' }, performance: { now: () => clock }, JSON, Math, Map, Set, String, URL };
  vm.runInNewContext(readFileSync(path.join(arNav, 'js/ar-telemetry.js'), 'utf8'), context);
  const telemetry = window.FplacesArTelemetry as { frame(now: number): void; log(l: string, p: string, m: string, d?: unknown): void };
  return { telemetry, posted, arrows, anchor, tick: (ms: number) => { clock += ms; telemetry.frame(clock); } };
}

describe('AR telemetry (iframe side)', () => {
  it('reports frame timing, tracking, anchor and arrow stability once per second', () => {
    const h = runtime();
    for (let i = 0; i < 32; i++) h.tick(33);           // ~30 fps; closes the first 1 s window
    h.arrows[1].matrixWorld.elements[14] = -4.02;       // arrow 2 moves 2 cm...
    h.arrows[1].rotation.y = 5 * Math.PI / 180;         // ...and turns 5°
    h.arrows[2].visible = false;                        // arrow 3 toggles
    h.tick(80);                                         // one long frame
    for (let i = 0; i < 30; i++) h.tick(33);
    const metrics = h.posted.filter(p => p.message.type === 'fplaces_ar_metrics').map(p => p.message.metrics as Record<string, number>);
    expect(metrics.length).toBeGreaterThanOrEqual(2);
    expect(metrics[0]).toMatchObject({ trackingStatus: 'NORMAL', aligned: true, anchorRevision: 3, arrowCount: 3, arrowMaxMoveMm: 0, engineVersion: '1.0.0' });
    expect(metrics[0].fps).toBeGreaterThan(28);
    const second = metrics[1];
    expect(second.arrowMaxMoveMm).toBeCloseTo(20, 0);
    expect(second.arrowMaxYawDeg).toBeCloseTo(5, 1);
    expect(second.visibilityToggles).toBe(1);
    expect(second.longFrames).toBe(1);
    expect(second.visibleArrows).toBe(2);
  });

  it('measures movement from the placement of the current anchor revision only', () => {
    const h = runtime();
    for (let i = 0; i < 31; i++) h.tick(33);
    h.anchor.revision = 4;                              // deliberate re-anchor: new placements
    h.arrows[0].matrixWorld.elements[12] = 0.5;
    for (let i = 0; i < 31; i++) h.tick(33);
    const last = h.posted.filter(p => p.message.type === 'fplaces_ar_metrics').at(-1)!.message.metrics as Record<string, number>;
    expect(last).toMatchObject({ anchorRevision: 4, arrowMaxMoveMm: 0 });
  });

  it('never posts to "*", and caps routine logs at 20 per second', () => {
    const configured = runtime({ pwaOrigin: 'https://pwa.example/path' });
    configured.telemetry.log('log', 'Test', 'hello', { a: 1 });
    expect(configured.posted[0].origin).toBe('https://pwa.example');
    const referred = runtime({ referrer: 'https://parent.example/x' });
    referred.telemetry.log('warn', 'Test', 'hi');
    expect(referred.posted[0].origin).toBe('https://parent.example');
    const own = runtime();
    for (let i = 0; i < 30; i++) own.telemetry.log('log', 'Spam', `line ${i}`);
    own.telemetry.log('error', 'Spam', 'errors always pass');
    expect(own.posted.every(p => p.origin === 'https://app.example')).toBe(true);
    expect(own.posted).toHaveLength(21);
    expect(own.posted.at(-1)!.message).toMatchObject({ level: 'error', droppedLogs: 10 });
  });
});

describe('AR relay (parent side)', () => {
  it('records ar.log and ar.metrics into the LOG report, and writes a sample report', () => {
    const h = runtime();
    h.telemetry.log('log', 'XR', 'Camera session active', { activeMode: 'xr' });
    h.telemetry.log('warn', 'SpatialAlignment', 'Tracking interrupted.', { status: 'LIMITED' });
    for (let i = 0; i < 31; i++) h.tick(33);
    h.arrows[1].matrixWorld.elements[14] = -4.02; h.arrows[1].rotation.y = 5 * Math.PI / 180;
    for (let i = 0; i < 31; i++) h.tick(33);
    const recorder = new PhysicalWalkRecorder();
    recorder.record('system.log-overlay', { visibility: 'visible', online: true }, 1_000);
    h.posted.forEach((p, i) => recordArMessage(recorder, p.message, 2_000 + i * 500));
    const report = JSON.parse(recorder.report());
    const types = report.events.map((e: { type: string }) => e.type);
    expect(types).toContain('ar.log'); expect(types).toContain('ar.metrics');
    const metrics = report.events.filter((e: { type: string }) => e.type === 'ar.metrics');
    expect(metrics.at(-1).data).toMatchObject({ arrowMaxMoveMm: 20, trackingStatus: 'NORMAL', anchorRevision: 3 });
    expect(report.events.find((e: { type: string }) => e.type === 'ar.log').data).toMatchObject({ phase: 'XR', message: 'Camera session active' });
    if (process.env.AR_SAMPLE_REPORT) writeFileSync(process.env.AR_SAMPLE_REPORT, recorder.report());
  });

  it('ignores messages that are not from the AR iframe window and origin', () => {
    const listeners: Array<(event: unknown) => void> = [];
    vi.stubGlobal('window', { location: { href: 'https://app.example/map' }, addEventListener: (_: string, l: (e: unknown) => void) => listeners.push(l), removeEventListener() {} });
    const frameWindow = {};
    const recorder = new PhysicalWalkRecorder();
    const stop = installArRelay(recorder, undefined, () => ({ src: '/ar/index.html', contentWindow: frameWindow }) as unknown as HTMLIFrameElement);
    const data = { type: 'fplaces_ar_log', level: 'log', phase: 'X', message: 'm' };
    listeners[0]({ source: {}, origin: 'https://app.example', data });             // wrong window
    listeners[0]({ source: frameWindow, origin: 'https://evil.example', data });   // wrong origin
    expect(recorder.size).toBe(0);
    listeners[0]({ source: frameWindow, origin: 'https://app.example', data });
    expect(recorder.size).toBe(1);
    stop();
  });
});

it('records AR channel traces as ar.channel events in the LOG report', () => {
  const recorder = new PhysicalWalkRecorder();
  recordArMessage(recorder, { type: 'fplaces_ar_channel', message: 'route received', detail: { kind: 'route', seq: 1, routeId: 'r1', ignored: { nested: true } } }, 1000);
  const [event] = JSON.parse(recorder.report()).events;
  expect(event).toMatchObject({ type: 'ar.channel', data: { side: 'ar', message: 'route received', kind: 'route', seq: 1, routeId: 'r1' } });
  expect(event.data.ignored).toBeUndefined();
});
