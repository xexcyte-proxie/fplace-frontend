/**
 * Live View instruction card. Pure; no DOM.
 *
 * Priority:
 *  1. Route not aligned          -> "Align the route" (the user points the phone the
 *                                   way they will walk and taps Align route).
 *  2. Aligned, facing away       -> "Turn to your left/right" / "Turn around", live
 *                                   from the camera heading, until the user faces the route.
 *  3. Aligned and facing         -> the upcoming 2D step and its distance.
 * Route steps are only ever displayed as the 2D layer produced them; AR adds the
 * facing instruction because only AR knows where the camera points.
 */
(function (root) {
  /** Take over the card once the user is this far off the route direction... */
  const FACE_ENTER_DEG = 35;
  /** ...and hand it back below this (hysteresis stops flicker at the boundary). */
  const FACE_EXIT_DEG = 20;
  const AROUND_ENTER_DEG = 135;
  const AROUND_EXIT_DEG = 120;
  const FACE_DWELL_MS = 250;
  /**
   * Within this distance before or after a real turn, the route step keeps the card:
   * the user is turning on purpose, and 2D progress (steps x stride) can place the
   * corner a little before or after the physical one.
   */
  const TURN_ZONE_M = 4;
  /** Final approach: within this distance of the destination, facing prompts name it. */
  const FINAL_APPROACH_M = 1.5;
  const FINAL_APPROACH_DETAIL = {
    around: (name) => `${name} is behind you`,
    left: (name) => `${name} is to your left`,
    right: (name) => `${name} is to your right`,
  };
  const TURN_SYMBOLS = new Set(['turn_left', 'turn_right', 'turn_slight_left', 'turn_slight_right', 'u_turn_right']);

  /** True near a real turn, judged only from the 2D guidance. */
  function inTurnZone(guidance) {
    if (!guidance) return false;
    const approaching = guidance.next && TURN_SYMBOLS.has(guidance.next.symbol) &&
      Number.isFinite(guidance.distanceToNextMeters) && guidance.distanceToNextMeters <= TURN_ZONE_M;
    const leaving = TURN_SYMBOLS.has(guidance.symbol) &&
      Number.isFinite(guidance.sinceStepMeters) && guidance.sinceStepMeters <= TURN_ZONE_M;
    return !!(approaching || leaving);
  }

  const FACING_CUES = {
    left: { label: 'Turn to your left', symbol: 'turn_left' },
    right: { label: 'Turn to your right', symbol: 'turn_right' },
    around: { label: 'Turn around', symbol: 'u_turn_right' },
  };

  function rounded(meters) {
    return Math.max(0, Math.round(meters));
  }

  function upcoming(guidance, destination) {
    if (guidance.next) return { primary: { label: guidance.next.label, symbol: guidance.next.symbol }, toDestination: false };
    if (guidance.symbol === 'flag') return { primary: { label: guidance.label, symbol: 'flag' }, toDestination: true };
    return { primary: { label: `Continue to ${destination}`, symbol: 'straight' }, toDestination: true };
  }

  function distanceLabel(meters, toDestination, destination) {
    if (meters == null || !Number.isFinite(meters)) return 'Follow the route';
    if (toDestination) return meters < 1 ? `Arriving at ${destination}` : `${rounded(meters)} m to ${destination}`;
    return meters < 1 ? 'Now' : `In ${rounded(meters)} m`;
  }

  /** Stateless classification with hysteresis around the previous state. */
  function classify(delta, current) {
    const magnitude = Math.abs(delta);
    if (magnitude >= (current === 'around' ? AROUND_EXIT_DEG : AROUND_ENTER_DEG)) return 'around';
    if (magnitude < (current ? FACE_EXIT_DEG : FACE_ENTER_DEG)) return null;
    return delta > 0 ? 'right' : 'left';
  }

  /**
   * @param {{ guidance?: object | null, destinationName?: string | null,
   *   alignmentDeltaDeg?: number | null }} input  delta = route direction - camera heading;
   *   null when the route is not aligned.
   * @param {'left' | 'right' | 'around' | null} [facing] stable facing state (from the tracker)
   */
  function resolveLiveGuidance(input, facing) {
    const guidance = input.guidance;
    const destination = input.destinationName || guidance?.destinationName || 'destination';
    const delta = Number.isFinite(input.alignmentDeltaDeg) ? input.alignmentDeltaDeg : null;
    const base = { alignmentDelta: delta, alignmentPrompt: null, facing: null };

    if (!guidance) {
      return { ...base, primary: { label: 'Waiting for directions', symbol: 'explore' }, distanceLabel: 'Directions come from the map',
        distanceMeters: null, uncertain: true, requiresAlignment: false };
    }
    if (guidance.arrived) {
      return { ...base, primary: { label: guidance.label || `Arrived at ${destination}`, symbol: 'flag' },
        distanceLabel: 'You have reached your destination', distanceMeters: 0, alignmentDelta: null,
        uncertain: false, requiresAlignment: false };
    }
    const uncertain = guidance.positionReliable === false || guidance.offRoute === true;
    if (uncertain) {
      return { ...base, primary: { label: guidance.offRoute ? 'Return to the route' : 'Location accuracy low.', symbol: 'explore' },
        distanceLabel: 'Check your location on the map', distanceMeters: guidance.distanceToNextMeters ?? null,
        uncertain: true, requiresAlignment: false };
    }
    if (delta == null) {
      return { ...base, primary: { label: 'Align the route', symbol: 'explore' },
        distanceLabel: 'Point your phone the way you will walk, then tap Align route',
        distanceMeters: guidance.distanceToNextMeters ?? null, uncertain: false, requiresAlignment: true };
    }
    const state = inTurnZone(guidance) ? null : facing === undefined ? classify(delta, null) : facing;
    if (state) {
      const finalApproach = Number.isFinite(guidance.remainingMeters) && guidance.remainingMeters <= FINAL_APPROACH_M;
      return { ...base, primary: { ...FACING_CUES[state] }, facing: state,
        distanceLabel: finalApproach ? FINAL_APPROACH_DETAIL[state](destination) : 'to face the route',
        distanceMeters: guidance.distanceToNextMeters ?? null, uncertain: false, requiresAlignment: false };
    }
    // 2D decides what to do now (head straight vs. the manoeuvre and its distance).
    if (guidance.banner && guidance.banner.label) {
      return { ...base, primary: { label: guidance.banner.label, symbol: guidance.banner.symbol || 'straight' },
        distanceLabel: guidance.banner.detail || '', distanceMeters: guidance.distanceToNextMeters ?? null,
        uncertain: false, requiresAlignment: false };
    }
    const next = upcoming(guidance, destination);
    return {
      ...base,
      primary: next.primary,
      distanceLabel: distanceLabel(guidance.distanceToNextMeters, next.toDestination, destination),
      distanceMeters: guidance.distanceToNextMeters ?? null,
      uncertain: false,
      requiresAlignment: false,
    };
  }

  // Short dwell so a change of direction is confirmed before the card changes.
  function createGuidanceTracker() {
    let current = null, pending = null, pendingAt = 0;
    return {
      update(input, now) {
        const delta = input.alignmentDeltaDeg;
        if (!Number.isFinite(delta) || !input.guidance || input.guidance.arrived || inTurnZone(input.guidance)) {
          // Leaving a turn zone starts facing detection afresh (dwell applies again).
          current = pending = null;
          return resolveLiveGuidance(input, null);
        }
        const candidate = classify(delta, current);
        if (candidate !== current) {
          if (candidate !== pending) { pending = candidate; pendingAt = now; }
          if (now - pendingAt >= FACE_DWELL_MS) { current = candidate; pending = candidate; }
        } else { pending = current; pendingAt = now; }
        return resolveLiveGuidance(input, current);
      },
    };
  }

  const api = { FACE_ENTER_DEG, FACE_EXIT_DEG, AROUND_ENTER_DEG, AROUND_EXIT_DEG, TURN_ZONE_M, inTurnZone, resolveLiveGuidance, createGuidanceTracker };

  root.FplacesLiveGuidance = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
