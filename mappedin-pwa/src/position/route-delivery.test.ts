import { afterEach, expect, it, vi } from 'vitest';
import { beginArSession, deliverRouteWithRetry, handleRouteAck } from './bridge';
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('does not report rejected direct delivery as accepted; matches the acknowledgment attempt', async () => {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const child = { FplacesRouteBridge: { applyRoute: vi.fn(() => null) }, postMessage };
  const frame = { hidden: false, contentWindow: child, src: 'https://fplaces.test/ar-nav/' };
  vi.stubGlobal('window', { location: { origin: 'https://fplaces.test', href: 'https://fplaces.test/' }, setTimeout, clearTimeout });
  vi.stubGlobal('document', { querySelector: () => frame });
  vi.stubGlobal('sessionStorage', { setItem: vi.fn() });
  const promise = deliverRouteWithRetry({ routeId: 'r', routeVersion: 1 });
  const deliveryId = postMessage.mock.calls[0][0].route.deliveryId;
  let settled = false; promise.then(() => { settled = true; });
  handleRouteAck('r',1,true,'old-delivery'); await Promise.resolve(); expect(settled).toBe(false);
  handleRouteAck('r',1,false,deliveryId);
  expect(await promise).toMatchObject({ accepted: false, source: 'ack' });
  expect(vi.getTimerCount()).toBe(0);
});
it('settles an older pending delivery when a newer one supersedes it', async () => {
  vi.useFakeTimers(); const child = { postMessage: vi.fn() };
  vi.stubGlobal('window', { location: { origin: 'https://fplaces.test', href: 'https://fplaces.test/' }, setTimeout, clearTimeout });
  vi.stubGlobal('document', { querySelector: () => ({ hidden: false, contentWindow: child }) });
  vi.stubGlobal('sessionStorage', { setItem: vi.fn() });
  const old = deliverRouteWithRetry({ routeId: 'old', routeVersion: 1 });
  const latest = deliverRouteWithRetry({ routeId: 'new', routeVersion: 1 });
  expect(await old).toMatchObject({ accepted: false, routeId: 'old' });
  const deliveryId = child.postMessage.mock.calls.at(-1)![0].route.deliveryId;
  handleRouteAck('new',1,true,deliveryId); expect((await latest).accepted).toBe(true);
});

it('cancels an old retry when a new session starts, including its later storage writes', async () => {
  vi.useFakeTimers(); const child = {postMessage:vi.fn()}, setItem = vi.fn();
  vi.stubGlobal('window',{location:{origin:'https://fplaces.test',href:'https://fplaces.test/'},setTimeout,clearTimeout});
  vi.stubGlobal('document',{querySelector:()=>({hidden:false,contentWindow:child})});
  vi.stubGlobal('sessionStorage',{setItem});
  beginArSession({routeId:'old',routeVersion:1});
  const pending = deliverRouteWithRetry({routeId:'old',routeVersion:1});
  const writes = setItem.mock.calls.length;
  beginArSession({routeId:'new',routeVersion:1});
  expect((await pending).accepted).toBe(false);
  vi.advanceTimersByTime(60000);
  expect(setItem).toHaveBeenCalledTimes(writes); expect(vi.getTimerCount()).toBe(0);
});
