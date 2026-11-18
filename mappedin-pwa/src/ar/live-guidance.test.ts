import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
const api = createRequire(import.meta.url)('../../../ar-nav/js/live-guidance.js');
const base = { guidanceQualified: true, positionReliable: true, alignmentDeltaDeg: 0, distanceToTargetMeters: 8 };
describe('route instructions independent of phone facing', () => {
  it.each([null, undefined, NaN, Infinity, 0, 45, -45, 160, -160])('preserves the maneuver for heading delta %s', alignmentDeltaDeg => {
    const cue = api.resolveLiveGuidance({ ...base, alignmentDeltaDeg, routeInstruction: { label: 'Turn right in 5 m', symbol: 'turn_right' } });
    expect(cue.primary.label).toBe('Turn right in 5 m');
  });
  it('keeps initial, unreliable and off-route states neutral', () => {
    expect(api.resolveLiveGuidance({ alignmentDeltaDeg: 0 }).uncertain).toBe(true);
    expect(api.resolveLiveGuidance({ ...base, positionReliable: false }).primary.label).toBe('Position uncertain');
    expect(api.resolveLiveGuidance({ ...base, offRoute: true }).primary.label).toBe('Check the route on the map');
  });
  it('does not infer arrival from distance or smoothing', () => {
    expect(api.resolveLiveGuidance({ ...base, remainingMeters: 0 }).primary.label).toBe('Continue straight');
    expect(api.resolveLiveGuidance({ ...base, arrived: true, destinationName: 'Gate A' }).primary.label).toBe('Arrived at Gate A');
  });
  it('applies hysteresis only to secondary coaching and resets on loss', () => {
    const tracker = api.createGuidanceTracker();
    const cue = (delta: number, now: number, positionReliable = true) => tracker.update({ ...base, alignmentDeltaDeg: delta, positionReliable }, now);
    expect(cue(24, 0).alignmentPrompt).toBeNull();
    expect(cue(24, 349).alignmentPrompt).toBeNull();
    expect(cue(24, 350).alignmentPrompt).toContain('right');
    for (let t = 400; t < 1000; t += 50) {
      expect(cue(t % 100 ? 17 : 19, t).alignmentPrompt).toContain('right');
      expect(cue(-160, t).primary.label).toBe('Continue straight');
    }
    cue(-50, 1000, false); expect(cue(-50, 1100).alignmentPrompt).toBeNull();
  });
  it.each([0, .1, .49, .99, -1])('avoids zero metre commands at %s', distanceToTargetMeters => {
    expect(api.resolveLiveGuidance({ ...base, distanceToTargetMeters }).distanceLabel).toBe('Follow the path');
  });
});
