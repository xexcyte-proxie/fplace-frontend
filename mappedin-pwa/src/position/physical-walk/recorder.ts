import { PHYSICAL_WALK_TUNING } from './tuning';
export interface DiagnosticEvent {
  sequence: number; at: number; type: string; data: Record<string, unknown>;
}
/** Only explicitly permitted fields enter storage. Physical latitude/longitude never do. */
const FIELDS = new Set(['navigationAuthority', 'simulationSequence', 'mode', 'buildFingerprint', 'candidateMeters', 'committedMeters', 'routeLength', 'segmentIndex', 'sessionId', 'mapId', 'floorId', 'reason', 'state', 'source',
  'observationTimestamp', 'observationAgeMs', 'acceptedFixTimestamp', 'acceptedAgeMs', 'fixTimestamp', 'accuracy', 'fixAgeMs', 'east', 'north', 'classification',
  'observationFresh', 'positionFresh', 'sensorHealth', 'movementEvidence', 'heading',
  'alpha', 'absolute', 'permission', 'headingAgeMs', 'headingFresh', 'headingActive', 'positionOwner', 'visible', 'modelPresent', 'routeState', 'routeId',
  'sdkFloorId', 'modelFloorId', 'currentFloorId', 'routeVersion', 'qualified', 'writer', 'foreignWriter', 'sdkStatus', 'sdkGpsEnabled', 'sdkOrientationEnabled', 'parallel', 'modelObservable', 'pixelPositionObservable', 'gpsDeliveryGapMs', 'acceptedFixGapMs', 'acceptedDeliveryGapMs', 'frameGapMs', 'acceptedTransformErrorM', 'acceptedToSdkM', 'acceptedToProjectionM', 'interpolatedToSdkM', 'sdkToModelM', 'anchorToRouteStartM', 'decision',
  'originFixTimestamp', 'captureOffsetEast', 'captureOffsetNorth', 'cameraBearing', 'cameraPitch', 'cameraZoom',
  'movementIntervalMs', 'firstMovementDelayMs', 'continuationConfirmed', 'continuationThreshold', 'sampleCount', 'consistentEvidence', 'trajectoryConfirmed', 'candidateEast', 'candidateNorth', 'distanceFromAccepted', 'threshold', 'incrementalThreshold', 'bearing',
  'netMeters', 'residualMeters', 'efficiency', 'evidenceThreshold', 'windowSeconds', 'fittedSpeedMps', 'displayLatitude', 'displayLongitude', 'durationMs', 'renderLatitude', 'renderLongitude',
  'percent', 'alongMeters', 'remainingMeters', 'offRouteMeters', 'physicalMeters', 'speedMps',
  'remainingSeconds', 'elapsedSeconds', 'eta', 'arrived', 'provider', 'venueLatitude', 'venueLongitude', 'decision', 'count',
  // Step gate / realtime stride.
  'motion', 'previousMotion', 'steps', 'walkedSteps', 'strideMeters', 'gpsMeters', 'sample', 'chain', 'intervalMs', 'peakMps2', 'credited',
  'samplesPerSecond', 'maxDynamicMps2', 'windowSteps', 'riseMps2',
  // System events captured by the log overlay.
  'message', 'level', 'status', 'online', 'visibility', 'errorSource', 'line', 'column',
  // AR iframe telemetry (ar.log / ar.metrics).
  'phase', 'detail', 'droppedLogs', 'fps', 'frameP95Ms', 'longFrames', 'trackingStatus', 'trackingReason', 'trackingSettled',
  'needsManual', 'aligned', 'anchorRevision', 'groundKind', 'arrowCount', 'visibleArrows', 'visibilityToggles',
  'arrowMaxMoveMm', 'arrowMaxYawDeg', 'arMode', 'engineVersion',
  // 2D -> AR channel trace (ar.channel).
  'side', 'kind', 'seq', 'error', 'origin', 'expectedOrigin', 'protocol', 'hasRoute', 'hasProgress', 'attempt', 'connected',
  'received', 'lastSeq', 'droppedStale', 'droppedInvalid', 'droppedOtherSession', 'held',
  'label', 'nextLabel', 'stepIndex', 'distanceToNextMeters', 'positionReliable',
  // AR alignment (ar.alignment / ar.metrics).
  'blocker', 'routeBearingDeg', 'rawYawDeg', 'anchorRevision', 'facingDeltaDeg', 'facingRoute', 'arrowsMissing',
  'headingDeg', 'targetBearingDeg', 'floorMethod', 'cameraHeightM', 'recoveredAfterMs', 'jumpM', 'gapMs',
  // AR trail tilt and person-occlusion health (ar.metrics).
  'arrowMaxTiltDeg', 'occlusionStatus', 'occlusionDelegate', 'occlusionError', 'occlusionInferMs', 'occlusionRoundTripMs',
  'occlusionMasksPerSec', 'occlusionCoverage', 'occlusionSeen', 'occlusionIgnored',
  // App-wide diagnostics: state changes, page timing and network.
  'sinceStartMs', 'field', 'value', 'previous', 'name', 'type', 'path', 'method', 'httpStatus',
  'ttfbMs', 'domContentLoadedMs', 'loadMs', 'fcpMs', 'lcpMs', 'transferKb', 'cached', 'initiator',
  'standalone', 'effectiveType', 'downlinkMbps', 'outcome']);
