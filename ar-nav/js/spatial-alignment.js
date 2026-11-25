/**
 * Tracking and alignment gate. Never changes navigation progress.
 *
 * Alignment is "corridor" alignment: the phone is taken to point the way the user
 * will walk. It runs automatically once per AR entry and on Align route. No compass:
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
  /**
   * Brief trouble (app hidden, LIMITED tracking, a stall) suspends the alignment:
   * arrows are hidden but the anchor is kept. If tracking settles back to NORMAL
   * within this window, with no reset signal and no large camera jump, the arrows
   * come back without re-aligning. Estimates; LOST/INITIALIZING/recenter still
   * require re-alignment immediately.
   */
  const RECOVER_WINDOW_MS = 15000;
  const RECOVER_MAX_JUMP_M = 3;
  let status = 'UNKNOWN';
  let suspended = false, suspendedAt = null, suspendReason = null, suspendPose = null;
  /** Whether this AR session has been aligned at least once (auto-align runs only before that). */
  let sessionAligned = false;
  /**
   * While automatic alignment is expected, the Align card and button stay hidden so
   * the user never sees them flash. If it has not happened this long after tracking
   * became ready (phone kept pointing at the floor), or this long after AR opened
   * (tracking never ready), the Align route button is offered. Estimates.
   */
  const AUTO_ALIGN_GRACE_MS = 5000;
  const AUTO_ALIGN_START_GRACE_MS = 12000;
  let sessionStartedAt = null, autoReadySince = null;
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

  function cameraPosition() {
    const p = window.__fplacesXrCamera?.position;
    return p && [p.x, p.y, p.z].every(Number.isFinite) ? { x: p.x, y: p.y, z: p.z } : null;
  }

  /** Hide the arrows but keep the alignment while tracking recovers. */
  function suspend(reason, now = performance.now()) {
    if (!aligned() || needsManual) return false;
    if (suspended) return true;
    suspended = true; suspendedAt = now; suspendReason = reason; suspendPose = cameraPosition();
    arrowsMissing = false; missingSince = null;
    trace('arrows hidden while tracking recovers', { reason });
    window.FplacesWorldRoute?.setSuspended?.(true);
    updateLabel();
    window.FplacesLiveViewHud?.showAlignmentPrompt?.();
    return true;
  }

  function clearSuspension() {
    if (!suspended) return;
    suspended = false; suspendedAt = null; suspendReason = null; suspendPose = null;
    window.FplacesWorldRoute?.setSuspended?.(false);
  }

  /** Restore when tracking has settled again; give up after the window or a big jump. */
  function tryRestore(now = performance.now()) {
    if (!suspended) return;
    const elapsed = now - suspendedAt;
    if (elapsed > RECOVER_WINDOW_MS) {
      invalidate(`Tracking did not recover within ${Math.round(RECOVER_WINDOW_MS / 1000)} s (${suspendReason})`);
      return;
    }
    if (!trackingSettled(now)) return;
    const pose = cameraPosition();
    const jump = pose && suspendPose ? Math.hypot(pose.x - suspendPose.x, pose.y - suspendPose.y, pose.z - suspendPose.z) : null;
    if (jump != null && jump > RECOVER_MAX_JUMP_M) {
      invalidate(`AR world moved ${jump.toFixed(1)} m while tracking recovered (${suspendReason})`);
      return;
    }
    if (window.FplacesWorldRoute?.isAttachedToCurrentScene && !window.FplacesWorldRoute.isAttachedToCurrentScene()) {
      invalidate(`AR scene was recreated (${suspendReason})`);
      return;
    }
    const reason = suspendReason;
    clearSuspension();
    trace('alignment kept', { reason, recoveredAfterMs: Math.round(elapsed), jumpM: jump == null ? null : Math.round(jump * 100) / 100 });
    updateLabel();
    window.FplacesLiveViewHud?.showAlignmentPrompt?.();
  }

  /** Signed degrees between the camera heading and the route ahead; null until aligned. */
  function facingDeltaDegrees() {
    if (!aligned() || suspended) return null;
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
  /** True while the route is about to align by itself: show "starting", not "Align". */
  function autoAlignWaiting(now = performance.now()) {
    if (sessionAligned || aligned() || suspended || !sessionReady()) { autoReadySince = null; return false; }
    sessionStartedAt ??= now;
    if (calibrationBlocker(now) != null) {
      autoReadySince = null;
      return now - sessionStartedAt < AUTO_ALIGN_START_GRACE_MS;
    }
    autoReadySince ??= now;
    return now - autoReadySince < AUTO_ALIGN_GRACE_MS;
  }
  function updateLabel() {
    const button = window.document?.getElementById('fplaces-calibrate-btn');
    if (!button) return;
    const busy = button.getAttribute?.('aria-busy') === 'true';
    const waitingForTracking = busy && button.getAttribute?.('data-align-phase') === 'tracking';
    // Shown only when (re)alignment is needed: not aligned yet, alignment lost, or the
    // arrows have been missing while facing the route. Never while navigation works.
    const isAligned = aligned() && !needsManual;
    // While suspended the arrows are expected back on their own: no button yet.
    const needed = sessionReady() && !suspended && !autoAlignWaiting() && (!isAligned || arrowsMissing);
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
    const hadAlignment = aligned();
    clearSuspension();
    needsManual = true; arrowsMissing = false; missingSince = null;
    trackingStableSince = null; normalSampleCount = 0;
    if (!alreadyInvalid) {
      // Only an alignment that existed can be "interrupted"; before the first alignment
      // the user simply has not aligned yet.
      if (hadAlignment) {
        lastInvalidReason = reason;
        trace('alignment lost', { reason, trackingStatus: status, trackingReason });
      }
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
      if (missedSamples && gap > STALL_INVALIDATE_MS && aligned() && !suspended) suspend(`Tracking updates interrupted (${Math.round(gap)} ms gap).`, now);
      else if (missedSamples && aligned() && !suspended) trace('tracking stall tolerated', { gapMs: Math.round(gap) });
      if (trackingStableSince == null || gap > TRACKING_SAMPLE_GAP_MS || previousStatus !== 'NORMAL' || previousReason === 'INITIALIZING') {
        trackingStableSince = now; normalSampleCount = 0;
      }
      normalSampleCount++;
      tryRestore(now);
    } else {
      trackingStableSince = null; normalSampleCount = 0;
      if ((next !== previousStatus || trackingReason !== previousReason) &&
          (previousStatus === 'NORMAL' || aligned())) {
        // LIMITED usually recovers in place: keep the alignment and hide the arrows.
        // LOST, INITIALIZING (a reset) and unknown states require re-alignment.
        if (next === 'LIMITED' && !initializing && aligned() && !needsManual) suspend('Tracking limited.', now);
        else invalidate(initializing ? 'AR tracking is initializing.' : `Tracking ${next.toLowerCase()}.`);
      } else if (suspended) {
        tryRestore(now); // expiry check while still degraded
      }
    }
    updateLabel();
  }
  window.FplacesSpatialAlignment = {
    observe, invalidate, suspend, facingRoute, facingDeltaDegrees, calibrationBlocker,
    isTrackingSettled: trackingSettled,
    syncButton: updateLabel,
    /**
     * A tap on Align route can align whenever tracking allows. Automatic alignment
     * ('auto') is allowed only once per AR entry, before the first alignment.
     */
    canCalibrate(mode) {
      this.checkFreshness();
      if (mode === 'auto') return this.autoAlignEligible();
      return mode === true && calibrationBlocker() == null;
    },
    calibrated(detail) {
      clearSuspension();
      sessionAligned = true;
      needsManual = false; arrowsMissing = false; missingSince = null; lastInvalidReason = null;
      trace('aligned', detail || {});
      updateLabel();
    },
    trace,
    /**
     * A new AR camera session: forget a previous session's "interrupted" state so the
     * route can be aligned automatically again once tracking settles.
     */
    resetSession(reason) {
      sessionAligned = false; sessionStartedAt = null; autoReadySince = null;
      if (!aligned()) { needsManual = false; lastInvalidReason = null; }
      trace('ar session started', { reason: reason || null });
      updateLabel();
    },
    /** Auto-align only at the start of a session, never after a loss mid-walk. */
    autoAlignEligible(now = performance.now()) {
      // needsManual is not checked: start-up tracking resets (INITIALIZING) before any
      // alignment must not cost the user the automatic alignment.
      return !sessionAligned && !aligned() && !suspended && calibrationBlocker(now) == null;
    },
    observeArrowVisibility(visible, now = performance.now()) {
      const nav = window.__fplacesNavigator;
      const remaining = nav?.distanceRemainingToDestinationMeters?.();
      // Looking away and intentional arrival clearing are not alignment failures.
      if (!sessionReady() || !trackingReady(now) || !aligned() || suspended ||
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
      const now = performance.now();
      if (suspended) tryRestore(now); // only gives up after the recovery window
      else if (aligned() && !needsManual && lastSampleAt != null && now - lastSampleAt > 3000) {
        status = 'UNKNOWN'; suspend('Tracking unavailable.', now);
      }
      updateLabel();
    },
    get suspended() { return suspended; },
    /** The route is about to align by itself (start of an AR entry): no Align card yet. */
    get autoAlignPending() { return autoAlignWaiting(); },
    get status() { return status; },
    get needsManual() { return needsManual; },
    /** The route must be (re)aligned before arrows can be trusted. */
    get needsControl() { return sessionReady() && !suspended && !autoAlignWaiting() && (needsManual || arrowsMissing || !aligned()); },
    /** Aligned and usable right now (false while suspended). */
    get aligned() { return aligned() && !needsManual && !suspended; },
    get lastInvalidReason() { return lastInvalidReason; },
    diagnosticSnapshot() {
      const delta = facingDeltaDegrees();
      return { status, trackingReason, trackingSettled: trackingSettled(), normalSampleCount,
        needsManual, arrowsMissing, aligned: aligned(), suspended, suspendReason, facingRoute: facingRoute(),
        facingDeltaDeg: delta == null ? null : Math.round(delta), blocker: calibrationBlocker(),
        sampleAgeMs: lastSampleAt == null ? null : performance.now() - lastSampleAt };
    },
  };
})();
