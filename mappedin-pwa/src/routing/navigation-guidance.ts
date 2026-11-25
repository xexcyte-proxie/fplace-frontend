import type { NavigationProgressSnapshot } from '../position/types';
import type { RouteCoordinate, RoutePayload, RouteStep } from '../types';
import { coordinateTransformationService as geometry } from './coordinate-transformation-service';
import { estimateLiveWalkSeconds } from './route-progress';
import { bearingDegrees, segmentHorizontalMeters } from '../utils/geo-math';

/**
 * Finished turn-by-turn guidance produced by the 2D layer. AR only displays this.
 * Pure: derived from the route and the committed 2D progress; no sensors, no DOM.
 */
export type GuidanceSymbol =
  | 'straight'
  | 'turn_left'
  | 'turn_right'
  | 'turn_slight_left'
  | 'turn_slight_right'
  | 'u_turn_right'
  | 'flag';

export interface GuidanceStep {
  /** Short action label, e.g. "Turn left". */
  label: string;
  symbol: GuidanceSymbol;
  /** Full instruction text from the routing engine. */
  instruction: string;
}

/** What to show right now: the action to take at the user's position, plus context. */
export interface GuidanceBanner {
  label: string;
  symbol: GuidanceSymbol;
  /** e.g. "in 6 m", "Now", "Turn left in 16 m", "12 m to Cafe". */
  detail: string;
}

/** Announce the next manoeuvre this far ahead; before that the instruction is to head straight (estimate). */
export const ANNOUNCE_AHEAD_M = 10;
/** Within this distance the manoeuvre is due now (estimate). */
export const MANOEUVRE_NOW_M = 1.5;

export interface NavigationGuidance extends GuidanceStep {
  /** The instruction for the user's current position (2D decides; AR displays). */
  banner: GuidanceBanner;
  stepIndex: number;
  stepCount: number;
  /** Metres from the committed position to the next step, or to the destination on the last step. */
  distanceToNextMeters: number | null;
  /** Metres walked since the current step began (null when there is no step). */
  sinceStepMeters: number | null;
  next: GuidanceStep | null;
  remainingMeters: number | null;
  etaSeconds: number | null;
  /** Latched by the 2D layer; AR never decides arrival. */
  arrived: boolean;
  positionReliable: boolean;
  offRoute: boolean;
  destinationName: string | null;
}

export interface PlacedStep {
  step: RouteStep;
  /** Where the step begins, in metres along the route. */
  alongMeters: number;
  /** Measured bend of the route at the step (degrees, signed), when it can be measured. */
  turnDegrees: number | null;
  /** True when the route does not actually turn here, so the step is shown as "Go straight". */
  minor: boolean;
}

/** Turns gentler than this (measured on the route itself) are not announced as turns. */
export const MIN_TURN_DEGREES = 20;
const TURN_WINDOW_M = 4;
const MIN_ARM_M = 1;

function cumulativeLengths(path: readonly RouteCoordinate[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + segmentHorizontalMeters(path[i - 1], path[i]));
  return out;
}

function pointAt(path: readonly RouteCoordinate[], cumulative: number[], meters: number): RouteCoordinate {
  const d = Math.max(0, Math.min(cumulative[cumulative.length - 1], meters));
  let i = 0;
  while (i < path.length - 2 && cumulative[i + 1] < d) i++;
  const length = cumulative[i + 1] - cumulative[i];
  const t = length > 0 ? (d - cumulative[i]) / length : 0;
  return geometry.interpolateCoordinate(path[i], path[i + 1], t);
}

/** Signed bend of the route at `meters` (incoming vs outgoing direction over ~4 m arms). */
function turnAt(path: readonly RouteCoordinate[], cumulative: number[], meters: number): number | null {
  const total = cumulative[cumulative.length - 1];
  const before = Math.max(0, meters - TURN_WINDOW_M);
  const after = Math.min(total, meters + TURN_WINDOW_M);
  if (meters - before < MIN_ARM_M || after - meters < MIN_ARM_M) return null;
  const a = pointAt(path, cumulative, before), m = pointAt(path, cumulative, meters), b = pointAt(path, cumulative, after);
  const delta = bearingDegrees(m, b) - bearingDegrees(a, m);
  return ((delta + 540) % 360) - 180;
}

function isConnection(step: RouteStep): boolean {
  const type = (step.actionType ?? '').toLowerCase();
  return type.includes('connection') || /elevator|escalat|stair|ramp|floor|level/i.test(step.instruction ?? '');
}

