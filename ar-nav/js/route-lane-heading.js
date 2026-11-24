/**
 * Device heading: instant display + optional route-target smoothing.
 */
(function () {
  const TARGET_SMOOTH = 0.22;

  let instantHeading = null;
  let smoothedTargetBearing = null;

  function normalizeDegrees(deg) {
    return ((deg % 360) + 360) % 360;
  }

  function normalizeDeltaDegrees(delta) {
    while (delta > 180) delta -= 360;
    while (delta < -180) delta += 360;
    return delta;
  }

  function lerpAngleDegrees(current, target, alpha) {
    if (current == null || Number.isNaN(current)) return normalizeDegrees(target);
    const delta = normalizeDeltaDegrees(target - current);
    return normalizeDegrees(current + delta * alpha);
  }

  function setInstantHeading(rawHeading, options) {
    if (rawHeading == null || Number.isNaN(rawHeading)) return instantHeading;
    const next = normalizeDegrees(rawHeading);
    if (options?.smooth && instantHeading != null) {
      const alpha =
        typeof options.alpha === 'number' && !Number.isNaN(options.alpha)
          ? options.alpha
          : 0.28;
      instantHeading = lerpAngleDegrees(instantHeading, next, alpha);
      return instantHeading;
    }
    instantHeading = next;
    return instantHeading;
  }

  function reset() {
    instantHeading = null;
    smoothedTargetBearing = null;
  }

  function resolveDeviceHeading(state) {
    if (window.FplacesSlamHeading?.isActive?.()) {
      const slam = window.FplacesSlamHeading.getHeadingDegrees?.();
      if (slam != null && !Number.isNaN(slam)) {
        instantHeading = normalizeDegrees(slam);
        return instantHeading;
      }
    }

    const ext = state?.externalHeadingDegrees;
    if (typeof ext === 'number' && !Number.isNaN(ext)) {
      instantHeading = normalizeDegrees(ext);
    }
    return instantHeading;
  }

  function smoothTargetBearing(targetBearing) {
    if (targetBearing == null || Number.isNaN(targetBearing)) return null;
    const target = normalizeDegrees(targetBearing);
    if (smoothedTargetBearing == null) {
      smoothedTargetBearing = target;
      return target;
    }
    smoothedTargetBearing = lerpAngleDegrees(smoothedTargetBearing, target, TARGET_SMOOTH);
    return smoothedTargetBearing;
  }

  function computeAlignmentDelta(targetBearing, deviceHeading) {
    if (targetBearing == null) return null;
    const target = smoothTargetBearing(targetBearing);
    if (deviceHeading == null) return null;
    return normalizeDeltaDegrees(target - deviceHeading);
  }

  window.FplacesRouteLaneHeading = {
    reset,
    normalizeDeltaDegrees,
    setInstantHeading,
    resolveDeviceHeading,
    smoothTargetBearing,
    computeAlignmentDelta,
    getInstantHeading() {
      return instantHeading;
    },
    getSmoothedTargetBearing() {
      return smoothedTargetBearing;
    },
    // Legacy aliases used elsewhere
    ingestCompassSample(raw, _event) {
      return setInstantHeading(raw);
    },
    getSmoothedHeading() {
      return instantHeading;
    },
    computeLaneDeltaDeg(target, deviceHeading) {
      return computeAlignmentDelta(target, deviceHeading);
    },
    shouldUpdateLane() {
      return true;
    },
  };
})();
