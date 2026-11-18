import type { FplacesPositionFrame, PositionSourceType, LiveMotionDecision, NavigationArrivalEvidence } from '../types';
import type { RoutePayload } from '../../types';
import { LiveMovementPolicy, type MovementCheckpoint } from '../domain/live-movement';
import { LiveArrivalPolicy, type ArrivalCheckpoint } from '../domain/live-arrival';

const RING_MAX = 50;
const HZ_WINDOW_MS = 3_000;

const NAVIGATION_MAX = 512;
export interface NavigationDiagnostic {
  route: RoutePayload;
  raw: FplacesPositionFrame | null;
  projected: FplacesPositionFrame | null;
  observedAt: number; observationAgeMs: number | null;
  projectedAlong: number; crossTrackMeters: number; totalMeters: number;
  progressBefore: number; progressAfter: number; remaining: number;
  movement: LiveMotionDecision; arrival: NavigationArrivalEvidence;
  movementBefore: MovementCheckpoint | null; arrivalBefore: ArrivalCheckpoint | null;
  displayAlong?: number | null;
}

export interface TelemetryFrameMeta {
  bleUuid?: string;
  bleMajor?: number;
  bleMinor?: number;
  bleRssi?: number;
  provider?: string;
}

export interface TelemetryRingEntry {
  frame: FplacesPositionFrame;
  meta?: TelemetryFrameMeta;
  recordedAt: number;
}

export interface BleHierarchyEntry {
  uuid: string;
  major?: number;
  minor?: number;
  rssi: number;
  key: string;
}

export interface FloorFilterTelemetry {
  accepted: boolean;
  reason?: string;
  iaLevel?: number;
  expectedFloorId?: string | null;
  mappedinFloorId?: string;
  at: number;
}

export interface OrchestratorTelemetry {
  committedFloorId: string | null;
  candidateFloorId: string | null;
  framesHeld: number;
  framesRequired: number;
  progressPct: number;
}

export interface TelemetrySnapshot {
  navigation: Omit<NavigationDiagnostic, 'route'> | null;
  activeSource: PositionSourceType | 'none';
  streamHzBySource: Record<string, number>;
  lastFrame: TelemetryRingEntry | null;
  recentFrames: TelemetryRingEntry[];
  bleHierarchy: BleHierarchyEntry[];
  floorFilter: FloorFilterTelemetry | null;
  orchestrator: OrchestratorTelemetry | null;
}

type TelemetryListener = (snapshot: TelemetrySnapshot) => void;

class PositionTelemetryLogger {
  private navigation: Omit<NavigationDiagnostic, 'route'> | null = null;
  private recording = false;
  private readonly navigationEvents: Array<{type:string;observedAt:number;data:Record<string,unknown>}> = [];
  private readonly navigationRing: Array<Omit<NavigationDiagnostic, 'route'> & {routeKey:string}> = [];
  private readonly navigationRoutes = new Map<string, RoutePayload>();
  get navigationRecording(): boolean { return this.recording; }
  setNavigationRecording(enabled: boolean): void {
    this.recording = enabled; this.navigationRing.length = 0; this.navigationRoutes.clear(); this.navigationEvents.length = 0;
  }
  recordNavigation(input: NavigationDiagnostic): void {
    const {route,...entry} = input; this.navigation = entry;
    if (this.recording) {
      const routeKey = `${route.routeId}|${route.routeVersion}`;
      if (!this.navigationRoutes.has(routeKey)) {
        if (this.navigationRoutes.size >= 4) {
          const old = this.navigationRoutes.keys().next().value!; this.navigationRoutes.delete(old);
          for (let i=this.navigationRing.length-1;i>=0;i--) if (this.navigationRing[i].routeKey===old) this.navigationRing.splice(i,1);
        }
        this.navigationRoutes.set(routeKey,structuredClone(route));
      }
      this.navigationRing.push(structuredClone({...entry,routeKey}));
      if (this.navigationRing.length>NAVIGATION_MAX) this.navigationRing.shift();
    }
    this.notify();
  }
  recordControl(type: string, data: Record<string,unknown>): void {
    if (!this.recording) return;
    this.navigationEvents.push({type,observedAt:Date.now(),data:structuredClone(data)});
    if (this.navigationEvents.length>64) this.navigationEvents.shift();
  }
  recordNavigationDisplay(along: number | null): void {
    if (this.navigation) this.navigation.displayAlong = along;
    const last = this.navigationRing.at(-1);
    if (this.recording && last) last.displayAlong = along;
  }
  exportNavigation(): string {
    return JSON.stringify({schemaVersion:1,policyVersion:1,routes:Object.fromEntries(this.navigationRoutes),records:this.navigationRing,events:this.navigationEvents},null,2);
  }
  replayNavigation(capture: string): unknown[] {
    const data = JSON.parse(capture) as {schemaVersion:number;policyVersion:number;routes:Record<string,RoutePayload>;records:Array<Omit<NavigationDiagnostic,'route'> & {routeKey:string}>};
    if (data.schemaVersion!==1 || data.policyVersion!==1 || data.records.length>NAVIGATION_MAX) throw new Error('Unsupported navigation capture');
    return data.records.map(record=>{
      const route=data.routes[record.routeKey];
      if (!route || !record.movementBefore || !record.arrivalBefore) throw new Error('Missing replay checkpoint');
      const motion = new LiveMovementPolicy(), arrival = new LiveArrivalPolicy();
      motion.restore(record.movementBefore); arrival.restore(record.arrivalBefore);
      const movement=motion.observe(record.raw,record.projectedAlong,record.crossTrackMeters,record.observedAt,record.totalMeters);
      const arrivalDecision=arrival.observe(route,record.raw,movement.acceptedAlongMeters,record.crossTrackMeters,record.observedAt);
      return {movement,arrival:arrivalDecision,matches:JSON.stringify(movement)===JSON.stringify(record.movement) && JSON.stringify(arrivalDecision)===JSON.stringify(record.arrival)};
    });
  }

