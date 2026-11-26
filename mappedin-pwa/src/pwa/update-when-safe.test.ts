import { describe, expect, it, vi } from 'vitest';
import { initialAppState, type AppState } from '../types';
import { createUpdateWhenSafe, isSafeToApplyUpdate } from './update-when-safe';

const idle = (patch: Partial<AppState> = {}): AppState => ({ ...initialAppState(), ...patch });

describe('isSafeToApplyUpdate', () => {
  it('is safe on an idle screen', () => {
    expect(isSafeToApplyUpdate(idle(), null)).toBe(true);
  });
  it.each<[string, Partial<AppState>]>([
    ['a route is on screen (2D or physical walk)', { route: {} as AppState['route'] }],
    ['AR is open', { arPresentation: 'fullscreen' }],
    ['AR is minimised', { arPresentation: 'minimized' }],
    ['a route is being calculated', { isCalculatingRoute: true }],
    ['a post is being sent', { venueFeedSubmitting: true }],
    ['a comment draft exists', { postCommentsDraft: 'half typed' }],
  ])('is not safe while %s', (_label, patch) => {
    expect(isSafeToApplyUpdate(idle(patch), null)).toBe(false);
  });
  it('is not safe while the user types in a field', () => {
    expect(isSafeToApplyUpdate(idle(), { tagName: 'INPUT' } as Element)).toBe(false);
  });
});

describe('createUpdateWhenSafe', () => {
  function harness(initial: AppState) {
    let state = initial;
    const listeners = new Set<(s: AppState) => void>();
    const applyUpdate = vi.fn();
    const updater = createUpdateWhenSafe({
      getState: () => state,
      subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
      applyUpdate,
      isSafe: (s) => isSafeToApplyUpdate(s, null),
    });
    const set = (patch: Partial<AppState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l(state)); };
    return { updater, applyUpdate, set, listeners };
  }

  it('waits for navigation to end, then applies the update exactly once', () => {
    const { updater, applyUpdate, set, listeners } = harness(idle({ route: {} as AppState['route'], arPresentation: 'fullscreen' }));
    updater.markPending();
    expect(applyUpdate).not.toHaveBeenCalled();
    set({ arPresentation: 'closed' });
    expect(applyUpdate).not.toHaveBeenCalled(); // route still on screen
    set({ route: null });
    expect(applyUpdate).toHaveBeenCalledOnce();
    set({ route: null });
    expect(applyUpdate).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
  });

  it('applies straight away when nothing is in progress', () => {
    const { updater, applyUpdate } = harness(idle());
    updater.markPending();
    expect(applyUpdate).toHaveBeenCalledOnce();
  });
});
