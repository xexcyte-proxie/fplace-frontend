import type { PhysicalWalkRecorder } from './recorder';

/** Latest AR metrics, for the overlay's live line. */
export type ArMetrics = Record<string, unknown>;

const METRIC_KEYS = ['fps', 'frameP95Ms', 'longFrames', 'trackingStatus', 'trackingReason', 'trackingSettled', 'needsManual',
  'aligned', 'anchorRevision', 'groundKind', 'arrowCount', 'visibleArrows', 'visibilityToggles', 'arrowMaxMoveMm',
  'arrowMaxYawDeg', 'arrowMaxTiltDeg', 'arMode', 'alongMeters', 'engineVersion', 'droppedLogs',
  'headingDeg', 'targetBearingDeg', 'facingDeltaDeg', 'facingRoute', 'arrowsMissing', 'blocker',
  'occlusionStatus', 'occlusionDelegate', 'occlusionError', 'occlusionInferMs', 'occlusionRoundTripMs',
  'occlusionMasksPerSec', 'occlusionCoverage', 'occlusionSeen', 'occlusionIgnored'] as const;

/** AR trace messages and the LOG event each one becomes. */
const TRACE_TYPES: Record<string, string> = { fplaces_ar_channel: 'ar.channel', fplaces_ar_alignment: 'ar.alignment' };

function scalar(value: unknown): unknown {
  return typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' || value === null ? value : undefined;
}

/** Record one AR telemetry message. Returns the metrics when it was a metrics message. Pure: no DOM. */
export function recordArMessage(recorder: PhysicalWalkRecorder, data: unknown, now: number): ArMetrics | null {
  if (!data || typeof data !== 'object') return null;
  const message = data as Record<string, unknown>;
  const traceType = typeof message.type === 'string' ? TRACE_TYPES[message.type] : undefined;
  if (traceType) {
    const detail = (message.detail && typeof message.detail === 'object' ? message.detail : {}) as Record<string, unknown>;
    const data: Record<string, unknown> = { side: 'ar', message: scalar(message.message) };
    for (const [key, value] of Object.entries(detail)) { const v = scalar(value); if (v !== undefined) data[key] = v; }
    recorder.record(traceType, data, now);
    return null;
  }
  if (message.type === 'fplaces_ar_log') {
    recorder.record('ar.log', {
      level: scalar(message.level), phase: scalar(message.phase), message: scalar(message.message),
      detail: scalar(message.detail), droppedLogs: scalar(message.droppedLogs),
    }, now);
    return null;
  }
  if (message.type === 'fplaces_ar_metrics' && message.metrics && typeof message.metrics === 'object') {
    const source = message.metrics as Record<string, unknown>;
    const metrics: ArMetrics = {};
    for (const key of METRIC_KEYS) { const v = scalar(source[key]); if (v !== undefined) metrics[key] = v; }
    recorder.record('ar.metrics', metrics, now);
    return metrics;
  }
  return null;
}

function frameOrigin(frame: HTMLIFrameElement): string | null {
  try { return new URL(frame.src || '/ar/', window.location.href).origin; } catch { return null; }
}

/** Accept telemetry only from the AR iframe's own window and origin. */
export function installArRelay(recorder: PhysicalWalkRecorder, onMetrics?: (metrics: ArMetrics) => void,
  findFrame: () => HTMLIFrameElement | null = () => document.querySelector('#ar-frame')): () => void {
  const listener = (event: MessageEvent) => {
    const frame = findFrame();
    if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== frameOrigin(frame)) return;
    const metrics = recordArMessage(recorder, event.data, Date.now());
    if (metrics) onMetrics?.(metrics);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
