/** Runtime adapter for the shared evidence policy; never writes navigation or anchors. */
(function () {
  let worldSessionId = 0;
  window.FplacesArReadiness = {
    beginWorldSession() { worldSessionId += 1; return worldSessionId; },
    get worldSessionId() { return worldSessionId; },
    presentation() {
      const nav = window.__fplacesNavigator;
      return window.FplacesSpatialContract.presentation(this.get(), {
        now:Date.now(), route:nav?.route, spatial:nav?.spatial,
        parentStatus:nav?._guidanceParentStatus, parentLive:nav?.isParentLiveAuthority?.() === true,
        parentReliable:nav?._guidanceParentReliable === true,
        experimentalEnabled:window.FPLACES_AR_CONFIG?.experimentalGpsAr === true,
        arrived:nav?.arrived === true, calibrated:window.FplacesAnchorEngine?.instance?.isCalibrated === true,
        registration:window.FplacesAnchorEngine?.instance?.registration, worldSessionId,
      });
    },
    get() {
      const nav = window.__fplacesNavigator;
      const readiness = window.FplacesSpatialContract.evaluate({
        now: Date.now(), route: nav?.route ?? null, spatial: nav?.spatial ?? null,
        sessionError: window.FplacesArSession?.state === 'error',
        navigationSyncReason: nav?.isParentLiveAuthority?.() ? nav._navigationSyncReason : null,
        heading: window.FplacesOrientationCompass?.getHeadingObservation?.() ?? null,
        cameraReady: !!(window.FplacesCameraStart?.isStarted?.() &&
          !window.__fplacesLiveViewParked && !window.document?.hidden),
        engineReady: !!(window.__fplacesXrCamera && window.__fplacesXrScene),
        trackingReady: window.FplacesSpatialAlignment?.isVisualTrackingStable?.() === true,
        registration: window.FplacesAnchorEngine?.instance?.isCalibrated
          ? window.FplacesAnchorEngine.instance.registration : null,
        worldSessionId, arrived: nav?.arrived === true,
      });
      const progress = window.__fplacesNavigationProgress;
      const arrival = progress?.arrival;
      // A parent user confirmation changes arrival copy only. It never
      // qualifies localization, registration, calibration or world arrows.
      if (nav?.isParentLiveAuthority?.() && nav.arrived && progress?.routeSimulationComplete === true &&
          arrival?.status === 'confirmed' && arrival.basis === 'user-confirmed' &&
          progress.routeId === nav.route?.routeId && progress.routeVersion === nav.route?.routeVersion &&
          arrival.routeId === progress.routeId && arrival.routeVersion === progress.routeVersion) {
        return { ...readiness, arrivalPresentation: 'arrived' };
      }
      return readiness;
    },
    registrationEvidence() {
      const nav = window.__fplacesNavigator;
      if (!this.get().canCalibrate) return null;
      return { mode: 'absolute-heading', worldSessionId, mapId: nav.route.mapId,
        evidenceId: nav.spatial.qualification.evidenceId, floorId: nav.spatial.floor.floorId,
        headingReference: 'true' };
    },
  };
})();
