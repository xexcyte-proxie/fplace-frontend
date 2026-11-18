import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
function setup() {
  const c = vm.createContext({ window: {} as any, setTimeout, clearTimeout });
  vm.runInContext(readFileSync(new URL('../../../ar-nav/js/session-lifecycle.js', import.meta.url),'utf8'),c);
  return c.window.FplacesArSession;
}
afterEach(() => vi.useRealTimers());
describe('session ownership and cancellation', () => {
  it('requires valid lifecycle transitions', () => {
    const s = setup(); expect(s.transition('navigating')).toBe(false);
    s.activate('one',{ routeId: 'r', routeVersion: 1 });
    for (const next of ['initializing-camera','initializing-tracking','acquiring-position','awaiting-registration','ready','navigating','degraded','recovering','ready','arrived']) expect(s.transition(next)).toBe(true);
    expect(s.transition('navigating')).toBe(false);
    s.end(); expect(s.state).toBe('ended');
  });
  it('cancels old timers and rejects retired sessions while allowing a warm restart', () => {
    vi.useFakeTimers(); const s = setup(), callback = vi.fn();
    s.activate('one',{ routeId: 'r', routeVersion: 1 }); const valid = s.token(); s.schedule(callback,100);
    s.park(); vi.advanceTimersByTime(100); expect(callback).not.toHaveBeenCalled(); expect(valid()).toBe(false);
    expect(s.activate('two',{ routeId: 'r', routeVersion: 1 })).toBe(true);
    expect(s.activate('one',{})).toBe(false);
    expect(s.accepts({ sessionId: 'one', routeId: 'r', routeVersion: 1 })).toBe(false);
    expect(s.accepts({ sessionId: 'two', routeId: 'old', routeVersion: 1 })).toBe(false);
    expect(s.snapshot().pendingTimers).toBe(0);
  });
});

it('stops a camera stream resolved after cancellation without replacing the new stream', async () => {
  let resolve!: (stream: any) => void;
  const stream = { getTracks: () => [{ stop }] }; const stop = vi.fn(); const replacement = {};
  const video = { srcObject: null as any }; const c: any = vm.createContext({ setTimeout, clearTimeout,
    navigator: { userAgent: 'Android', mediaDevices: { getUserMedia: () => new Promise(r => { resolve = r; }) } },
    document: { getElementById: () => video } }); c.window = c;
  for (const name of ['session-lifecycle','fallback-nav']) vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${name}.js`,import.meta.url),'utf8'),c);
  c.FplacesArSession.activate('old',{routeId:'r',routeVersion:1});
  const pending = c.FplacesFallbackNav.attachCameraWithOptions({ preserveSlamCanvas: true });
  c.FplacesArSession.park(); video.srcObject = replacement; resolve(stream); await pending;
  expect(stop).toHaveBeenCalledOnce(); expect(video.srcObject).toBe(replacement);
});

it('records parent completion in limited mode and preserves End across parking', () => {
  const s = setup(); s.activate('one',{routeId:'r',routeVersion:1});
  s.update({arrivalPresentation:'route-complete'}); expect(s.state).toBe('arrived');
  s.end(); s.park(); expect(s.state).toBe('ended');
});

it('cancels work on an unrecoverable runtime error and requires a new session', () => {
  vi.useFakeTimers(); const s = setup(), callback = vi.fn();
  s.activate('one',{routeId:'r',routeVersion:1}); s.schedule(callback,100); s.fail('runtime-error');
  expect(s.state).toBe('error'); expect(s.transition('ready')).toBe(false);
  vi.advanceTimersByTime(100); expect(callback).not.toHaveBeenCalled();
  expect(s.activate('two',{routeId:'r',routeVersion:1})).toBe(true); expect(s.state).toBe('permission-required');
});
