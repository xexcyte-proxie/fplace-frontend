/** Pure route instruction and separate device coaching. */
(function (root) {
  const ALIGN_THRESHOLD_DEG = 18, AROUND_DEG = 135, ARRIVE_THRESHOLD_M = 3;
  function straightDistanceLabel(meters) {
    if (!Number.isFinite(meters)) return 'Follow the route';
    return meters < 1 ? 'Follow the path' : `Continue for ${Math.round(meters)} m`;
  }
  function resolveLiveGuidance(input) {
    const dist = Number.isFinite(input.distanceToTargetMeters) ? Math.max(0, input.distanceToTargetMeters) : null;
    const delta = Number.isFinite(input.alignmentDeltaDeg) ? input.alignmentDeltaDeg : null;
    const base = { then: null, distanceMeters: dist, distToTurn: dist, alignmentDelta: delta, alignmentPrompt: null };
    if (input.arrived) return { ...base, primary: { label: `Arrived at ${input.destinationName || 'destination'}`, symbol: 'flag' },
      distanceLabel: 'You have reached your destination', distanceMeters: 0, alignmentDelta: null };
    if (input.positionInitializing || input.positionAcquiring || input.guidanceQualified !== true || input.positionReliable === false || input.offRoute)
      return { ...base, primary: { label: input.offRoute ? 'Check the route on the map' : input.positionReliable === false && !input.positionAcquiring && !input.positionInitializing ? 'Position uncertain' : 'Finding your location', symbol: 'explore' },
        distanceLabel: 'Use the map while location and alignment are verified', uncertain: true, alignmentDelta: null };
    const primary = input.routeInstruction || { label: 'Continue straight', symbol: 'straight' };
    const alignmentPrompt = delta == null ? 'Facing information unavailable. Check the map.' : Math.abs(delta) >= AROUND_DEG
      ? 'Turn your phone around toward the path' : Math.abs(delta) >= ALIGN_THRESHOLD_DEG
        ? `Point your phone ${delta > 0 ? 'right' : 'left'} toward the path` : null;
    return { ...base, primary, distanceLabel: primary.distanceLabel || (primary.symbol === 'straight' ? straightDistanceLabel(dist) : 'Follow the mapped route'),
      alignmentPrompt, uncertain: false };
  }
  function createGuidanceTracker() {
    let current = null, pending = null, pendingAt = 0;
    return { update(input, now) {
      const result = resolveLiveGuidance(input);
      if (result.uncertain || input.arrived || !Number.isFinite(input.alignmentDeltaDeg)) {
        current = pending = null; return result;
      }
      const delta = input.alignmentDeltaDeg, magnitude = Math.abs(delta);
      const candidate = magnitude < (current ? 12 : 22) ? null : magnitude >= (current === 'around' ? 125 : 140)
        ? 'around' : delta > 0 ? 'right' : 'left';
      if (candidate !== current) {
        if (candidate !== pending) { pending = candidate; pendingAt = now; }
        if (now - pendingAt >= 350) current = candidate;
      } else { pending = current; pendingAt = now; }
      result.alignmentPrompt = current === 'around' ? 'Turn your phone around toward the path'
        : current ? `Point your phone ${current} toward the path` : null;
      return result;
    } };
  }
  const api = { ALIGN_THRESHOLD_DEG, AROUND_DEG, ARRIVE_THRESHOLD_M, resolveLiveGuidance, createGuidanceTracker };
  root.FplacesLiveGuidance = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
