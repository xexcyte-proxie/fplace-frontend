/**
 * Testing aid (FPLACES_AR_CONFIG.followSteps, off by default): when the 2D step-count
 * position runs ahead of where the camera sits on the AR route — e.g. stepping in
 * place — slide the route so that position lies under the camera. Only the
 * translation changes; heading (yawOffsetDeg) and floor height are kept, so the
 * arrows advance through turns exactly as they would on a real walk.
 */
(function () {
  const DEFAULT_THRESHOLD_M = 2;
  const MIN_INTERVAL_MS = 1000;
  let lastShiftAt = -Infinity;

  function tick(camera, nav, now = Date.now()) {
    const cfg = window.FPLACES_AR_CONFIG || {};
    if (!cfg.followSteps || !camera?.position || !nav) return false;
    const anchor = window.FplacesAnchorEngine?.instance;
    if (!anchor?.isCalibrated || !anchor.ground) return false;
    if (window.FplacesSpatialAlignment && window.FplacesSpatialAlignment.aligned === false) return false;
    if (now - lastShiftAt < MIN_INTERVAL_MS) return false;
    const snap = nav.getDisplaySnap?.();
    if (!Number.isFinite(snap?.latitude) || !Number.isFinite(snap?.longitude)) return false;
    if (snap.floorId != null && anchor.ground.floorId != null && snap.floorId !== anchor.ground.floorId) return false;
    const { x: cx, z: cz } = camera.position;
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return false;
    const target = anchor.convertToSLAMSpace({ latitude: snap.latitude, longitude: snap.longitude });
    const gapM = Math.hypot(target.x - cx, target.z - cz);
    const threshold = Number.isFinite(cfg.followStepsThresholdM) && cfg.followStepsThresholdM > 0
      ? cfg.followStepsThresholdM : DEFAULT_THRESHOLD_M;
    if (!(gapM > threshold)) return false;

    const ground = anchor.ground;
    window.FplacesWorldRoute?.invalidate?.('step-follow');
    const ok = window.FplacesAnchorEngine.calibrate(
      { latitude: snap.latitude, longitude: snap.longitude },
      {
        yawOffsetDeg: anchor.yawOffsetDeg,
        slamX: cx,
        slamZ: cz,
        groundY: ground.y,
        groundKind: ground.kind,
        floorId: ground.floorId,
      },
    );
    if (!ok) return false;
    lastShiftAt = now;
    window.FplacesArDebug?.log?.('StepFollow', 'Route moved under camera (test mode)', {
      gapM: Math.round(gapM * 10) / 10,
      alongM: snap.distanceAlongPathMeters != null ? Math.round(snap.distanceAlongPathMeters * 10) / 10 : null,
      anchorRevision: anchor.revision,
    });
    window.FplacesWorldRoute?.setRoute?.(nav);
    return true;
  }

  window.FplacesStepFollow = {
    tick,
    reset() { lastShiftAt = -Infinity; },
  };
})();
