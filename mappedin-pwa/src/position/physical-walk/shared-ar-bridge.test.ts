import { afterEach, expect, it, vi } from 'vitest';
import { syncNavigationToAr } from '../bridge';
import { arChannel } from '../ar-channel';
import type { NavigationProgressSnapshot } from '../types';
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it('sends physical-walk progress only through the versioned AR channel, never as a position packet', () => {
  const post = vi.fn();
  const frame = { src: 'https://fplaces.test/ar/', contentWindow: { postMessage: post } };
  vi.stubGlobal('window', { location: { origin: 'https://fplaces.test', href: 'https://fplaces.test/' } });
  vi.stubGlobal('document', { querySelector: (selector: string) => selector === '#ar-pip-shell' ? { hidden: false } : frame });
  const publish = vi.spyOn(arChannel, 'publishProgress');
  const progress: NavigationProgressSnapshot = { alongPathMeters: 12, routeTraveledMeters: 12, routeRemainingMeters: 38,
    routeSimulating: false, routeSimulationComplete: false, latitude: 43, longitude: -80,
    source: 'physical-gps-transformed', navigationAuthority: 'parent-physical-walk', simulationSessionId: 'walk-1', simulationSequence: 1 };
  syncNavigationToAr(progress);
  expect(publish).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledWith(progress);
  expect(post).not.toHaveBeenCalled();
});
