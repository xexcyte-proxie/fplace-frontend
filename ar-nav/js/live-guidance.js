/**
 * Live View instruction card. Pure display of 2D guidance; no DOM.
 *
 * The main card shows the upcoming step exactly as the 2D layer produced it (its
 * label, icon and distance). The only thing AR adds is a phone-pointing hint
 * ("Point your phone left toward the path"), because only AR knows where the
 * camera faces. AR never words, advances or completes a step itself.
 */
(function (root) {
  const ALIGN_THRESHOLD_DEG = 18;
  const AROUND_DEG = 135;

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

  function facingPrompt(facing) {
    return facing === 'around' ? 'Turn your phone around toward the path'
      : facing ? `Point your phone ${facing} toward the path` : null;
  }

  /**
   * @param {{ guidance?: object | null, destinationName?: string | null,
   *   alignmentDeltaDeg?: number | null }} input
   * @param {'left' | 'right' | 'around' | null} [facing] stable pointing state (from the tracker)
   */
  function resolveLiveGuidance(input, facing) {
    const guidance = input.guidance;
    const destination = input.destinationName || guidance?.destinationName || 'destination';
    const delta = Number.isFinite(input.alignmentDeltaDeg) ? input.alignmentDeltaDeg : null;

    if (!guidance) {
      return { primary: { label: 'Waiting for directions', symbol: 'explore' }, distanceLabel: 'Directions come from the map',
        distanceMeters: null, alignmentDelta: delta, alignmentPrompt: null, uncertain: true, requiresAlignment: false };
    }
    if (guidance.arrived) {
      return { primary: { label: guidance.label || `Arrived at ${destination}`, symbol: 'flag' },
        distanceLabel: 'You have reached your destination', distanceMeters: 0, alignmentDelta: null,
        alignmentPrompt: null, uncertain: false, requiresAlignment: false };
    }
    const uncertain = guidance.positionReliable === false || guidance.offRoute === true;
    if (uncertain) {
      return { primary: { label: guidance.offRoute ? 'Return to the route' : 'Location accuracy low.', symbol: 'explore' },
        distanceLabel: 'Check your location on the map', distanceMeters: guidance.distanceToNextMeters ?? null,
        alignmentDelta: delta, alignmentPrompt: null, uncertain: true, requiresAlignment: false };
    }
    const next = upcoming(guidance, destination);
    return {
      primary: next.primary,
      distanceLabel: distanceLabel(guidance.distanceToNextMeters, next.toDestination, destination),
      distanceMeters: guidance.distanceToNextMeters ?? null,
      alignmentDelta: delta,
      alignmentPrompt: delta == null ? null : facingPrompt(facing === undefined ? classify(delta, null) : facing),
      uncertain: false,
      requiresAlignment: delta == null,
    };
  }

  function classify(delta, current) {
    const magnitude = Math.abs(delta);
    const threshold = current ? 12 : 22;
    if (magnitude < threshold) return null;
    if (magnitude >= (current === 'around' ? 125 : 140)) return 'around';
    return delta > 0 ? 'right' : 'left';
  }

  // Separate entry/exit thresholds and a 350 ms dwell keep the pointing hint stable.
  function createGuidanceTracker() {
    let current = null, pending = null, pendingAt = 0;
    return {
      update(input, now) {
        const delta = input.alignmentDeltaDeg;
        if (!Number.isFinite(delta) || !input.guidance || input.guidance.arrived) {
          current = pending = null;
          return resolveLiveGuidance(input, null);
        }
        const candidate = classify(delta, current);
        if (candidate !== current) {
          if (candidate !== pending) { pending = candidate; pendingAt = now; }
          if (now - pendingAt >= 350) { current = candidate; pending = candidate; }
        } else { pending = current; pendingAt = now; }
        return resolveLiveGuidance(input, current);
      },
    };
  }

  const api = { ALIGN_THRESHOLD_DEG, AROUND_DEG, resolveLiveGuidance, createGuidanceTracker };

  root.FplacesLiveGuidance = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
