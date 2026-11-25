import type { RoutePayload } from '../types';
import type { NavigationProgressSnapshot } from './types';
import { deriveGuidance, describePlacement, placeSteps, type NavigationGuidance } from '../routing/navigation-guidance';

/**
 * Versioned 2D → AR navigation channel (protocol v1).
 *
 * Handshake: the AR page posts `fplaces_ar_hello` {protocols} to its parent. The
 * parent checks the sender is the AR iframe (window and origin), opens a fresh
 * MessageChannel and transfers one port in `fplaces_ar_connect`. All navigation
 * data then flows over that port, which delivers messages in order.
 *
 * Envelope: { v, kind, sessionId, seq, sentAt, routeId, routeVersion, payload }
 *   parent → AR: route | guidance | progress | reset
 *   AR → parent: ready (AR then receives a full snapshot: route, guidance, progress)
 *
 * `seq` increases by one per message within a session; AR drops anything it has
 * already seen. A new hello (AR reloaded) closes the old port and starts a new session.
 */
export const AR_PROTOCOL_VERSION = 1;

export type ParentKind = 'route' | 'guidance' | 'progress' | 'reset';

export interface ArEnvelope<P = unknown> {
  v: number;
  kind: ParentKind | 'ready';
  sessionId: string;
  seq: number;
  sentAt: number;
  routeId: string | null;
  routeVersion: number | null;
  payload: P;
}

/** AR -> parent: aligned camera heading in degrees (0 = north, clockwise), or null. */
export interface ArPose {
  aligned: boolean;
  headingDeg: number | null;
}

export interface ArProgressPayload {
  alongMeters: number;
  floorId: string | null;
  positionReliable: boolean;
}

type ArRouteRecord = Record<string, unknown> & Pick<RoutePayload, 'routeId' | 'routeVersion' | 'pathCoordinates' | 'maneuvers'>;

export interface ArChannelDeps {
  findFrame(): HTMLIFrameElement | null;
  now(): number;
  newSessionId(): string;
  log?(message: string, detail?: Record<string, unknown>): void;
  createChannel?(): MessageChannel;
}

export interface ArChannelStats {
  connected: boolean;
  sessionId: string | null;
  seq: number;
  sentByKind: Record<string, number>;
  refusedHellos: number;
}

export class ArChannel {
  private port: MessagePort | null = null;
  private sessionId: string | null = null;
  private seq = 0;
  private ready = false;
  private route: ArRouteRecord | null = null;
  private progress: NavigationProgressSnapshot | null = null;
  private offRouteMeters: number | null = null;
  private sentByKind: Record<string, number> = {};
  private lastGuidanceKey = '';
  private poseListener: ((pose: ArPose) => void) | null = null;

  /** AR's aligned camera heading (AR -> parent). */
  setPoseListener(listener: ((pose: ArPose) => void) | null): void {
    this.poseListener = listener;
  }
  private refusedHellos = 0;

  constructor(private readonly deps: ArChannelDeps) {}

  /** Diagnostics sink (the LOG overlay). Never affects delivery. */
  setLogger(log: ((message: string, detail?: Record<string, unknown>) => void) | null): void {
    this.deps.log = log ?? undefined;
  }

  private trace(message: string, detail?: Record<string, unknown>): void {
    try { this.deps.log?.(message, detail); } catch { /* diagnostics only */ }
  }

  get stats(): ArChannelStats {
    return { connected: this.ready, sessionId: this.sessionId, seq: this.seq, sentByKind: { ...this.sentByKind }, refusedHellos: this.refusedHellos };
  }

  /** Latest guidance for the current route and progress, if both are known. */
  get guidance(): NavigationGuidance | null {
    if (!this.route || !this.progress) return null;
    return deriveGuidance({
      route: this.route as unknown as RoutePayload,
      progress: this.progress,
      offRouteMeters: this.offRouteMeters,
    });
  }

  install(target: Window = window): () => void {
    const listener = (event: MessageEvent) => this.handleWindowMessage(event);
    target.addEventListener('message', listener);
    return () => {
      target.removeEventListener('message', listener);
      this.close();
    };
  }

