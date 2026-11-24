import { describe, expect, it } from 'vitest';
import { deriveGuidance, describeStep, placeSteps } from './navigation-guidance';
import { offset } from '../position/physical-walk/transform';
import type { RouteStep } from '../types';
import { coordinateTransformationService as geometry } from './coordinate-transformation-service';

const anchor = { latitude: 0, longitude: 0, floorId: 'g' };
const pt = (east: number, north: number) => ({ ...offset(anchor, { east, north }), floorId: 'g' });
// 30 m east, then 20 m north: 50 m total.
const path = [anchor, pt(30, 0), pt(30, 20)];
const total = geometry.totalPathLengthMeters(path);
const steps: RouteStep[] = [
  { instruction: 'Head east', actionType: 'Departure', distanceMeters: 30 },
  { instruction: 'Turn left', bearing: 'Left', distanceMeters: total - 30 },
  { instruction: 'Arrive at Cafe', actionType: 'Arrival', distanceMeters: 0 },
];
const route = { pathCoordinates: path, maneuvers: steps, destinationName: 'Cafe', durationSeconds: 50 };
const at = (along: number, extra: Record<string, unknown> = {}) =>
  deriveGuidance({ route, progress: { alongPathMeters: along, routeRemainingMeters: null, routeSimulationComplete: false, ...extra } });

describe('2D navigation guidance', () => {
  it('places each step where the previous step distances end', () => {
    const marks = placeSteps(steps).map(s => s.alongMeters);
    expect(marks.slice(0, 2)).toEqual([0, 30]);
    expect(marks[2]).toBeCloseTo(total, 9);
  });

  it('reports the current step, the next step and the distance to it', () => {
    expect(at(0)).toMatchObject({ stepIndex: 0, label: 'Head out', next: { label: 'Turn left', symbol: 'turn_left' } });
    expect(at(12).distanceToNextMeters).toBeCloseTo(18, 6);
    expect(at(29.99).stepIndex).toBe(0);
    expect(at(30)).toMatchObject({ stepIndex: 1, label: 'Turn left', symbol: 'turn_left' });
    expect(at(30).distanceToNextMeters).toBeCloseTo(total - 30, 6);
  });

  it('on the last step, the distance is to the destination', () => {
    const g = at(total);
    expect(g).toMatchObject({ stepIndex: 2, label: 'Arrive', symbol: 'flag', next: null, distanceToNextMeters: 0 });
  });

  it('never declares arrival itself; it reports the 2D arrival latch', () => {
    expect(at(total).arrived).toBe(false);
    expect(at(48, { routeSimulationComplete: true })).toMatchObject({ arrived: true, label: 'Arrived at Cafe', remainingMeters: 0, etaSeconds: 0 });
  });

  it('prefers 2D remaining metres and estimates ETA from route duration', () => {
    const g = at(10, { routeRemainingMeters: 40 });
    expect(g.remainingMeters).toBe(40);
    expect(g.etaSeconds).toBeCloseTo(40, 0); // 50 s for ~50 m
  });

  it('passes through position reliability and off-route', () => {
    expect(at(5, { positionReliable: false }).positionReliable).toBe(false);
    expect(deriveGuidance({ route, progress: { alongPathMeters: 5, routeRemainingMeters: null, routeSimulationComplete: false }, offRouteMeters: 45 }).offRoute).toBe(true);
  });

  it('handles a route with no steps', () => {
    expect(deriveGuidance({ route: { ...route, maneuvers: [] }, progress: { alongPathMeters: 5, routeRemainingMeters: null, routeSimulationComplete: false } }))
      .toMatchObject({ stepCount: 0, label: 'Follow route', next: null });
  });

  it('matches "slight" before plain left/right (fixes the old AR mapping)', () => {
    expect(describeStep({ instruction: 'Bear slight right at the atrium' })).toMatchObject({ label: 'Slight right', symbol: 'turn_slight_right' });
    expect(describeStep({ instruction: 'Slight left toward exit' })).toMatchObject({ label: 'Slight left', symbol: 'turn_slight_left' });
    expect(describeStep({ instruction: 'Turn right' })).toMatchObject({ label: 'Turn right', symbol: 'turn_right' });
    expect(describeStep({ instruction: 'x', bearing: 'SlightRight' })).toMatchObject({ symbol: 'turn_slight_right' });
    expect(describeStep({ instruction: 'Take the elevator to Level 2 (12 m)' })).toMatchObject({ label: 'Take the elevator to Level 2', symbol: 'straight' });
  });
});
