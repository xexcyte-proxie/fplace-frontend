import { PhysicalWalkRecorder } from './recorder';
import type { PhysicalWalkNavigation } from './navigation';
import { appDiagnostics, installSystemDiagnostics, latestArMetrics } from '../../diagnostics/app-diagnostics';

/** The overlay needs a real document (not available under tests or SSR). */
export function canMountLogOverlay(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/** The LOG button is hidden unless the URL asks for it with ?log=1. */
export function shouldShowLogOverlay(search: string): boolean {
  const value = new URLSearchParams(search).get('log');
  return value === '1' || value === 'true';
}

const TAIL_LINES = 40;

/**
 * Small floating debug log for the whole app session: a pill that expands to a
 * live tail with Copy / Download / Clear. Shows the running physical walk (if
 * any) and the AR iframe's latest metrics on top of the shared app log.
 */
export function mountWalkLogOverlay(currentWalk: () => PhysicalWalkNavigation | null): () => void {
  const recorder = appDiagnostics;
  const now = () => Date.now();
  const cleanups: Array<() => void> = [];
  installSystemDiagnostics();
  recorder.record('system.log-overlay', { visibility: document.visibilityState, online: navigator.onLine }, now());

  // ---- UI -------------------------------------------------------------------
  const root = document.createElement('div');
  root.id = 'walk-log-overlay';
  root.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 8px);right:8px;z-index:2147483000;font:11px/1.35 ui-monospace,Menlo,monospace;color:#e8edf5';
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.setAttribute('aria-label', 'Open debug log');
  pill.style.cssText = 'min-height:32px;padding:4px 10px;border:0;border-radius:16px;background:rgba(15,20,30,.78);color:#e8edf5;font:inherit;box-shadow:0 1px 4px rgba(0,0,0,.3)';
  const panel = document.createElement('section');
  panel.setAttribute('aria-label', 'Debug log');
  panel.hidden = true;
  panel.style.cssText = 'width:min(92vw,420px);background:rgba(15,20,30,.9);border-radius:10px;padding:8px;box-shadow:0 2px 10px rgba(0,0,0,.4)';
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:6px';
  const live = document.createElement('div');
  live.style.cssText = 'flex-basis:100%;color:#9fd3ff;white-space:pre-wrap';
  const button = (label: string, onClick: () => void) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
    b.style.cssText = 'min-height:32px;padding:4px 10px;border:1px solid #4a5568;border-radius:6px;background:#1f2937;color:#e8edf5;font:inherit';
    b.onclick = onClick; return b;
  };
  const note = document.createElement('span'); note.setAttribute('role', 'status'); note.style.color = '#a7f3a0';
  const fallback = document.createElement('textarea');
  fallback.readOnly = true; fallback.hidden = true;
  fallback.setAttribute('aria-label', 'Full debug log — select all and copy');
  fallback.style.cssText = 'width:100%;height:120px;margin-bottom:6px;font:inherit;background:#0b0f17;color:#e8edf5';
  const tail = document.createElement('pre');
  tail.style.cssText = 'margin:0;max-height:38vh;overflow:auto;white-space:pre-wrap;word-break:break-word';

  const flash = (text: string) => { note.textContent = text; setTimeout(() => { if (note.textContent === text) note.textContent = ''; }, 2500); };
  const copy = button('Copy', () => {
    const report = recorder.report();
    const done = () => { fallback.hidden = true; flash('Copied — paste it into the chat'); };
    const manual = () => { fallback.value = report; fallback.hidden = false; fallback.focus(); fallback.select(); flash('Select all + copy below'); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(report).then(done, manual); else manual();
  });
  const download = button('Download', () => recorder.download());
  const clear = button('Clear', () => { recorder.clear(); recorder.record('system.log-cleared', {}, now()); render(); flash('Cleared'); });
  const close = button('×', () => { panel.hidden = true; pill.hidden = false; });
  close.setAttribute('aria-label', 'Minimise debug log');
  head.append(copy, download, clear, close, note, live);
  panel.append(head, fallback, tail);
  root.append(pill, panel);
  pill.onclick = () => { pill.hidden = true; panel.hidden = false; render(); };
  document.body.append(root);

  let origin: number | null = null;
  const render = () => {
    const controller = currentWalk();
    const m = controller?.metrics ?? null;
    const motion = (controller ? recorder.currentContext() : null) ?? {};
    pill.textContent = controller
      ? `LOG ${recorder.size} · ${String(motion.motion ?? '—')}${m ? ` · ${m.alongMeters.toFixed(1)}m` : ''}`
      : `LOG ${recorder.size}`;
    if (panel.hidden) return;
    const ar = latestArMetrics();
    live.textContent = (controller
      ? `${controller.status}\nmotion=${String(motion.motion)} steps=${String(motion.walkedSteps ?? '—')} stride=${Number(motion.strideMeters ?? 0).toFixed(2)}m` +
        (m ? ` along=${m.alongMeters.toFixed(1)}/${(m.alongMeters + m.remainingMeters).toFixed(1)}m walked=${m.physicalMeters.toFixed(1)}m` : '')
      : 'App log (no walk running)') +
      (ar
        ? `\nAR ${String(ar.fps)}fps p95=${String(ar.frameP95Ms)}ms tracking=${String(ar.trackingStatus)} ` +
          `aligned=${String(ar.aligned)} rev=${String(ar.anchorRevision)} arrows=${String(ar.visibleArrows)}/${String(ar.arrowCount)} ` +
          `move=${String(ar.arrowMaxMoveMm)}mm yaw=${String(ar.arrowMaxYawDeg)}° tilt=${String(ar.arrowMaxTiltDeg ?? '—')}°` +
          `\nocclusion=${String(ar.occlusionStatus ?? '—')}` +
          (ar.occlusionStatus === 'running'
            ? ` ${String(ar.occlusionDelegate)} ${String(ar.occlusionInferMs)}ms ${String(ar.occlusionMasksPerSec)}/s ` +
              `cover=${Math.round(Number(ar.occlusionCoverage ?? 0) * 100)}% seen=${String(ar.occlusionSeen ?? 'none')}`
            : ar.occlusionError ? ` (${String(ar.occlusionError)})` : '')
        : '\nAR —');
    const events = recorder.latest(TAIL_LINES);
    origin ??= events[0]?.at ?? null;
    const atBottom = tail.scrollTop + tail.clientHeight >= tail.scrollHeight - 4;
    tail.textContent = events.map(e => PhysicalWalkRecorder.line(e, origin ?? e.at)).join('\n');
    if (atBottom) tail.scrollTop = tail.scrollHeight;
  };

  let lastStatus = '';
  const timer = setInterval(() => {
    const status = currentWalk()?.status;
    if (status != null && status !== lastStatus) {
      lastStatus = status;
      recorder.record('status.change', { status: lastStatus.slice(0, 200) }, now());
    }
    render();
  }, 500);
  render();

  return () => {
    clearInterval(timer);
    for (const cleanup of cleanups.reverse()) cleanup();
    root.remove();
  };
}