for (const key of [...Object.keys(PHYSICAL_WALK_TUNING.movement), ...Object.keys(PHYSICAL_WALK_TUNING.interpolation)]) FIELDS.add(key);
for (const role of ['raw', 'accepted', 'interpolated', 'sdk', 'model', 'candidate', 'projected', 'anchor', 'routeStart', 'green', 'lastDrawn', 'animationStart', 'callback']) {
  FIELDS.add(`${role}Latitude`); FIELDS.add(`${role}Longitude`);
}
const REPETITIVE = new Set(['orientation.browser-event', 'heading.raw', 'heading.received',
  'heading.filtered', 'heading.published', 'heading.update', 'heading.filter-held',
  'glow.updated', 'glow.inspect-unavailable', 'glow.sdk-status', 'marker.render',
  'position.audit.marker-frame', 'position.audit.sdk-position-event', 'position.audit.sdk-animation-event',
  'position.audit.heading-only-writer', 'position.audit.snapshot']);
export class PhysicalWalkRecorder {
  private events: DiagnosticEvent[] = [];
  private sequence = 0;
  private listeners = new Set<(event: DiagnosticEvent) => void>();
  subscribe(listener: (event: DiagnosticEvent) => void): () => void {
    this.listeners.add(listener); return () => this.listeners.delete(listener);
  }
  private dropped = 0;
  private suppressed = 0;
  private counts: Record<string, number> = {};
  private recent = new Map<string, { at: number; heading?: number; state?: unknown; reason?: unknown }>();
  private context: (() => Record<string, unknown>) | null = null;
  /** Live state (status, metrics, motion) embedded at the top of every report. */
  setContext(provider: (() => Record<string, unknown>) | null): void { this.context = provider; }
  get size(): number { return this.events.length; }
  currentContext(): Record<string, unknown> | null {
    try { return this.context?.() ?? null; } catch { return null; }
  }
  latest(count: number): DiagnosticEvent[] { return this.events.slice(-count); }
  clear(): void { this.events = []; this.counts = {}; this.dropped = 0; this.suppressed = 0; this.recent.clear(); }
  /** Count a high-volume event (for example a fast successful request) without storing it. */
  count(type: string): void { this.counts[type] = (this.counts[type] ?? 0) + 1; }
  constructor(private readonly capacity = 5000) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('Invalid recorder capacity');
  }
  record(type: string, data: Record<string, unknown>, at: number): void {
    this.counts[type] = (this.counts[type] ?? 0) + 1;
    if (REPETITIVE.has(type)) {
      const previous = this.recent.get(type);
      const heading = typeof data.heading === 'number' ? data.heading : undefined;
      const turn = heading != null && previous?.heading != null
        ? Math.abs(((heading - previous.heading + 540) % 360) - 180) >= 10 : false;
      const statusChanged = type === 'glow.sdk-status' && (previous?.state !== data.state || previous?.reason !== data.reason);
      if (previous && at - previous.at < (type.startsWith('position.audit.') && type !== 'position.audit.snapshot' ? 250 : 1000) && !statusChanged && !(turn && at - previous.at >= 100)) {
        this.suppressed++; return;
      }
      this.recent.set(type, { at, heading, state: data.state, reason: data.reason });
    }
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (FIELDS.has(key) && (typeof value === 'number' || typeof value === 'boolean' ||
          value === null || typeof value === 'string')) safe[key] = value;
    }
    const event = { sequence: ++this.sequence, at, type, data: safe };
    this.events.push(event);
    // Diagnostic failures must never change the navigation operation being observed.
    for (const listener of this.listeners) {
      try { listener({ ...event, data: { ...safe } }); } catch { /* Read-only observer unavailable. */ }
    }
    if (this.events.length > this.capacity) {
      // Heading/render chatter must not evict GPS decisions and session transitions.
      // Eviction order: routine AR log lines, then heading/render chatter, then AR metrics.
      // Decisions (GPS, steps, channel, alignment, warnings) are kept longest.
      let lowPriority = this.events.findIndex(event => event.type === 'ar.log' && event.data.level === 'log');
      if (lowPriority < 0) lowPriority = this.events.findIndex(event => REPETITIVE.has(event.type));
      if (lowPriority < 0) lowPriority = this.events.findIndex(event => event.type === 'ar.metrics');
      this.events.splice(lowPriority >= 0 ? lowPriority : 0, 1); this.dropped++;
    }
  }
  report(): string {
    const context = this.currentContext();
    const env = typeof navigator === 'undefined' ? null : {
      userAgent: navigator.userAgent, online: navigator.onLine,
      viewport: typeof window === 'undefined' ? null : `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
      visibility: typeof document === 'undefined' ? null : document.visibilityState,
      motionApi: typeof DeviceMotionEvent !== 'undefined', secureContext: typeof isSecureContext === 'boolean' ? isSecureContext : null,
    };
    const first = this.events[0]?.at;
    // The 15 longest waits in the log: timed operations, plus how long the app sat
    // in a busy state (a field that was true or "loading" before it changed).
    const slowest = this.events
      .filter(event => typeof event.data.durationMs === 'number'
        && (event.type !== 'app.state' || event.data.previous === true || event.data.previous === 'loading'))
      .sort((a, b) => (b.data.durationMs as number) - (a.data.durationMs as number))
      .slice(0, 15)
      .map(event => ({ type: event.type, durationMs: event.data.durationMs, field: event.data.field,
        path: event.data.path, sequence: event.sequence }));
    return JSON.stringify({ schemaVersion: 3, mode: 'physical-faithful', generatedAt: new Date().toISOString(),
      firstEventAt: first == null ? null : new Date(first).toISOString(), environment: env, current: context, slowest,
      privacy: { physicalCoordinates: 'omitted', relativeMovement: 'included' },
      droppedEvents: this.dropped, suppressedRepetitiveEvents: this.suppressed, eventCounts: this.counts, events: this.events }, null, 2);
  }
  /** Compact human-readable line for the on-screen tail. */
  static line(event: DiagnosticEvent, origin = event.at): string {
    const t = ((event.at - origin) / 1000).toFixed(1).padStart(6);
    const data = Object.entries(event.data).slice(0, 6).map(([k, v]) => `${k}=${typeof v === 'number' ? +v.toFixed(2) : v}`).join(' ');
    return `${t}s ${event.type} ${data}`;
  }
  async copy(): Promise<void> { await navigator.clipboard.writeText(this.report()); }
  download(): void {
    const url = URL.createObjectURL(new Blob([this.report()], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'fplaces-diagnostics.json';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
