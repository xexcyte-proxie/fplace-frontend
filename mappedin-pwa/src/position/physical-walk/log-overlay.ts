import { PhysicalWalkRecorder } from './recorder';
import type { PhysicalWalkNavigation } from './navigation';
import { installArRelay, type ArMetrics } from './ar-relay';
import { arChannel } from '../ar-channel';

/**
 * Hidden for now (kept for future debugging): set VITE_PHYSICAL_WALK_LOG_OVERLAY=1 to show
 * the LOG pill again during Physical Walk.
 */
export function walkLogOverlayEnabled(): boolean {
  return import.meta.env.VITE_PHYSICAL_WALK_LOG_OVERLAY === '1' &&
    typeof window !== 'undefined' && typeof document !== 'undefined' && typeof document.createElement === 'function';
}

const TAIL_LINES = 40;

/**
 * Small floating debug log: a pill that expands to a live tail with Copy / Download / Clear.
 * Also captures system-level events (errors, console warnings, visibility, network, status
 * changes) into the same recorder so one copied report covers the whole session.
 */
export function mountWalkLogOverlay(controller: PhysicalWalkNavigation): () => void {
  const recorder = controller.recorder;
  const now = () => Date.now();
  const cleanups: Array<() => void> = [];

  // ---- System capture -------------------------------------------------------
  const trim = (value: unknown) => String(value instanceof Error ? `${value.name}: ${value.message}` : value).slice(0, 300);
  const onError = (event: ErrorEvent) => recorder.record('system.error', {
    message: trim(event.error ?? event.message), errorSource: String(event.filename ?? '').split('/').pop() ?? '', line: event.lineno, column: event.colno }, now());
  const onRejection = (event: PromiseRejectionEvent) => recorder.record('system.unhandled-rejection', { message: trim(event.reason) }, now());
  const onVisibility = () => recorder.record('system.visibility', { visibility: document.visibilityState }, now());
  const onOnline = () => recorder.record('system.network', { online: navigator.onLine }, now());
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOnline);
  cleanups.push(() => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOnline);
  });
  for (const level of ['warn', 'error'] as const) {
    const original = console[level];
    let inside = false;
    console[level] = (...args: unknown[]) => {
      if (!inside) {
        inside = true;
        try { recorder.record(`console.${level}`, { level, message: args.map(trim).join(' ').slice(0, 300) }, now()); } finally { inside = false; }
      }
      original.apply(console, args);
    };
    cleanups.push(() => { console[level] = original; });
  }
  let arMetrics: ArMetrics | null = null;
  let arMetricsAt = 0;
  cleanups.push(installArRelay(recorder, (metrics) => { arMetrics = metrics; arMetricsAt = Date.now(); }));
  arChannel.setLogger((message, detail) => recorder.record('ar.channel', { side: 'parent', message, ...detail }, now()));
  cleanups.push(() => arChannel.setLogger(null));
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
    const m = controller.metrics;
    const motion = recorder.currentContext() ?? {};
    pill.textContent = `LOG ${recorder.size} · ${String(motion.motion ?? '—')}${m ? ` · ${m.alongMeters.toFixed(1)}m` : ''}`;
    if (panel.hidden) return;
    live.textContent = `${controller.status}\nmotion=${String(motion.motion)} steps=${String(motion.walkedSteps ?? '—')} stride=${Number(motion.strideMeters ?? 0).toFixed(2)}m` +
      (m ? ` along=${m.alongMeters.toFixed(1)}/${(m.alongMeters + m.remainingMeters).toFixed(1)}m walked=${m.physicalMeters.toFixed(1)}m` : '') +
      (arMetrics && Date.now() - arMetricsAt < 3000
        ? `\nAR ${String(arMetrics.fps)}fps p95=${String(arMetrics.frameP95Ms)}ms tracking=${String(arMetrics.trackingStatus)} ` +
          `aligned=${String(arMetrics.aligned)} rev=${String(arMetrics.anchorRevision)} arrows=${String(arMetrics.visibleArrows)}/${String(arMetrics.arrowCount)} ` +
          `move=${String(arMetrics.arrowMaxMoveMm)}mm yaw=${String(arMetrics.arrowMaxYawDeg)}°`
        : '\nAR —');
    const events = recorder.latest(TAIL_LINES);
    origin ??= events[0]?.at ?? null;
    const atBottom = tail.scrollTop + tail.clientHeight >= tail.scrollHeight - 4;
    tail.textContent = events.map(e => PhysicalWalkRecorder.line(e, origin ?? e.at)).join('\n');
    if (atBottom) tail.scrollTop = tail.scrollHeight;
  };

  let lastStatus = '';
  const timer = setInterval(() => {
    if (controller.status !== lastStatus) {
      lastStatus = controller.status;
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
