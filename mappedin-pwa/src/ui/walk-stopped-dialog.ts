import type { AppState } from '../types';
import { escapeHtml } from './escape-html';

/** Why the demo walk stopped; drives the dialog's message. */
export type WalkStopReason = NonNullable<AppState['walkStopReason']>;

/**
 * Shown when the walk stops and nothing can move it. The dot never falls back to live
 * device GPS; the only way on is a full navigation reset. Styled with the shared arrival
 * dialog classes (ar-nav/css/arrival-dialog.css).
 */
export const WALK_STOPPED_DIALOG_COPY: Readonly<Record<WalkStopReason, { title: string; body: string }>> = Object.freeze({
  'motion-unavailable': {
    title: 'Motion access needed',
    body: 'Navigation follows your steps, but this device is not sharing motion data. Allow Motion & Fitness access for this site in Settings, then plan your route again.',
  },
  'gps-failure': {
    title: 'Location accuracy is very low',
    body: "We couldn't get a precise enough location to start your walk. Move somewhere with a clearer view of the sky, then plan your route again.",
  },
});

export function renderWalkStoppedDialog(reason: WalkStopReason): string {
  const copy = WALK_STOPPED_DIALOG_COPY[reason];
  return `
    <div class="arrival-dialog-backdrop arrival-dialog-backdrop--ar" role="presentation">
      <div class="arrival-dialog" role="alertdialog" aria-modal="true"
        aria-labelledby="walk-stopped-dialog-title" aria-describedby="walk-stopped-dialog-desc">
        <div class="arrival-dialog-icon walk-stopped-dialog-icon" aria-hidden="true">
          <svg viewBox="0 0 64 64" fill="none"><path d="M32 12 6 54h52L32 12Z" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/><path d="M32 28v12" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><circle cx="32" cy="47" r="2.8" fill="currentColor"/></svg>
        </div>
        <p class="arrival-dialog-eyebrow walk-stopped-dialog-eyebrow">Navigation stopped</p>
        <h2 id="walk-stopped-dialog-title" class="arrival-dialog-title">${escapeHtml(copy.title)}</h2>
        <p id="walk-stopped-dialog-desc" class="arrival-dialog-body">${escapeHtml(copy.body)}</p>
        <button type="button" id="walk-stopped-dialog-reset-btn" class="arrival-dialog-ok">Reset navigation</button>
      </div>
    </div>
  `;
}
