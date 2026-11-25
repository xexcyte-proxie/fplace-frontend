/**
 * Tracking and alignment gate. Never changes navigation progress.
 *
 * Alignment is manual "corridor" alignment: the user points the phone the way they
 * will walk and taps Align route. The compass is not used anywhere in this gate:
 * indoors (and near cars/steel) it is off by tens of degrees and swings, which
 * previously blocked alignment and threw valid alignments away.
 *
 * Facing ("is the user looking along the route?") is measured with the camera's
 * tracked heading, which only has meaning once the route is aligned.
 */
(function () {
  const FACING_TOLERANCE_DEG = 30;
  const MISSING_ARROW_MS = 800;
  const TRACKING_SAMPLE_GAP_MS = 1000;
  /**
   * A renderer stall longer than this discards the alignment even if tracking still
   * reports NORMAL. Shorter hiccups keep it: the engine keeps its world through them
   * (a 1.1 s stall cost a working alignment in a phone test). Estimate; LIMITED/LOST
   * still invalidate immediately.
   */
  const STALL_INVALIDATE_MS = 2500;
  let status = 'UNKNOWN';
  let trackingReason = null;
  let trackingStableSince = null;
  let normalSampleCount = 0;
  let needsManual = false;
  let lastSampleAt = null;
  let arrowsMissing = false, missingSince = null;
  let lastVisibilityAt = -Infinity;
  let lastInvalidReason = null;
  let frustum, projection;

  /** Alignment events for the PWA LOG overlay (ar.alignment); diagnostics only. */
  function trace(message, detail) {
    try {
      window.FplacesArTelemetry?.post?.({ type: 'fplaces_ar_alignment', message, detail: detail || {} });
    } catch (_) { /* diagnostics only */ }
  }

  function aligned() {
    return !!window.FplacesAnchorEngine?.isCalibrated;
  }

  /** Signed degrees between the camera heading and the route ahead; null until aligned. */
  function facingDeltaDegrees() {
    if (!aligned()) return null;
    const slam = window.FplacesSlamHeading;
    if (!slam?.isActive?.() || !slam?.isCalibrated?.()) return null;
    const heading = slam.getHeadingDegrees?.();
    // The segment the user is on (not a look-ahead point that can be around a corner).
    const nav = window.__fplacesNavigator;
    const bearing = nav?.getAlignmentBearingDegrees?.() ?? nav?.getTargetBearingDegrees?.();
    if (!Number.isFinite(heading) || !Number.isFinite(bearing)) return null;
    return ((bearing - heading + 540) % 360) - 180;
  }

  function facingRoute() {
    const delta = facingDeltaDegrees();
    return delta != null && Math.abs(delta) <= FACING_TOLERANCE_DEG;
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
  /** Why a tap on Align route cannot align right now (null when it can). */
  function calibrationBlocker(now = performance.now()) {
    if (!sessionReady()) return 'session-not-ready';
    if (!trackingReady(now)) return status === 'NORMAL' ? 'tracking-initializing' : 'tracking-not-normal';
    if (!trackingSettled(now)) return 'tracking-settling';
    return null;
  }
  function updateLabel() {
    const button = window.document?.getElementById('fplaces-calibrate-btn');
    if (!button) return;
    const busy = button.getAttribute?.('aria-busy') === 'true';
    const waitingForTracking = busy && button.getAttribute?.('data-align-phase') === 'tracking';
    // Shown only when (re)alignment is needed: not aligned yet, alignment lost, or the
    // arrows have been missing while facing the route. Never while navigation works.
    const isAligned = aligned() && !needsManual;
    const needed = sessionReady() && (!isAligned || arrowsMissing);
    button.hidden = !(needed || (busy && sessionReady()));
    // A reused iframe/button may retain legacy inline hiding after park/recovery.
    if (button.style) { button.style.display = ''; button.style.visibility = 'visible'; button.style.opacity = '1'; }
    button.textContent = busy ? waitingForTracking ? 'Hold phone steady…' : 'Aligning…' : isAligned ? 'Re-align' : 'Align route';
    button.title = waitingForTracking ? 'Waiting for stable AR tracking. Hold your phone steady.'
      : busy ? 'Aligning the route. Please wait.'
      : 'Point your phone the way you will walk, then tap to place the route arrows in that direction.';
  }
  function invalidate(reason) {
    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.record('alignment-invalidated', { reason, trackingStatus: status });
    const alreadyInvalid = needsManual && !aligned();
    needsManual = true; arrowsMissing = false; missingSince = null;
    trackingStableSince = null; normalSampleCount = 0;
    if (!alreadyInvalid) {
      lastInvalidReason = reason;
      trace('alignment lost', { reason, trackingStatus: status, trackingReason });
      window.FplacesAnchorEngine?.reset?.();
      window.FplacesWorldRoute?.invalidate?.(reason);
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
      if (missedSamples && gap > STALL_INVALIDATE_MS && aligned()) invalidate(`Tracking updates interrupted (${Math.round(gap)} ms gap).`);
      else if (missedSamples && aligned()) trace('tracking stall tolerated', { gapMs: Math.round(gap) });
      if (trackingStableSince == null || gap > TRACKING_SAMPLE_GAP_MS || previousStatus !== 'NORMAL' || previousReason === 'INITIALIZING') {
        trackingStableSince = now; normalSampleCount = 0;
      }
      normalSampleCount++;
    } else {
      trackingStableSince = null; normalSampleCount = 0;
      if ((next !== previousStatus || trackingReason !== previousReason) &&
          (previousStatus === 'NORMAL' || aligned())) {
        invalidate(initializing ? 'AR tracking is initializing.' : `Tracking ${next.toLowerCase()}.`);
      }
    }
    updateLabel();
  }
  window.FplacesSpatialAlignment = {
    observe, invalidate, facingRoute, facingDeltaDegrees, calibrationBlocker,
    isTrackingSettled: trackingSettled,
    syncButton: updateLabel,
    /** Alignment happens only when the user taps Align route. */
    canCalibrate(manual) {
      this.checkFreshness();
      return manual === true && calibrationBlocker() == null;
    },
    calibrated(detail) {
      needsManual = false; arrowsMissing = false; missingSince = null; lastInvalidReason = null;
      trace('aligned', detail || {});
      updateLabel();
    },
    trace,
    observeArrowVisibility(visible, now = performance.now()) {
      const nav = window.__fplacesNavigator;
      const remaining = nav?.distanceRemainingToDestinationMeters?.();
      // Looking away and intentional arrival clearing are not alignment failures.
      if (!sessionReady() || !trackingReady(now) || !aligned() ||
          !facingRoute() || (Number.isFinite(remaining) && remaining <= (window.FPLACES_AR_CONFIG?.arrivalClearRemainingM ?? 1.8))) {
        missingSince = null; arrowsMissing = false;
      } else if (visible) {
        missingSince = null; arrowsMissing = false;
      } else {
        missingSince ??= now;
        const wasMissing = arrowsMissing;
        arrowsMissing = now - missingSince >= MISSING_ARROW_MS;
        if (arrowsMissing && !wasMissing) trace('arrows missing while facing the route', { facingDeltaDeg: facingDeltaDegrees() });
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
      if (aligned() && lastSampleAt != null && performance.now() - lastSampleAt > 3000) {
        status = 'UNKNOWN'; invalidate('Tracking unavailable.');
      }
      updateLabel();
    },
    get status() { return status; },
    get needsManual() { return needsManual; },
    /** The route must be (re)aligned before arrows can be trusted. */
    get needsControl() { return sessionReady() && (needsManual || arrowsMissing || !aligned()); },
    get aligned() { return aligned() && !needsManual; },
    get lastInvalidReason() { return lastInvalidReason; },
    diagnosticSnapshot() {
      const delta = facingDeltaDegrees();
      return { status, trackingReason, trackingSettled: trackingSettled(), normalSampleCount,
        needsManual, arrowsMissing, aligned: aligned(), facingRoute: facingRoute(),
        facingDeltaDeg: delta == null ? null : Math.round(delta), blocker: calibrationBlocker(),
        sampleAgeMs: lastSampleAt == null ? null : performance.now() - lastSampleAt };
    },
  };
})();
