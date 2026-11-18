/** One tap owns a bounded alignment request; sensor readiness never needs another tap. */
(function () {
  const POLL_MS = 150;
  const TIMEOUT_MS = 20000;
  let request = null;
  let timer = null;

  function sync() {
    window.FplacesSpatialAlignment?.syncButton?.();
    window.FplacesLiveViewHud?.showAlignmentPrompt?.();
  }
  function finish(message, isError = false) {
    if (timer != null) window.clearTimeout(timer);
    timer = null;
    request = null;
    sync();
    if (message) window.FplacesLiveViewHud?.showAlignmentFeedback?.(message, isError);
  }
  function poll() {
    timer = null;
    const current = request;
    if (!current) return;
    const nav = window.__fplacesNavigator;
    if (window.__fplacesLiveViewParked || window.document?.hidden || nav?.arrived ||
        !window.FplacesCameraStart?.isStarted?.()) { finish(); return; }
    if (nav !== current.nav || nav.route !== current.route ||
        nav.route?.pathCoordinates !== current.path ||
        (nav.route?.routeVersion ?? nav.route?.version) !== current.version ||
        nav._trackedFloorId !== current.floorId) {
      finish('The route changed. Tap Align route for the new route.', true);
      return;
    }
    if (performance.now() - current.startedAt >= TIMEOUT_MS) {
      finish(`Alignment timed out. ${current.message} Tap Align route to try again.`, true);
      return;
    }
    const alignment = window.FplacesSpatialAlignment;
    current.message = alignment?.calibrationWaitMessage?.() || 'Preparing alignment. Hold your phone steady.';
    try {
      if (alignment?.canCalibrate?.(true) &&
          window.executeDemoCalibrationFlow?.({ manual: true, quiet: true, fromRequest: true }) === true) {
        finish('Alignment estimated. Check the route against your surroundings.');
        return;
      }
    } catch (error) {
      window.FplacesSpatialAlignment?.invalidate?.('Alignment failed.');
      window.FplacesArDebug?.warn?.('Alignment', 'Alignment request failed', { message: String(error) });
      finish('Could not align the route. Hold your phone steady, then try again.', true);
      return;
    }
    sync();
    timer = window.setTimeout(poll, POLL_MS);
  }

  window.FplacesAlignmentRequest = {
    get pending() { return request != null; },
    get message() { return request?.message ?? ''; },
    start() {
      if (request) return; // Repeated taps share the existing request and deadline.
      const readiness = window.FplacesArReadiness?.get?.();
      const presentation = window.FplacesArReadiness?.presentation?.();
      if (!readiness?.localizationQualified && presentation?.canAlign !== true) {
        window.FplacesLiveViewHud?.showAlignmentFeedback?.(readiness?.message || 'Indoor location is not verified. Use the map.', true);
        return;
      }
      const nav = window.__fplacesNavigator;
      if (!nav?.route?.pathCoordinates?.length || nav.arrived || window.__fplacesLiveViewParked ||
          window.document?.hidden || !window.FplacesCameraStart?.isStarted?.()) {
        window.FplacesLiveViewHud?.showAlignmentFeedback?.('Start Live View with an active route before aligning.', true);
        return;
      }
      request = { nav, route: nav.route, path: nav.route.pathCoordinates,
        version: nav.route.routeVersion ?? nav.route.version, floorId: nav._trackedFloorId,
        startedAt: performance.now(),
        message: window.FplacesSpatialAlignment?.calibrationWaitMessage?.() || 'Preparing alignment. Hold your phone steady.' };
      sync();
      timer = window.setTimeout(poll, POLL_MS); // Paint the busy state before doing work.

      // iOS motion permission must be requested from the original tap, not a timer.
      const compass = window.FplacesOrientationCompass;
      if (presentation?.group !== 'experimental' && !Number.isFinite(compass?.getRawCompassHeading?.(1500)) && compass?.requestHeadingPermission) {
        const current = request;
        let permission;
        try { permission = compass.requestHeadingPermission(); }
        catch (_) { finish('Motion access could not start. Check your browser settings and try again.', true); return; }
        Promise.resolve(permission).then(granted => {
          if (request !== current) return;
          if (granted) compass.bindHeading?.();
          else finish('Motion access is needed to align. Allow it in your browser settings, then try again.', true);
        }).catch(() => {
          if (request === current) finish('Motion access could not start. Check your browser settings and try again.', true);
        });
      }
    },
    cancel() { if (request) finish(); },
  };
  window.document?.addEventListener?.('visibilitychange', () => {
    if (window.document.hidden) window.FplacesAlignmentRequest.cancel();
  });
})();
