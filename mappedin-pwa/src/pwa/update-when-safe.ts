import type { AppState } from '../types';

/**
 * A new deploy is applied only when it cannot interrupt the user: no route on screen
 * (2D navigation or a physical walk), AR closed, nothing being typed or sent.
 * Until then the old service worker keeps serving the old, consistent set of files.
 */
export function isSafeToApplyUpdate(
  state: AppState,
  activeElement: Element | null = typeof document !== 'undefined' ? document.activeElement : null,
): boolean {
  if (state.route != null || state.isCalculatingRoute || state.routeSimulating) return false;
  if (state.arPresentation !== 'closed') return false;
  if (state.venueFeedSubmitting || state.postCommentsSubmitting || state.authLoading || state.profileEditSaving) return false;
  if (state.venueFeedDraft.trim() || state.postCommentsDraft.trim() || state.socialDraft.trim()) return false;
  const tag = activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (activeElement as HTMLElement | null)?.isContentEditable) return false;
  return true;
}

export interface UpdateWhenSafeDeps {
  getState: () => AppState;
  subscribe: (listener: (state: AppState) => void) => () => void;
  /** Activates the waiting service worker; the page reloads once it takes control. */
  applyUpdate: () => void;
  isSafe?: (state: AppState) => boolean;
}

/**
 * Holds a downloaded update until a safe moment (checked on every state change and when
 * the page is hidden), then applies it once.
 */
export function createUpdateWhenSafe(deps: UpdateWhenSafeDeps) {
  const isSafe = deps.isSafe ?? ((state: AppState) => isSafeToApplyUpdate(state));
  let pending = false;
  let applied = false;
  let unsubscribe: (() => void) | null = null;

  const tryApply = () => {
    if (!pending || applied || !isSafe(deps.getState())) return;
    applied = true;
    unsubscribe?.();
    unsubscribe = null;
    deps.applyUpdate();
  };

  return {
    /** Called when a new version has been downloaded and is waiting. */
    markPending() {
      if (pending) return;
      pending = true;
      unsubscribe = deps.subscribe(() => tryApply());
      tryApply();
    },
    /** Re-check now (e.g. the page was hidden). */
    check: tryApply,
    get pending() { return pending && !applied; },
  };
}
