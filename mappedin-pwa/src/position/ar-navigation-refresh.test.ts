import { afterEach, expect, it, vi } from 'vitest';
import { beginArSession, installArMessageBridge } from './bridge';

afterEach(() => vi.unstubAllGlobals());

it('refreshes only for navigation requests from the mounted AR frame', () => {
  let receive!: (event: any) => void;
  const child = {};
  const syncArNavigation = vi.fn();
  vi.stubGlobal('window', { location: { origin: 'https://fplaces.test' },
    addEventListener: (_type: string, callback: typeof receive) => { receive = callback; } });
  vi.stubGlobal('document', { querySelector: () => ({ contentWindow: child }) });
  installArMessageBridge({ syncArNavigation } as any);
  const identity = beginArSession({ routeId: 'live-route', routeVersion: 2 });
  const event = { origin: 'https://fplaces.test', source: child,
    data: { ...identity, type: 'fplaces_ar_request_navigation', routeId: 'live-route', routeVersion: 2 } };
  receive(event);
  expect(syncArNavigation).toHaveBeenCalledExactlyOnceWith('live-route', 2);
  for (const invalid of [
    { ...event, source: {} }, { ...event, origin: 'https://untrusted.test' },
    { ...event, data: { ...event.data, routeId: null } },
    { ...event, data: { ...event.data, routeVersion: NaN } },
  ]) receive(invalid);
  expect(syncArNavigation).toHaveBeenCalledTimes(1);
});
