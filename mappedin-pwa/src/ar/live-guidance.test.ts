import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
const api = createRequire(import.meta.url)('../../../ar-nav/js/live-guidance.js');

// 2D guidance as produced by deriveGuidance(): currently heading out, "Turn right" in 8 m.
const guidance = {
  stepIndex: 0, stepCount: 3, label: 'Head out', symbol: 'straight', instruction: 'Head east',
  distanceToNextMeters: 8, next: { label: 'Turn right', symbol: 'turn_right', instruction: 'Turn right' },
  remainingMeters: 40, etaSeconds: 30, arrived: false, positionReliable: true, offRoute: false, destinationName: 'Gate A',
};
const base = { guidance, destinationName: 'Gate A', alignmentDeltaDeg: 0 };

describe('AR instruction card shows 2D guidance', () => {
  it('shows the upcoming 2D step and its distance, never re-deriving the step', () => {
    expect(api.resolveLiveGuidance(base)).toMatchObject({ primary: { label: 'Turn right', symbol: 'turn_right' }, distanceLabel: 'In 8 m' });
  });

  it('on the last step shows the 2D arrival step, or continues to the destination', () => {
    const last = { ...guidance, next: null, distanceToNextMeters: 12 };
    expect(api.resolveLiveGuidance({ ...base, guidance: { ...last, label: 'Arrive', symbol: 'flag' } }))
      .toMatchObject({ primary: { label: 'Arrive', symbol: 'flag' }, distanceLabel: '12 m to Gate A' });
    expect(api.resolveLiveGuidance({ ...base, guidance: last }))
      .toMatchObject({ primary: { label: 'Continue to Gate A', symbol: 'straight' }, distanceLabel: '12 m to Gate A' });
  });

  it.each([0, 0.1, 0.49, 0.99, -1])('never displays a zero-metre instruction (distance %s)', (distanceToNextMeters) => {
    expect(api.resolveLiveGuidance({ ...base, guidance: { ...guidance, distanceToNextMeters } }).distanceLabel).toBe('Now');
  });

  it('does not infer arrival from a small remaining distance; only 2D arrival counts', () => {
    expect(api.resolveLiveGuidance({ ...base, guidance: { ...guidance, remainingMeters: 1 } }).primary.label).toBe('Turn right');
    const arrived = { ...guidance, arrived: true, label: 'Arrived at Gate A', symbol: 'flag' };
    expect(api.resolveLiveGuidance({ ...base, guidance: arrived })).toMatchObject({
      primary: { label: 'Arrived at Gate A', symbol: 'flag' }, distanceLabel: 'You have reached your destination' });
  });

  it('prioritizes unreliable position and off-route recovery', () => {
    expect(api.resolveLiveGuidance({ ...base, guidance: { ...guidance, positionReliable: false } }).primary.label).toBe('Location accuracy low.');
    expect(api.resolveLiveGuidance({ ...base, guidance: { ...guidance, offRoute: true } }).primary.label).toBe('Return to the route');
  });

  it('waits for directions when no 2D guidance has arrived', () => {
    expect(api.resolveLiveGuidance({ ...base, guidance: null })).toMatchObject({ primary: { label: 'Waiting for directions' }, uncertain: true });
  });
});

describe('phone-pointing hint (the only thing AR adds)', () => {
  it('never treats an unavailable or invalid heading as aligned', () => {
    for (const alignmentDeltaDeg of [null, undefined, NaN, Infinity]) {
      const cue = api.resolveLiveGuidance({ ...base, alignmentDeltaDeg });
      expect(cue.requiresAlignment).toBe(true);
      expect(cue.alignmentPrompt).toBeNull();
      expect(cue.primary.label).toBe('Turn right');
    }
  });

  it('requires stable evidence and uses hysteresis', () => {
    const tracker = api.createGuidanceTracker();
    const cue = (delta: number | null, now: number) => tracker.update({ ...base, alignmentDeltaDeg: delta }, now);
    expect(cue(24, 0).alignmentPrompt).toBeNull();
    expect(cue(24, 349).alignmentPrompt).toBeNull();
    expect(cue(24, 350).alignmentPrompt).toBe('Point your phone right toward the path');
    for (let t = 400; t < 1000; t += 50) expect(cue(t % 100 ? 17 : 19, t).alignmentPrompt).toContain('right');
    expect(cue(10, 1000).alignmentPrompt).toContain('right');
    expect(cue(10, 1350).alignmentPrompt).toBeNull();
    expect(cue(null, 1400).requiresAlignment).toBe(true);
    // The step itself never changes because of where the phone points.
    expect(cue(10, 1450).primary.label).toBe('Turn right');
  });

  it('stabilizes left, right and around changes', () => {
    const tracker = api.createGuidanceTracker();
    const cue = (delta: number, now: number) => tracker.update({ ...base, alignmentDeltaDeg: delta }, now).alignmentPrompt;
    cue(-50, 0); expect(cue(-50, 350)).toContain('left');
    expect(cue(50, 400)).toContain('left');
    expect(cue(50, 750)).toContain('right');
    cue(160, 800); expect(cue(160, 1150)).toBe('Turn your phone around toward the path');
    expect(cue(130, 1200)).toBe('Turn your phone around toward the path');
    cue(0, 1250); expect(cue(0, 1600)).toBeNull();
  });

  it('clears a pending hint when guidance is lost', () => {
    const tracker = api.createGuidanceTracker();
    tracker.update({ ...base, alignmentDeltaDeg: -50 }, 0);
    tracker.update({ ...base, guidance: null }, 500);
    expect(tracker.update({ ...base, alignmentDeltaDeg: -50 }, 600).alignmentPrompt).toBeNull();
  });
});
