/** Explicit opt-in development capture. No console/network output; bounded memory. */
(function () {
  let enabled = new URLSearchParams(window.location?.search || '').get('arTrailDebug') === '1';
  const records = [];
  const routes = new Map();
  const observationTimes = new Map();
  let lastRoute = null, routeKey = null;
  const capacity = 512;
  let lastSample = -Infinity;
  let progress = null;
  let frustum, matrix, position, rotation, quaternion;
  const visibility = new Map();
  const depthVisibility = new Map();
  function record(type, data) {
    if (!enabled) return;
    if (records.length === capacity) records.shift();
    records.push(JSON.parse(JSON.stringify({ timeMs: performance.now(), epochMs: Date.now(),
      session: window.FplacesArSession?.envelope?.() ?? null, routeKey, type, ...data })));
  }
  function captureRoute(route) {
    if (!enabled || !route?.pathCoordinates?.length || route === lastRoute) return;
    lastRoute = route;
    routeKey = `${route.routeId}|${route.routeVersion}|${window.FplacesGeoMath?.pathGeometryHash?.(route.pathCoordinates)}`;
    if (routes.has(routeKey)) return;
    if (route.pathCoordinates.length > 10000) { record('capture-limit', { reason: 'route exceeds 10000 points' }); return; }
    if (routes.size >= 4) {
      const oldest = routes.keys().next().value; routes.delete(oldest);
      for (let i = records.length - 1; i >= 0; i--) if (records[i].routeKey === oldest) records.splice(i, 1);
    }
    routes.set(routeKey, JSON.parse(JSON.stringify({ routeId: route.routeId, routeVersion: route.routeVersion,
      mapId: route.mapId, pathCoordinates: route.pathCoordinates, maneuvers: route.maneuvers, legs: route.legs })));
    record('route-revision', { points: route.pathCoordinates.length });
  }
  function navigation(progress) {
    if (!enabled) return;
    const nav = window.__fplacesNavigator;
    captureRoute(nav?.route);
    record('navigation', { alongPathMeters: progress.alongPathMeters, complete: progress.routeSimulationComplete,
      navigationSequence: progress.navigationSequence, navigationSyncReason: nav?._navigationSyncReason ?? null,
      parentLive:nav?.isParentLiveAuthority?.() === true, parentReliable:nav?._guidanceParentReliable === true,
      experimentalEnabled:window.FPLACES_AR_CONFIG?.experimentalGpsAr === true,
      committedSegmentIndex: nav?.spatial?.committed?.segmentIndex,
      facing: { headingDegrees: window.FplacesOrientationCompass?.getDeviceHeading?.() ?? null,
        rawCameraYaw: window.FplacesSlamHeading?.getRawYawDegrees?.(window.__fplacesXrCamera) ?? null,
        targetBearingDegrees: nav?.getTargetBearingDegrees?.() ?? null,
        deltaDegrees: nav?.getAlignmentDeltaDegrees?.(window.FplacesOrientationCompass?.getDeviceHeading?.()) ?? null },
      spatial: nav?.spatial ?? null,
      heading: window.FplacesOrientationCompass?.getHeadingObservation?.() ?? null,
      tracking: window.FplacesSpatialAlignment?.diagnosticSnapshot?.() ?? null,
      readiness: window.FplacesArReadiness?.get?.() ?? null,
      presentation: window.FplacesArReadiness?.presentation?.() ?? null,
      worldSessionId: window.FplacesArReadiness?.worldSessionId,
      cameraReady: !!(window.FplacesCameraStart?.isStarted?.() && !window.__fplacesLiveViewParked && !window.document?.hidden),
      engineReady: !!(window.__fplacesXrCamera && window.__fplacesXrScene),
      trackingReady: window.FplacesSpatialAlignment?.isVisualTrackingStable?.() === true,
      sessionError: window.FplacesArSession?.state === 'error',
      anchor: anchorSnapshot(),
      camera: window.__fplacesXrCamera ? { position: { ...window.__fplacesXrCamera.position },
        rotation: { x: window.__fplacesXrCamera.rotation?.x, y: window.__fplacesXrCamera.rotation?.y, z: window.__fplacesXrCamera.rotation?.z } } : null,
      maneuverIndex: nav?.maneuverIndex, instruction: nav?.getRouteInstruction?.(), floorId: nav?._trackedFloorId,
      decision: window.FplacesRouteGeometry?.routeDecision?.(nav?.route?.pathCoordinates, progress.alongPathMeters, nav?.spatial?.floor?.floorId),
    });
  }
  function anchorSnapshot() {
    const a = window.FplacesAnchorEngine?.instance;
    return a ? { isCalibrated:a.isCalibrated, origin: a.origin, yawOffsetDeg: a.yawOffsetDeg, slamOriginX: a.slamOriginX,
      slamOriginZ: a.slamOriginZ, ground: a.ground, registration: a.registration, revision: a.revision } : null;
  }
  function sample(camera, group, now) {
    if (!enabled || now - lastSample < 200) return;
    lastSample = now;
    const T = window.THREE;
    if (!frustum && T?.Frustum) {
      frustum = new T.Frustum(); matrix = new T.Matrix4(); position = new T.Vector3();
      rotation = new T.Euler(0, 0, 0, 'YXZ'); quaternion = new T.Quaternion();
    }
    const canProject = !!(frustum && camera?.projectionMatrix && camera?.matrixWorldInverse);
    if (canProject) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      camera.getWorldPosition(position); camera.getWorldQuaternion(quaternion);
      rotation.setFromQuaternion(quaternion, 'YXZ');
    }
    const arrows = (group?.children || []).map(child => {
      let insideFrustum = null;
      if (canProject) {
        child.updateWorldMatrix(true, true);
        insideFrustum = false;
        child.traverse(obj => { if (obj.isMesh && frustum.intersectsObject(obj)) insideFrustum = true; });
      }
      const id = child.userData.trailInstanceId;
      const state = `${child.visible}:${insideFrustum}`;
      const previous = visibility.get(id);
      if (!previous || state !== previous.state) {
        record('visibility', { id, visible: child.visible, insideFrustum,
          reason: !child.visible ? 'camera-depth-fade' : insideFrustum === false ? 'outside-frustum' : 'in-view',
          intervalMs: previous ? now - previous.at : null });
        visibility.set(id, { state, at: now });
      }
      return { id, slot: child.userData.segmentKey, alongM: child.userData.alongM,
        position: { x: child.position.x, y: child.position.y, z: child.position.z },
        rotation: { x: child.rotation.x, y: child.rotation.y, z: child.rotation.z },
        scale: { x: child.scale.x, y: child.scale.y, z: child.scale.z },
        cameraDistanceM: camera?.position ? Math.hypot(child.position.x - camera.position.x,
          child.position.y - camera.position.y, child.position.z - camera.position.z) : null,
        visible: child.visible, insideFrustum, opacity: child.children[0]?.material?.opacity ?? null };
    });
    const nav = window.__fplacesNavigator;
    record('sample', {
      camera: camera ? { position: canProject ? { x: position.x, y: position.y, z: position.z } : { ...camera.position },
        yaw: canProject ? rotation.y : null, pitch: canProject ? rotation.x : null, roll: canProject ? rotation.z : null } : null,
      progress, parentAlongM: nav?._authoritativeAlongPathM ?? window.__fplacesNavigationProgress?.alongPathMeters ?? null,
      displayAlongM: nav?._displayAlongPathM ?? null,
      fusedAlongM: window.FplacesSlamPose?.getDiagnosticAlongPathMeters?.() ?? null,
      route: window.FplacesWorldRoute?.getDiagnosticIdentity?.() ?? null,
      calibration: { valid: !!window.FplacesAnchorEngine?.isCalibrated, revision: window.FplacesAnchorEngine?.instance?.revision ?? null },
      scaleMode: window.__fplacesXrScaleMode ?? 'unconfigured',
      groundY: window.FplacesAnchorEngine?.instance?.ground?.y ?? null,
      presentation: window.FplacesArReadiness?.presentation?.() ?? null,
      anchor: anchorSnapshot(),
      trackingStatus: window.FplacesSpatialAlignment?.status ?? 'UNKNOWN', arrows,
    });
  }
  window.FplacesTrailDiagnostics = {
    get enabled() { return enabled; },
    setEnabled(value) { enabled = value === true; records.length = 0; routes.clear(); observationTimes.clear(); lastRoute = null; routeKey = null;
      visibility.clear(); depthVisibility.clear(); lastSample = -Infinity; progress = null; },
    record, sample, navigation,
    observation(type, data) {
      if (!enabled || performance.now() - (observationTimes.get(type) ?? -Infinity) < 200) return;
      observationTimes.set(type, performance.now()); record(type, data);
    },
    depthChanged(child, now) {
      if (!enabled) return;
      const id = child.userData.trailInstanceId;
      const previous = depthVisibility.get(id);
      if (!previous || previous.visible !== child.visible) {
        record('depth-visibility', { id, visible: child.visible, reason: 'camera-depth-fade',
          intervalMs: previous ? now - previous.at : null });
        depthVisibility.set(id, { visible: child.visible, at: now });
      }
    },
    progress(value) { if (enabled) progress = { ...progress, ...value }; },
    removed(child, reason) {
      if (!enabled) return;
      record('remove', { id: child.userData.trailInstanceId, slot: child.userData.segmentKey, alongM: child.userData.alongM, reason });
      visibility.delete(child.userData.trailInstanceId);
      depthVisibility.delete(child.userData.trailInstanceId);
    },
    export() {
      const cfg = window.FPLACES_AR_CONFIG || {};
      return JSON.stringify({ schemaVersion: 2, angleUnit: 'radians',
        runtime: { expectedBuildId:new URLSearchParams(window.location?.search || '').get('build'),
          childBuildId:cfg.buildId, protocolVersion:window.FplacesArSession?.envelope?.().protocolVersion ?? null,
          scripts:Array.from(window.document?.scripts || []).map(script=>script.src).filter(Boolean).slice(0,64),
          serviceWorkerController:window.navigator?.serviceWorker?.controller?.scriptURL ?? null },
        config: { buildId: cfg.buildId, useGpsProgress: cfg.useGpsProgress, useWorldRoute: cfg.useWorldRoute,
          trackingSettleMs: cfg.trackingSettleMs, initialTrackingSettleMs: cfg.initialTrackingSettleMs, groundOffsetM: cfg.groundOffsetM,
          estimatedCameraHeightM:cfg.estimatedCameraHeightM, experimentalGpsAr:cfg.experimentalGpsAr,
          scaleMode: window.__fplacesXrScaleMode }, routes: Object.fromEntries(routes), records }, null, 2);
    },
    replay(capture) {
      const data = typeof capture === 'string' ? JSON.parse(capture) : capture;
      if (data.schemaVersion !== 2 || !data.routes || !Array.isArray(data.records) || data.records.length > capacity) throw new Error('Unsupported diagnostic capture');
      return data.records.filter(r => r.type === 'navigation').map(r => {
        const route = data.routes[r.routeKey];
        if (!route) throw new Error('Missing route geometry for replay');
        const input = { now: r.epochMs, route, spatial: r.spatial, heading: r.heading,
            sessionError: r.sessionError, navigationSyncReason: r.navigationSyncReason,
            cameraReady: r.cameraReady, engineReady:r.engineReady, trackingReady: r.trackingReady, registration: r.anchor?.registration,
            worldSessionId: r.worldSessionId, arrived: r.complete === true,
            parentLive:r.parentLive, parentReliable:r.parentReliable, calibrated:r.anchor?.isCalibrated,
            experimentalEnabled:r.experimentalEnabled };
        const readiness = window.FplacesSpatialContract.evaluate(input);
        return { timeMs: r.timeMs, navigationSequence: r.navigationSequence,
          decision: window.FplacesRouteGeometry.routeDecision(route.pathCoordinates, r.alongPathMeters, r.spatial?.floor?.floorId),
          readiness, presentation:window.FplacesSpatialContract.presentation(readiness,input) };
      });
    },
  };
})();
