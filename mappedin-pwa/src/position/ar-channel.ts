import type { RoutePayload } from '../types';
import type { NavigationProgressSnapshot } from './types';
import { deriveGuidance, type NavigationGuidance } from '../routing/navigation-guidance';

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
  private refusedHellos = 0;

  constructor(private readonly deps: ArChannelDeps) {}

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
    if (!frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== frameOrigin(frame)) {
      this.refusedHellos++;
      return;
    }
    const target = event.source as Window;
    const protocols = Array.isArray(data.protocols) ? data.protocols : [];
    if (!protocols.includes(AR_PROTOCOL_VERSION)) {
      this.refusedHellos++;
      target.postMessage({ type: 'fplaces_ar_connect_refused', protocol: AR_PROTOCOL_VERSION, reason: 'unsupported-protocol' }, event.origin);
      this.deps.log?.('AR channel refused: protocol mismatch', { offered: protocols.join(',') });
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
    this.deps.log?.('AR channel connected', { sessionId: this.sessionId });
  }

  private handlePortMessage(data: unknown): void {
    const message = data as Partial<ArEnvelope> | null;
    if (!message || message.v !== AR_PROTOCOL_VERSION || message.sessionId !== this.sessionId) return;
    if (message.kind === 'ready') {
      this.ready = true;
      this.sendSnapshot();
    }
  }

  close(): void {
    try { this.port?.close(); } catch { /* already closed */ }
    this.port = null;
    this.ready = false;
  }

  /** New or updated route. A route with a different id/version restarts progress. */
  publishRoute(routePayload: Record<string, unknown>): void {
    const route = routePayload as ArRouteRecord;
    if (!route || !Array.isArray(route.pathCoordinates)) return;
    const changed = !this.route || this.route.routeId !== route.routeId || this.route.routeVersion !== route.routeVersion;
    const { navigationProgress: _ignored, ...rest } = route as Record<string, unknown>;
    this.route = rest as ArRouteRecord;
    if (changed) this.progress = null;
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
    this.port.postMessage(envelope);
    this.sentByKind[kind] = (this.sentByKind[kind] ?? 0) + 1;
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