  /** Window-level handshake only; navigation data never travels this way. */
  handleWindowMessage(event: MessageEvent): void {
    const data = event.data as { type?: unknown; protocols?: unknown } | null;
    if (!data || data.type !== 'fplaces_ar_hello') return;
    const frame = this.deps.findFrame();
    const expectedOrigin = frame ? frameOrigin(frame) : null;
    if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== expectedOrigin) {
      this.refusedHellos++;
      this.trace('hello ignored', {
        reason: !frame?.contentWindow ? 'no-ar-frame' : event.source !== frame.contentWindow ? 'not-from-ar-frame' : 'origin-mismatch',
        origin: event.origin, expectedOrigin });
      return;
    }
    const target = event.source as Window;
    const protocols = Array.isArray(data.protocols) ? data.protocols : [];
    if (!protocols.includes(AR_PROTOCOL_VERSION)) {
      this.refusedHellos++;
      target.postMessage({ type: 'fplaces_ar_connect_refused', protocol: AR_PROTOCOL_VERSION, reason: 'unsupported-protocol' }, event.origin);
      this.trace('hello refused', { reason: 'unsupported-protocol', protocol: protocols.join(',') });
      return;
    }
    this.close();
    const channel = this.deps.createChannel?.() ?? new MessageChannel();
    this.port = channel.port1;
    this.sessionId = this.deps.newSessionId();
    this.seq = 0;
    this.ready = false;
    this.port.onmessage = (message) => this.handlePortMessage(message.data);
    this.port.start?.();
    target.postMessage({ type: 'fplaces_ar_connect', protocol: AR_PROTOCOL_VERSION, sessionId: this.sessionId }, event.origin, [channel.port2]);
    this.trace('connect sent', { sessionId: this.sessionId, origin: event.origin });
  }

  private handlePortMessage(data: unknown): void {
    const message = data as Partial<ArEnvelope> | null;
    if (!message || message.v !== AR_PROTOCOL_VERSION || message.sessionId !== this.sessionId) return;
    if ((message.kind as string) === 'pose') {
      const payload = message.payload as Partial<ArPose> | undefined;
      const aligned = payload?.aligned === true && Number.isFinite(payload.headingDeg);
      try { this.poseListener?.({ aligned, headingDeg: aligned ? payload!.headingDeg! : null }); } catch { /* listener only */ }
      return;
    }
    if (message.kind === 'ready') {
      this.ready = true;
      this.trace('ready received', { sessionId: this.sessionId, hasRoute: !!this.route, hasProgress: !!this.progress });
      this.sendSnapshot();
    }
  }

  close(): void {
    try { this.port?.close(); } catch { /* already closed */ }
    this.port = null;
    this.ready = false;
    // A closed or replaced AR page no longer owns the heading.
    try { this.poseListener?.({ aligned: false, headingDeg: null }); } catch { /* listener only */ }
  }

  /** New or updated route. A route with a different id/version restarts progress. */
  publishRoute(routePayload: Record<string, unknown>): void {
    const route = routePayload as ArRouteRecord;
    if (!route || !Array.isArray(route.pathCoordinates)) return;
    const changed = !this.route || this.route.routeId !== route.routeId || this.route.routeVersion !== route.routeVersion;
    const { navigationProgress: _ignored, ...rest } = route as Record<string, unknown>;
    // Plain JSON only: a MessagePort must structured-clone everything it sends.
    this.route = JSON.parse(JSON.stringify(rest)) as ArRouteRecord;
    if (changed) {
      this.progress = null;
      this.lastGuidanceKey = '';
      this.trace('route steps', { routeId: this.route.routeId, steps: describePlacement(placeSteps(this.route.maneuvers ?? [], this.route.pathCoordinates)) });
    }
    this.send('route', this.route);
    const embedded = routePayload.navigationProgress as NavigationProgressSnapshot | undefined;
    if (embedded) this.publishProgress(embedded);
    else if (!changed) this.sendGuidanceAndProgress();
  }

  /** Committed 2D progress. Guidance is derived here, in the 2D layer. */
  publishProgress(progress: NavigationProgressSnapshot, options: { offRouteMeters?: number | null } = {}): void {
    if (!progress || !Number.isFinite(progress.alongPathMeters)) return;
    if (this.route && progress.routeId && progress.routeId !== this.route.routeId) return;
    this.progress = { ...progress };
    if (options.offRouteMeters !== undefined) this.offRouteMeters = options.offRouteMeters;
    this.sendGuidanceAndProgress();
  }

  publishReset(): void {
    this.route = null;
    this.progress = null;
    this.offRouteMeters = null;
    this.send('reset', null);
  }

  private sendGuidanceAndProgress(): void {
    const guidance = this.guidance;
    if (!guidance || !this.progress) return;
    const key = `${guidance.stepIndex}|${guidance.label}|${guidance.next?.label ?? ''}|${guidance.arrived}|${guidance.positionReliable}`;
    if (key !== this.lastGuidanceKey) {
      this.lastGuidanceKey = key;
      this.trace('guidance changed', { stepIndex: guidance.stepIndex, label: guidance.label, nextLabel: guidance.next?.label ?? null,
        distanceToNextMeters: guidance.distanceToNextMeters, alongMeters: this.progress.alongPathMeters,
        arrived: guidance.arrived, positionReliable: guidance.positionReliable });
    }
    this.send('guidance', guidance);
    this.send('progress', {
      alongMeters: this.progress.alongPathMeters,
      floorId: this.progress.floorId ?? null,
      positionReliable: this.progress.positionReliable !== false,
    } satisfies ArProgressPayload);
  }

  private sendSnapshot(): void {
    if (!this.route) {
      this.send('reset', null);
      return;
    }
    this.send('route', this.route);
    this.sendGuidanceAndProgress();
  }

  private send(kind: ParentKind, payload: unknown): void {
    if (!this.port || !this.sessionId || !this.ready) return;
    const envelope: ArEnvelope = {
      v: AR_PROTOCOL_VERSION,
      kind,
      sessionId: this.sessionId,
      seq: ++this.seq,
      sentAt: this.deps.now(),
      routeId: (this.route?.routeId as string | undefined) ?? null,
      routeVersion: (this.route?.routeVersion as number | undefined) ?? null,
      payload,
    };
    try {
      this.port.postMessage(envelope);
    } catch (error) {
      this.trace('send failed', { kind, seq: envelope.seq, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
      return;
    }
    this.sentByKind[kind] = (this.sentByKind[kind] ?? 0) + 1;
    if (kind === 'route' || kind === 'reset') this.trace(`${kind} sent`, { kind, seq: envelope.seq, sessionId: this.sessionId });
  }
}

function frameOrigin(frame: HTMLIFrameElement): string | null {
  try { return new URL(frame.src || '/ar/', window.location.href).origin; } catch { return null; }
}

/** App-wide instance, bound to the #ar-frame iframe. */
export const arChannel = new ArChannel({
  findFrame: () => (typeof document === 'undefined' ? null : document.querySelector('#ar-frame')),
  now: () => Date.now(),
  newSessionId: () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `ar-${Date.now()}-${Math.random().toString(36).slice(2)}`),
});