function isEndpoint(step: RouteStep): boolean {
  const key = String(step.actionType ?? '');
  return key === 'Departure' || key === 'Arrival';
}

/**
 * Where each step begins along the route. Uses the routing engine's coordinate for the
 * step when present (projected onto the route), else where the previous steps' distances
 * end. Positions never go backwards.
 */
export function placeSteps(steps: readonly RouteStep[], path: readonly RouteCoordinate[] = []): PlacedStep[] {
  const cumulative = path.length >= 2 ? cumulativeLengths(path) : null;
  const total = cumulative ? cumulative[cumulative.length - 1] : 0;
  let summed = 0;
  let previous = 0;
  return steps.map((step) => {
    let along = summed;
    if (cumulative && Number.isFinite(step.latitude) && Number.isFinite(step.longitude)) {
      // No continuity hint: the coordinate is exact, and order is enforced below.
      const snap = geometry.snapToRoute(path as RouteCoordinate[], step.latitude!, step.longitude!, { floorId: step.floorId });
      if (snap && Number.isFinite(snap.distanceAlongPathMeters)) along = snap.distanceAlongPathMeters;
    }
    along = Math.max(previous, cumulative ? Math.min(total, along) : along);
    previous = along;
    const length = Number(step.distanceMeters);
    summed = Math.max(summed, along) + (Number.isFinite(length) && length > 0 ? length : 0);
    const turnDegrees = cumulative ? turnAt(path, cumulative, along) : null;
    // A bend that cannot be measured sits within a metre of the start or end of the route:
    // it is part of departing or arriving, not a turn to announce.
    const minor = !isEndpoint(step) && !isConnection(step) && cumulative != null &&
      (turnDegrees == null || Math.abs(turnDegrees) < MIN_TURN_DEGREES);
    return { step, alongMeters: along, turnDegrees, minor };
  });
}

/** Compact one-line summary for the diagnostic log. */
export function describePlacement(placed: readonly PlacedStep[]): string {
  return placed.map((p) => `${p.step.bearing || p.step.actionType || '?'}@${p.alongMeters.toFixed(1)}` +
    `${p.turnDegrees == null ? '' : `(${Math.round(p.turnDegrees)}°)`}${p.minor ? '~' : ''}`).join(' | ').slice(0, 300);
}

const BEARING_ACTIONS: Record<string, Omit<GuidanceStep, 'instruction'>> = {
  Left: { label: 'Turn left', symbol: 'turn_left' },
  Right: { label: 'Turn right', symbol: 'turn_right' },
  SlightLeft: { label: 'Slight left', symbol: 'turn_slight_left' },
  SlightRight: { label: 'Slight right', symbol: 'turn_slight_right' },
  Straight: { label: 'Go straight', symbol: 'straight' },
  Turn: { label: 'Turn around', symbol: 'u_turn_right' },
  Departure: { label: 'Head out', symbol: 'straight' },
  Arrival: { label: 'Arrive', symbol: 'flag' },
};

/** Action label and icon for one step. "Slight" is matched before plain left/right. */
export function describeStep(step: RouteStep): GuidanceStep {
  const instruction = (step.instruction ?? '').trim();
  const key = String(step.bearing || step.actionType || '');
  const known = BEARING_ACTIONS[key];
  if (known) return { ...known, instruction };
  const text = instruction.toLowerCase();
  const pick = (label: string, symbol: GuidanceSymbol): GuidanceStep => ({ label, symbol, instruction });
  if (text.includes('slight right')) return pick('Slight right', 'turn_slight_right');
  if (text.includes('slight left')) return pick('Slight left', 'turn_slight_left');
  if (text.includes('turn around') || text.includes('u-turn')) return pick('Turn around', 'u_turn_right');
  if (text.includes('right')) return pick('Turn right', 'turn_right');
  if (text.includes('left')) return pick('Turn left', 'turn_left');
  if (text.includes('arriv')) return pick('Arrive', 'flag');
  if (text.includes('straight') || text.includes('continue')) return pick('Go straight', 'straight');
  const short = instruction.split('(')[0].trim();
  return pick(short ? short.slice(0, 36) : 'Follow route', 'straight');
}

export interface GuidanceInput {
  route: Pick<RoutePayload, 'pathCoordinates' | 'maneuvers' | 'destinationName' | 'durationSeconds'>;
  progress: Pick<NavigationProgressSnapshot, 'alongPathMeters' | 'routeRemainingMeters' | 'routeSimulationComplete' | 'positionReliable'>;
  /** Distance from the route, when the 2D layer measures it. */
  offRouteMeters?: number | null;
  offRouteThresholdMeters?: number;
}

