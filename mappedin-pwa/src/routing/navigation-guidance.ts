import type { NavigationProgressSnapshot } from '../position/types';
import type { RoutePayload, RouteStep } from '../types';
import { coordinateTransformationService as geometry } from './coordinate-transformation-service';
import { estimateLiveWalkSeconds } from './route-progress';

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

export interface NavigationGuidance extends GuidanceStep {
  stepIndex: number;
  stepCount: number;
  /** Metres from the committed position to the next step, or to the destination on the last step. */
  distanceToNextMeters: number | null;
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
}

/** Each step begins where the previous steps' distances end (same rule AR used before this contract). */
export function placeSteps(steps: readonly RouteStep[]): PlacedStep[] {
  let cumulative = 0;
  return steps.map((step) => {
    const alongMeters = cumulative;
    const length = Number(step.distanceMeters);
    if (Number.isFinite(length) && length > 0) cumulative += length;
    return { step, alongMeters };
  });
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

/** Current step, next step and distances from committed 2D progress. */
export function deriveGuidance(input: GuidanceInput): NavigationGuidance {
  const { route, progress } = input;
  const total = route.pathCoordinates.length ? geometry.totalPathLengthMeters(route.pathCoordinates) : 0;
  const along = Math.max(0, Math.min(total || Infinity, Number(progress.alongPathMeters) || 0));
  const remaining = progress.routeRemainingMeters != null && Number.isFinite(progress.routeRemainingMeters)
    ? Math.max(0, progress.routeRemainingMeters)
    : total > 0 ? Math.max(0, total - along) : null;
  const arrived = progress.routeSimulationComplete === true;
  const placed = placeSteps(route.maneuvers ?? []);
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
      instruction: `You have arrived at ${name}`, distanceToNextMeters: 0, next: null };
  }
  if (!placed.length) {
    return { ...base, stepIndex: 0, label: 'Follow route', symbol: 'straight', instruction: 'Follow the route',
      distanceToNextMeters: remaining, next: null };
  }

  let index = 0;
  for (let i = 0; i < placed.length; i++) {
    if (placed[i].alongMeters <= along) index = i;
    else break;
  }
  const next = placed[index + 1] ?? null;
  return {
    ...base,
    ...describeStep(placed[index].step),
    stepIndex: index,
    distanceToNextMeters: next ? Math.max(0, next.alongMeters - along) : remaining,
    next: next ? describeStep(next.step) : null,
  };
}
