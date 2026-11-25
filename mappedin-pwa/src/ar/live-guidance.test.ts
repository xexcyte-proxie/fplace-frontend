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

describe('alignment and facing (what AR adds, from the camera)', () => {
  it('asks to align the route when there is no aligned heading, keeping 2D distance', () => {
    for (const alignmentDeltaDeg of [null, undefined, NaN, Infinity]) {
      const cue = api.resolveLiveGuidance({ ...base, alignmentDeltaDeg });
      expect(cue).toMatchObject({ requiresAlignment: true, primary: { label: 'Align the route' },
        distanceLabel: 'Point your phone the way you will walk, then tap Align route' });
    }
  });

  it('takes over the card while facing away, then hands back to the 2D step', () => {
    const tracker = api.createGuidanceTracker();
    const cue = (delta: number, now: number) => tracker.update({ ...base, alignmentDeltaDeg: delta }, now);
    expect(cue(-60, 0).primary.label).toBe('Turn right'); // not yet confirmed: still the 2D step
    expect(cue(-60, 250)).toMatchObject({ primary: { label: 'Turn to your left', symbol: 'turn_left' }, distanceLabel: 'to face the route', facing: 'left' });
    expect(cue(-25, 400).primary.label).toBe('Turn to your left'); // inside the hysteresis band
    cue(-10, 450);
    expect(cue(-10, 700)).toMatchObject({ primary: { label: 'Turn right', symbol: 'turn_right' }, distanceLabel: 'In 8 m', facing: null });
  });

  it('responds to every change of heading, including turning past the route', () => {
    const tracker = api.createGuidanceTracker();
    const label = (delta: number, now: number) => tracker.update({ ...base, alignmentDeltaDeg: delta }, now).primary.label;
    label(-90, 0); expect(label(-90, 250)).toBe('Turn to your left');
    label(70, 300); expect(label(70, 550)).toBe('Turn to your right');
    label(170, 600); expect(label(170, 850)).toBe('Turn around');
    expect(label(125, 900)).toBe('Turn around');
    label(5, 950); expect(label(5, 1200)).toBe('Turn right');
  });

  it('does not flicker on brief swings below the dwell time', () => {
    const tracker = api.createGuidanceTracker();
    const label = (delta: number, now: number) => tracker.update({ ...base, alignmentDeltaDeg: delta }, now).primary.label;
    for (let t = 0; t < 1000; t += 100) expect(label(t % 200 ? 50 : 0, t)).toBe('Turn right');
  });

  it('clears a pending facing state when guidance is lost', () => {
    const tracker = api.createGuidanceTracker();
    tracker.update({ ...base, alignmentDeltaDeg: -50 }, 0);
    tracker.update({ ...base, guidance: null }, 500);
    expect(tracker.update({ ...base, alignmentDeltaDeg: -50 }, 600).facing).toBeNull();
  });
});

describe('sharp turns: the route step keeps the card near a turn', () => {
  const turning = (extra: Record<string, unknown>) => ({ ...guidance, ...extra });
  it('approaching a turn: facing never takes over within 4 m', () => {
    const tracker = api.createGuidanceTracker();
    const g = turning({ distanceToNextMeters: 2, sinceStepMeters: 10 });
    for (let t = 0; t <= 1000; t += 250) {
      expect(tracker.update({ ...base, guidance: g, alignmentDeltaDeg: 60 }, t)).toMatchObject({ primary: { label: 'Turn right' }, distanceLabel: 'In 2 m', facing: null });
    }
  });
  it('just after a turn: 2D lagging the physical corner does not say "turn back"', () => {
    const tracker = api.createGuidanceTracker();
    const justTurned = turning({ label: 'Turn right', symbol: 'turn_right', sinceStepMeters: 1.5, distanceToNextMeters: 20,
      next: { label: 'Turn left', symbol: 'turn_left', instruction: '' } });
    for (let t = 0; t <= 1000; t += 250) expect(tracker.update({ ...base, guidance: justTurned, alignmentDeltaDeg: -80 }, t).facing).toBeNull();
  });
  it('outside the zone facing guidance works again (after a fresh dwell)', () => {
    const tracker = api.createGuidanceTracker();
    const g = turning({ distanceToNextMeters: 2 });
    tracker.update({ ...base, guidance: g, alignmentDeltaDeg: 60 }, 0);
    const far = turning({ distanceToNextMeters: 10, sinceStepMeters: 10 });
    expect(tracker.update({ ...base, guidance: far, alignmentDeltaDeg: 60 }, 100).facing).toBeNull();
    expect(tracker.update({ ...base, guidance: far, alignmentDeltaDeg: 60 }, 350).primary.label).toBe('Turn to your right');
  });
  it('a "Go straight" step is not a turn zone', () => {
    expect(api.inTurnZone(turning({ label: 'Go straight', symbol: 'straight', sinceStepMeters: 1, distanceToNextMeters: 20 }))).toBe(false);
  });
});

it('shows the 2D banner (what to do now) as the card when present', () => {
  const g = { ...guidance, banner: { label: 'Head straight', symbol: 'straight', detail: 'Turn right in 16 m' } };
  expect(api.resolveLiveGuidance({ ...base, guidance: g })).toMatchObject({ primary: { label: 'Head straight', symbol: 'straight' }, distanceLabel: 'Turn right in 16 m' });
});

describe('final approach: facing prompts name the destination', () => {
  const near = { ...guidance, remainingMeters: 0.8, distanceToNextMeters: 0.8, next: { label: 'Arrive', symbol: 'flag', instruction: '' },
    banner: { label: 'Arrive at Gate A', symbol: 'flag', detail: 'Now' } };
  it('says the destination is behind you when facing away in the last 1.5 m', () => {
    expect(api.resolveLiveGuidance({ ...base, guidance: near, alignmentDeltaDeg: 170 }))
      .toMatchObject({ primary: { label: 'Turn around' }, distanceLabel: 'Gate A is behind you' });
    expect(api.resolveLiveGuidance({ ...base, guidance: near, alignmentDeltaDeg: -60 }))
      .toMatchObject({ primary: { label: 'Turn to your left' }, distanceLabel: 'Gate A is to your left' });
  });
  it('shows "Arrive at" when facing the destination, and the generic prompt further away', () => {
    expect(api.resolveLiveGuidance({ ...base, guidance: near, alignmentDeltaDeg: 5 }).primary.label).toBe('Arrive at Gate A');
    expect(api.resolveLiveGuidance({ ...base, guidance: { ...near, remainingMeters: 6 }, alignmentDeltaDeg: 170 }).distanceLabel).toBe('to face the route');
  });
});