function metres(value: number): number {
  return Math.max(0, Math.round(value));
}

/**
 * What to do now. Far from the next manoeuvre: "Head straight" (with the upcoming
 * manoeuvre as context). Within ANNOUNCE_AHEAD_M: the manoeuvre "in N m". Within
 * MANOEUVRE_NOW_M: the manoeuvre "Now". After it, the next step takes over.
 */
export function bannerFor(next: GuidanceStep | null, distanceToNext: number | null,
  destinationName: string, remaining: number | null): GuidanceBanner {
  if (!next || distanceToNext == null || !Number.isFinite(distanceToNext)) {
    return { label: 'Head straight', symbol: 'straight',
      detail: remaining != null && Number.isFinite(remaining) ? `${metres(remaining)} m to ${destinationName}` : 'Follow the route' };
  }
  const arriving = next.symbol === 'flag';
  const action = arriving ? `Arrive at ${destinationName}` : next.label;
  if (distanceToNext <= MANOEUVRE_NOW_M) return { label: action, symbol: next.symbol, detail: 'Now' };
  if (distanceToNext <= ANNOUNCE_AHEAD_M) return { label: action, symbol: next.symbol, detail: `in ${metres(distanceToNext)} m` };
  return { label: 'Head straight', symbol: 'straight',
    detail: arriving ? `${metres(distanceToNext)} m to ${destinationName}` : `${next.label} in ${metres(distanceToNext)} m` };
}

/** Current step, next step and distances from committed 2D progress. */
export function deriveGuidance(input: GuidanceInput): NavigationGuidance {
  const { route, progress } = input;
  const total = route.pathCoordinates.length ? geometry.totalPathLengthMeters(route.pathCoordinates) : 0;
  const along = Math.max(0, Math.min(total || Infinity, Number(progress.alongPathMeters) || 0));
  const remaining = progress.routeRemainingMeters != null && Number.isFinite(progress.routeRemainingMeters)
    ? Math.max(0, progress.routeRemainingMeters)
    : total > 0 ? Math.max(0, total - along) : null;
  const arrived = progress.routeSimulationComplete === true;
  const placed = placeSteps(route.maneuvers ?? [], route.pathCoordinates);
  const offRoute = input.offRouteMeters != null && Number.isFinite(input.offRouteMeters) &&
    input.offRouteMeters > (input.offRouteThresholdMeters ?? 30);
  const base = {
    stepCount: placed.length,
    remainingMeters: arrived ? 0 : remaining,
    etaSeconds: arrived ? 0 : estimateLiveWalkSeconds({ remainingMeters: remaining, totalPathMeters: total, routeDurationSeconds: route.durationSeconds ?? null }),
    arrived,
    positionReliable: progress.positionReliable !== false,
    offRoute,
    destinationName: route.destinationName ?? null,
  };

  if (arrived) {
    const name = route.destinationName || 'destination';
    return { ...base, stepIndex: Math.max(0, placed.length - 1), label: `Arrived at ${name}`, symbol: 'flag',
      banner: { label: `Arrived at ${name}`, symbol: 'flag', detail: 'You have reached your destination' },
      instruction: `You have arrived at ${name}`, distanceToNextMeters: 0, sinceStepMeters: null, next: null };
  }
  if (!placed.length) {
    return { ...base, stepIndex: 0, label: 'Follow route', symbol: 'straight', instruction: 'Follow the route',
      banner: bannerFor(null, null, route.destinationName || 'destination', remaining),
      distanceToNextMeters: remaining, sinceStepMeters: null, next: null };
  }

  let index = 0;
  for (let i = 0; i < placed.length; i++) {
    if (placed[i].alongMeters <= along) index = i;
    else break;
  }
  // The next step worth announcing: steps where the route does not actually turn are skipped.
  const next = placed.slice(index + 1).find((p) => !p.minor) ?? null;
  const current = placed[index];
  const nextStep = next ? describeStep(next.step) : null;
  const distanceToNextMeters = next ? Math.max(0, next.alongMeters - along) : remaining;
  return {
    ...base,
    ...(current.minor ? { label: 'Go straight', symbol: 'straight' as const, instruction: current.step.instruction ?? '' } : describeStep(current.step)),
    stepIndex: index,
    sinceStepMeters: Math.max(0, along - current.alongMeters),
    distanceToNextMeters,
    next: nextStep,
    banner: bannerFor(nextStep, next ? distanceToNextMeters : null, route.destinationName || 'destination', remaining),
  };
}
