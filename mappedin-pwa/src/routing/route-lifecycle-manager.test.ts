import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteLifecycleManager } from './route-lifecycle-manager';

afterEach(() => vi.restoreAllMocks());

describe('RouteLifecycleManager', () => {
  it('accepts re-planning a ready route without warning (11 Dec field log)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lifecycle = new RouteLifecycleManager();
    // First route, then a new one planned before walking: ready → recalculating → generating.
    for (const state of ['generating', 'generated', 'ready', 'sentToAR', 'recalculating', 'generating', 'generated', 'ready'] as const) {
      lifecycle.transition(state);
    }
    lifecycle.transition('recalculating');
    expect(warn).not.toHaveBeenCalled();
    expect(lifecycle.get()).toMatchObject({ state: 'recalculating', previousState: 'ready' });
  });

  it('still warns on a transition the flow never makes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const lifecycle = new RouteLifecycleManager();
    lifecycle.transition('completed');
    expect(warn).toHaveBeenCalledWith('[RouteLifecycle] Invalid transition generating → completed');
  });
});
