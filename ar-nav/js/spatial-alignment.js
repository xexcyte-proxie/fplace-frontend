/** Tracking and visual recovery gate. Never changes navigation progress. */
(function () {
  const HEADING_MAX_AGE_MS = 1500;
  const FACING_TOLERANCE_DEG = 30;
  const FACING_STABLE_MS = 300;
  const MISSING_ARROW_MS = 800;
  const TRACKING_SAMPLE_GAP_MS = 1000;
  let status = 'UNKNOWN';
  let trackingReason = null;
  let trackingStableSince = null;
  let normalSampleCount = 0;
  let needsManual = false;
  let findingDirection = false;
  let lastSampleAt = null;
  let arrowsMissing = false, missingSince = null, facingSince = null;
  let lastVisibilityAt = -Infinity;
  let frustum, projection;
  let driftSince = null;
  const DRIFT_THRESHOLD_DEG = 45;
  const DRIFT_STABLE_MS = 1800;

  function compassReliable() {
    const accuracy = window.FplacesOrientationCompass?.getCompassAccuracy?.();
    return accuracy == null || (Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 30);
  }
  function checkHeadingDrift(now) {
    const slam = window.FplacesSlamHeading;
    const compass = window.FplacesOrientationCompass?.getRawCompassHeading?.(HEADING_MAX_AGE_MS);
    const heading = slam?.getHeadingDegrees?.();
    if (!sessionReady() || !trackingReady(now) || needsManual ||
        !window.FplacesAnchorEngine?.isCalibrated || !slam?.isActive?.() || !slam?.isCalibrated?.() ||
        !compassReliable() || !Number.isFinite(compass) || !Number.isFinite(heading)) {
      driftSince = null; return;
    }
    const error = Math.abs(((heading - compass + 540) % 360) - 180);
    if (error < DRIFT_THRESHOLD_DEG) { driftSince = null; return; }
    driftSince ??= now;
    if (now - driftSince >= DRIFT_STABLE_MS) invalidate('AR direction has drifted.');
  }

  function facingRoute() {
    // Use independent, fresh compass evidence; never assume the user faces the route.
    const heading = window.FplacesOrientationCompass?.getRawCompassHeading?.(HEADING_MAX_AGE_MS);
    const bearing = window.__fplacesNavigator?.getTargetBearingDegrees?.();
    if (!compassReliable() || !Number.isFinite(heading) || !Number.isFinite(bearing)) return false;
    return Math.abs(((heading - bearing + 540) % 360) - 180) <= FACING_TOLERANCE_DEG;
  }
  function trackingReady(now) {
    return status === 'NORMAL' && trackingReason !== 'INITIALIZING' && lastSampleAt != null && now - lastSampleAt <= 3000;
  }
  function trackingSettleMs() {
    const configured = window.FPLACES_AR_CONFIG?.trackingSettleMs;
    return Number.isFinite(configured) && configured >= 0 ? configured : 750;
  }
  function trackingSettled(now = performance.now()) {
    return trackingReady(now) && now - lastSampleAt <= TRACKING_SAMPLE_GAP_MS &&
      trackingStableSince != null && normalSampleCount >= 2 &&
      lastSampleAt - trackingStableSince >= trackingSettleMs();
  }
  function sessionReady() {
    const nav = window.__fplacesNavigator;
    return !!(nav?.route?.pathCoordinates?.length && !nav.arrived && window.__fplacesXrScene &&
      window.__fplacesXrCamera && window.FplacesCameraStart?.isStarted?.() && !window.__fplacesLiveViewParked);
  }
  function updateLabel() {
    const now = performance.now();
    const facing = facingRoute();
    if (facing) facingSince ??= now;
    else facingSince = null;
    const nav = window.__fplacesNavigator;
    const guidanceVisible = findingDirection && nav?.route?.pathCoordinates?.length && !nav.arrived &&
      window.FplacesCameraStart?.isStarted?.() && !window.__fplacesLiveViewParked;
    const show = guidanceVisible || ((needsManual || arrowsMissing) && sessionReady() && trackingReady(now) &&
      facing && now - facingSince >= FACING_STABLE_MS);
    const button = window.document?.getElementById('fplaces-calibrate-btn');
    if (!button) return;
    const busy = button.getAttribute?.('aria-busy') === 'true';
    const waitingForTracking = busy && button.getAttribute?.('data-align-phase') === 'tracking';
    button.hidden = !(show || (busy && sessionReady()));
    // A reused iframe/button may retain legacy inline hiding after park/recovery.
    if (button.style) { button.style.display = ''; button.style.visibility = 'visible'; button.style.opacity = '1'; }
    button.textContent = busy ? waitingForTracking ? 'Hold phone steady…' : 'Aligning…' : 'Align route';
    button.title = waitingForTracking ? 'Waiting for stable AR tracking. Hold your phone steady.'
      : busy ? 'Aligning the route. Please wait.' : guidanceVisible
      ? 'Face the path and tap to align the route. Fresh heading and tracking are required.'
      : 'Facing the route. Tap to realign arrows at your current route progress.';
  }
  function invalidate(reason) {
    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.record('alignment-invalidated', { reason, trackingStatus: status });
    const alreadyInvalid = needsManual && !window.FplacesAnchorEngine?.isCalibrated;
    needsManual = true; arrowsMissing = false; missingSince = null; driftSince = null;
    trackingStableSince = null; normalSampleCount = 0;
    if (!alreadyInvalid) {
      window.FplacesAnchorEngine?.reset?.();
      window.FplacesWorldRoute?.invalidate?.(reason);
      window.FplacesSlamPose?.deactivate?.();
    }
    updateLabel();
    window.FplacesLiveViewHud?.showAlignmentPrompt?.();
  }
  function observe(next, reason) {
    if (!['NORMAL', 'LIMITED', 'LOST', 'UNAVAILABLE', 'UNKNOWN'].includes(next)) return;
    const now = performance.now();
    const previousStatus = status;
    const previousReason = trackingReason;
    const gap = lastSampleAt == null ? Infinity : now - lastSampleAt;
    const missedSamples = lastSampleAt != null && gap > TRACKING_SAMPLE_GAP_MS;
    trackingReason = typeof reason === 'string' ? reason.toUpperCase() : null;
    status = next;
    lastSampleAt = now;
    const initializing = trackingReason === 'INITIALIZING';
    if (next === 'NORMAL' && !initializing) {
      // A renderer stall can skip LIMITED/LOST notifications. Do not carry a
      // live anchor straight into a newly recovered camera frame.
      if (missedSamples && window.FplacesAnchorEngine?.isCalibrated) invalidate('Tracking updates interrupted.');
      if (trackingStableSince == null || gap > TRACKING_SAMPLE_GAP_MS || previousStatus !== 'NORMAL' || previousReason === 'INITIALIZING') {
        trackingStableSince = now; normalSampleCount = 0;
      }
      normalSampleCount++;
    } else {
      trackingStableSince = null; normalSampleCount = 0;
      if ((next !== previousStatus || trackingReason !== previousReason) &&
          (previousStatus === 'NORMAL' || window.FplacesAnchorEngine?.isCalibrated)) {
        invalidate(initializing ? 'AR tracking is initializing.' : 'Tracking interrupted.');
      }
    }
    checkHeadingDrift(now);
    // Heading can change while tracking status remains NORMAL.
    updateLabel();
  }
  window.FplacesSpatialAlignment = {
    observe, invalidate, facingRoute,
    isTrackingSettled: trackingSettled,
    syncButton: updateLabel,
    setFindingDirection(visible) { findingDirection = !!visible; updateLabel(); },
    canCalibrate(manual) {
      this.checkFreshness();
      return sessionReady() && trackingSettled() && (!needsManual || manual === true) &&
        (manual !== true || facingRoute());
    },
    calibrated() { driftSince = null; needsManual = false; arrowsMissing = false; missingSince = null; updateLabel(); },
    observeArrowVisibility(visible, now = performance.now()) {
      const nav = window.__fplacesNavigator;
      const remaining = nav?.distanceRemainingToDestinationMeters?.();
      // Looking away and intentional arrival clearing are not alignment failures.
      if (!sessionReady() || !trackingReady(now) || !window.FplacesAnchorEngine?.isCalibrated ||
          !facingRoute() || (Number.isFinite(remaining) && remaining <= (window.FPLACES_AR_CONFIG?.arrivalClearRemainingM ?? 1.8))) {
        missingSince = null; arrowsMissing = false;
      } else if (visible) {
        missingSince = null; arrowsMissing = false;
      } else {
        missingSince ??= now;
        arrowsMissing = now - missingSince >= MISSING_ARROW_MS;
      }
      updateLabel();
    },
    sampleArrowVisibility(camera, group, now) {
      if (now - lastVisibilityAt < 200) return;
      lastVisibilityAt = now;
      const T = window.THREE;
      if (!frustum && T?.Frustum && T?.Matrix4) { frustum = new T.Frustum(); projection = new T.Matrix4(); }
      const canProject = frustum && camera?.projectionMatrix && camera?.matrixWorldInverse;
      if (canProject) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      }
      const visible = group?.visible !== false && (group?.children || []).some(child => {
        if (!child.visible) return false;
        if (canProject) child.updateWorldMatrix(true, true);
        let inView = false;
        child.traverse(object => {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          let effectiveVisible = object.visible !== false;
          for (let ancestor = object.parent; ancestor; ancestor = ancestor.parent) effectiveVisible = effectiveVisible && ancestor.visible !== false;
          if (object.isMesh && effectiveVisible && materials.some(m => m && m.visible !== false && (m.opacity ?? 1) > 0.01) && (!canProject || frustum.intersectsObject(object))) inView = true;
        });
        return inView;
      });
      this.observeArrowVisibility(visible, now);
    },
    checkFreshness() {
      checkHeadingDrift(performance.now());
      if (window.FplacesAnchorEngine?.isCalibrated && lastSampleAt != null && performance.now() - lastSampleAt > 3000) {
        status = 'UNKNOWN'; invalidate('Tracking unavailable.');
      }
      updateLabel();
    },
    get status() { return status; },
    get needsManual() { return needsManual; },
    get needsControl() { return needsManual || arrowsMissing; },
    diagnosticSnapshot() {
      return { status, trackingReason, trackingSettled: trackingSettled(), normalSampleCount,
        needsManual, arrowsMissing, facingRoute: facingRoute(), sampleAgeMs: lastSampleAt == null ? null : performance.now() - lastSampleAt };
    },
  };
})();
