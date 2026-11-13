/** Tracking and visual recovery gate. Never changes navigation progress. */
(function () {
  const HEADING_MAX_AGE_MS = 1500;
  const FACING_TOLERANCE_DEG = 30;
  const FACING_STABLE_MS = 300;
  const MISSING_ARROW_MS = 800;
  let status = 'UNKNOWN';
  let normalSince = null;
  let previousPose = null;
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
    return status === 'NORMAL' && lastSampleAt != null && now - lastSampleAt <= 3000;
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
    const pending = window.FplacesAlignmentRequest?.pending === true;
    const active = nav?.route?.pathCoordinates?.length && !nav.arrived &&
      window.FplacesCameraStart?.isStarted?.() && !window.__fplacesLiveViewParked;
    const guidanceVisible = findingDirection && active;
    const show = (pending && active) || guidanceVisible || ((needsManual || arrowsMissing) && sessionReady() && trackingReady(now) &&
      facing && now - facingSince >= FACING_STABLE_MS);
    const button = window.document?.getElementById('fplaces-calibrate-btn');
    if (!button) return;
    button.hidden = !show;
    // A reused iframe/button may retain legacy inline hiding after park/recovery.
    if (button.style) { button.style.display = ''; button.style.visibility = 'visible'; button.style.opacity = '1'; }
    button.disabled = pending;
    button.setAttribute?.('aria-busy', String(pending));
    button.textContent = pending ? 'Aligning route…' : 'Align route';
    button.title = pending ? window.FplacesAlignmentRequest.message : guidanceVisible
      ? 'Face the path and tap to align the route. Fresh heading and tracking are required.'
      : 'Facing the route. Tap to realign arrows at your current route progress.';
  }
  function invalidate(reason) {
    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.record('alignment-invalidated', { reason, trackingStatus: status });
    const alreadyInvalid = needsManual && !window.FplacesAnchorEngine?.isCalibrated;
    previousPose = null;
    needsManual = true; arrowsMissing = false; missingSince = null; driftSince = null;
    if (!alreadyInvalid) {
      window.FplacesAnchorEngine?.reset?.();
      window.FplacesWorldRoute?.invalidate?.(reason);
      window.FplacesSlamPose?.deactivate?.();
    }
    updateLabel();
    window.FplacesLiveViewHud?.showAlignmentPrompt?.();
  }
  function observe(next) {
    if (!['NORMAL', 'LIMITED', 'LOST', 'UNAVAILABLE', 'UNKNOWN'].includes(next)) return;
    if (lastSampleAt != null && performance.now() - lastSampleAt > 3000) normalSince = null;
    lastSampleAt = performance.now();
    if (next !== 'NORMAL' && next !== status &&
        (status === 'NORMAL' || window.FplacesAnchorEngine?.isCalibrated)) invalidate('Tracking interrupted.');
    if (next !== 'NORMAL') normalSince = null;
    else if (status !== 'NORMAL' || normalSince == null) normalSince = performance.now();
    status = next;
    checkHeadingDrift(performance.now());
    // Heading can change while tracking status remains NORMAL.
    updateLabel();
  }
  window.FplacesSpatialAlignment = {
    observe, invalidate, facingRoute,
    observePose(camera) {
      const anchor = window.FplacesAnchorEngine?.instance;
      const p = camera?.position;
      const now = performance.now();
      if (!anchor?.isCalibrated || !trackingReady(now) || !p ||
          ![p.x, p.y, p.z].every(Number.isFinite)) { previousPose = null; return; }
      const current = { x: p.x, y: p.y, z: p.z, at: now, revision: anchor.revision };
      const previous = previousPose;
      previousPose = current;
      if (!previous || previous.revision !== current.revision) return;
      const dt = now - previous.at;
      const distance = Math.hypot(p.x - previous.x, p.y - previous.y, p.z - previous.z);
      // A meter in a tenth of a second is a discontinuity, not normal walking.
      // Ignore long frame gaps and deliberate calibration in a new world frame.
      if (dt > 0 && dt <= 100 && distance > 1) {
        window.FplacesTrailDiagnostics?.record?.('pose-discontinuity', { distanceM: distance, elapsedMs: dt });
        invalidate('Camera position changed suddenly. Realign the route.');
        window.FplacesLiveViewHud?.showAlignmentFeedback?.('Camera position changed suddenly. Hold still, face the path, then tap Align route.', true);
      }
    },
    syncButton: updateLabel,
    setFindingDirection(visible) { findingDirection = !!visible; updateLabel(); },
    calibrationWaitMessage() {
      const now = performance.now();
      if (!sessionReady()) return 'Preparing the camera and route.';
      if (!trackingReady(now)) return 'Finding your surroundings. Move your phone slowly over a well-lit area.';
      if (window.__fplacesXrScaleMode === 'absolute' && !this.isVisualTrackingStable())
        return 'Steadying the arrows. Hold your phone still.';
      const heading = window.FplacesOrientationCompass?.getRawCompassHeading?.(HEADING_MAX_AGE_MS);
      if (!Number.isFinite(heading)) return 'Finding your direction. Hold the phone steady and allow motion access if asked.';
      if (!compassReliable()) return 'Improving compass accuracy. Move away from metal.';
      if (!facingRoute()) return 'Face the path shown on the map. Alignment will finish automatically.';
      return 'Placing the arrows. Hold your phone steady.';
    },
    calibrationBlockReason(manual) {
      this.checkFreshness();
      const nav = window.__fplacesNavigator;
      if (!window.FplacesCameraStart?.isStarted?.()) return 'Start the camera before aligning the route.';
      if (!nav?.route?.pathCoordinates?.length) return 'Wait for the map route to load, then tap Align route.';
      if (nav.arrived) return 'Navigation is complete.';
      if (!sessionReady()) return 'Camera is getting ready. Try Align route again shortly.';
      if (!trackingReady(performance.now())) return 'Camera tracking is not ready. Move your phone slowly over a well-lit, textured area, then retry.';
      if (window.__fplacesXrScaleMode === 'absolute' && !this.isVisualTrackingStable())
        return 'Let camera tracking settle. Move the phone slowly, then tap Align route.';
      if (needsManual && manual !== true) return 'Tap Align route to restore alignment.';
      if (manual === true) {
        const heading = window.FplacesOrientationCompass?.getRawCompassHeading?.(HEADING_MAX_AGE_MS);
        if (!Number.isFinite(heading)) return 'Compass heading unavailable. Allow motion access and hold the phone steady, then retry.';
        if (!compassReliable()) return 'Compass accuracy is low. Move away from metal and calibrate your phone compass, then retry.';
        if (!Number.isFinite(nav.getTargetBearingDegrees?.())) return 'Route direction is unavailable. Wait for the map route, then retry.';
        if (!facingRoute()) return 'Face the direction of the path shown on the map, then tap Align route.';
      }
      return null;
    },
    canCalibrate(manual) { return this.calibrationBlockReason(manual) == null; },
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
        normalSince = null; status = 'UNKNOWN'; invalidate('Tracking unavailable.');
      }
      updateLabel();
    },
    isVisualTrackingStable() {
      const now = performance.now();
      return trackingReady(now) && normalSince != null && now - normalSince >=
        (window.FPLACES_AR_CONFIG?.trackingSettleMs ?? 1000);
    },
    get status() { return status; },
    get needsManual() { return needsManual; },
    get needsControl() { return needsManual || arrowsMissing; },
    diagnosticSnapshot() {
      return { status, needsManual, arrowsMissing, facingRoute: facingRoute(), sampleAgeMs: lastSampleAt == null ? null : performance.now() - lastSampleAt };
    },
  };
})();