  private readonly ring: TelemetryRingEntry[] = [];
  private readonly tickTimestamps = new Map<string, number[]>();
  private bleHierarchy: BleHierarchyEntry[] = [];
  private floorFilter: FloorFilterTelemetry | null = null;
  private orchestrator: OrchestratorTelemetry | null = null;
  private activeSource: PositionSourceType | 'none' = 'none';
  private readonly listeners = new Set<TelemetryListener>();

  setActiveSource(source: PositionSourceType | 'none'): void {
    this.activeSource = source;
    this.notify();
  }

  recordFrame(frame: FplacesPositionFrame, meta?: TelemetryFrameMeta): void {
    const entry: TelemetryRingEntry = {
      frame: { ...frame, timestamp: frame.timestamp ?? Date.now() },
      meta,
      recordedAt: performance.now(),
    };

    this.ring.push(entry);
    if (this.ring.length > RING_MAX) {
      this.ring.shift();
    }

    this.notify();
  }

  recordStreamTick(source: PositionSourceType | string): void {
    const now = performance.now();
    const key = String(source);
    const stamps = this.tickTimestamps.get(key) ?? [];
    stamps.push(now);

    const cutoff = now - HZ_WINDOW_MS;
    while (stamps.length && stamps[0] < cutoff) {
      stamps.shift();
    }

    this.tickTimestamps.set(key, stamps);
    this.notify();
  }

  recordBleHierarchy(readings: BleHierarchyEntry[]): void {
    this.bleHierarchy = [...readings]
      .sort((a, b) => b.rssi - a.rssi)
      .slice(0, 8);
    this.notify();
  }

  recordFloorFilter(verdict: Omit<FloorFilterTelemetry, 'at'>): void {
    this.floorFilter = { ...verdict, at: performance.now() };
    this.notify();
  }

  setOrchestratorState(state: OrchestratorTelemetry): void {
    this.orchestrator = state;
    this.notify();
  }

  getSnapshot(): TelemetrySnapshot {
    const streamHzBySource: Record<string, number> = {};
    for (const [source, stamps] of this.tickTimestamps) {
      const spanMs =
        stamps.length >= 2 ? stamps[stamps.length - 1] - stamps[0] : HZ_WINDOW_MS;
      const hz = spanMs > 0 ? ((stamps.length - 1) / spanMs) * 1000 : stamps.length / (HZ_WINDOW_MS / 1000);
      streamHzBySource[source] = Math.round(hz * 10) / 10;
    }

    return {
      navigation: this.navigation,
      activeSource: this.activeSource,
      streamHzBySource,
      lastFrame: this.ring.length ? this.ring[this.ring.length - 1] : null,
      recentFrames: [...this.ring].reverse().slice(0, 8),
      bleHierarchy: [...this.bleHierarchy],
      floorFilter: this.floorFilter,
      orchestrator: this.orchestrator,
    };
  }

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}

export const positionTelemetry = new PositionTelemetryLogger();
