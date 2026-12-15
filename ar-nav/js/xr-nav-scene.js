/**
 * 8th Wall camera pipeline + map-anchored world route (demo-grade floor AR).
 */
(function () {
  if (window.__fplacesArDesktopBlocked) return;
  const SLOG = () => window.FplacesSlamDiagnostics;
  let manualAlignmentPending = false;

  function setAlignmentBusy(button, busy, phase = 'aligning') {
    button.disabled = busy;
    button.setAttribute('aria-busy', String(busy));
    button.setAttribute('data-align-phase', busy ? phase : 'idle');
    button.textContent = busy ? phase === 'tracking' ? 'Hold phone steady…' : 'Aligning…' : 'Align route';
  }

  async function alignFromButton(button) {
    if (manualAlignmentPending) return false;
    manualAlignmentPending = true;
    window.FplacesSpatialAlignment?.trace?.('align tapped', { blocker: window.FplacesSpatialAlignment?.calibrationBlocker?.() ?? null });
    setAlignmentBusy(button, true);
    const nav = window.__fplacesNavigator;
    const route = nav?.route;
    const scene = window.__fplacesXrScene;
    const camera = window.__fplacesXrCamera;
    const stillCurrent = () => nav === window.__fplacesNavigator && route && nav.route === route && !nav.arrived &&
      scene === window.__fplacesXrScene && camera === window.__fplacesXrCamera &&
      window.FplacesCameraStart?.isStarted?.() && !window.__fplacesLiveViewParked;
    try {
      // Give the loading state a painted frame before rebuilding route meshes.
      await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
      const waitingSince = performance.now();
      while (!window.FplacesSpatialAlignment?.isTrackingSettled?.()) {
        if (!stillCurrent()) return false;
        if (performance.now() - waitingSince >= 5000) {
          window.FplacesSpatialAlignment?.trace?.('align refused', { reason: 'tracking-did-not-settle-in-5s',
            blocker: window.FplacesSpatialAlignment?.calibrationBlocker?.() ?? null });
          window.FplacesLiveViewHud?.setStatus?.('AR tracking is still settling. Hold your phone steady, then try Align route again.', true);
          return false;
        }
        setAlignmentBusy(button, true, 'tracking');
        await new Promise(resolve => window.requestAnimationFrame(resolve));
      }
      if (!stillCurrent()) return false;
      setAlignmentBusy(button, true);
      return await window.executeDemoCalibrationFlow?.({ manual: true });
    } catch (error) {
      window.FplacesSpatialAlignment?.invalidate?.('Route alignment failed.');
      window.FplacesArDebug?.warn?.('XR', 'Route alignment failed', { error: String(error) });
      window.FplacesLiveViewHud?.setStatus?.('Unable to align the route. Hold your phone steady and try again.', true);
      return false;
    } finally {
      manualAlignmentPending = false;
      setAlignmentBusy(button, false);
      window.FplacesSpatialAlignment?.syncButton?.();
    }
  }

  /**
   * Below this horizontal share of the camera's view direction the phone points at the
   * floor or ceiling and its yaw says little about the walking direction (0.5 = within
   * 60 degrees of level). Estimate.
   */
  const AUTO_ALIGN_MIN_LEVEL = 0.5;
  let autoAlignWaitTraced = false;
  let lastAutoAlignFailureAt = -Infinity;

  /**
   * Automatic start-up alignment: the same corridor alignment as the Align route button,
   * run once per AR entry as soon as the route is loaded and tracking has settled. It
   * assumes the phone points the way the user will walk when AR opens (as the button
   * does); Re-align stays available. Never runs after an alignment was lost mid-walk.
   */
  function tryAutoAlign(camera) {
    const gate = window.FplacesSpatialAlignment;
    if (manualAlignmentPending || !gate?.autoAlignEligible?.()) return false;
    if (performance.now() - lastAutoAlignFailureAt < 1000) return false;
    const dir = camera?.getWorldDirection?.(new window.THREE.Vector3());
    const level = dir ? Math.hypot(dir.x, dir.z) : null;
    if (level == null || !(level >= AUTO_ALIGN_MIN_LEVEL)) {
      if (!autoAlignWaitTraced) {
        autoAlignWaitTraced = true;
        gate.trace?.('auto-align waiting', { reason: 'camera-not-level', level: level == null ? null : Math.round(level * 100) / 100 });
      }
      return false;
    }
    autoAlignWaitTraced = false;
    let ok = false;
    try {
      ok = window.executeDemoCalibrationFlow?.({ auto: true }) === true;
    } catch (error) {
      window.FplacesArDebug?.warn?.('XR', 'Automatic alignment failed', { error: String(error) });
    }
    if (!ok) lastAutoAlignFailureAt = performance.now();
    gate.trace?.(ok ? 'auto-aligned' : 'auto-align failed', { level: Math.round(level * 100) / 100 });
    return ok;
  }

  function injectCalibrationUi() {
    if (
      new URLSearchParams(window.location.search).get('preload') === '1' &&
      !window.__fplacesLiveViewRequested
    ) {
      return;
    }

    const existing = document.getElementById('fplaces-calibrate-btn');
    const btn = existing || document.createElement('button');
    btn.id = 'fplaces-calibrate-btn';
    btn.type = 'button';
    btn.className = 'calibrate-ar-btn';
    if (!manualAlignmentPending) {
      setAlignmentBusy(btn, false);
      btn.hidden = true;
    }
    if (!btn.__fplacesAlignBound) {
      btn.addEventListener('click', () => alignFromButton(btn));
      btn.__fplacesAlignBound = true;
    }
    if (!existing) document.body.appendChild(btn);
    window.FplacesSpatialAlignment?.syncButton?.();
  }

  function resolveCalibrationAnchor(nav) {
    const route = nav?.route || window.fplacesActiveRoute;
    const path = route?.pathCoordinates || [];
    if (!path.length) return null;

    const displaySnap = nav?.getDisplaySnap?.();
    if (displaySnap?.latitude != null && displaySnap?.longitude != null) {
      return {
        latitude: displaySnap.latitude,
        longitude: displaySnap.longitude,
        floorId: displaySnap.floorId,
        distanceAlongPathMeters: displaySnap.distanceAlongPathMeters ?? 0,
      };
    }

    // Before the first 2D progress arrives, anchor at the route start.
    const fallback = path[0];
    return {
      latitude: fallback.latitude,
      longitude: fallback.longitude,
      floorId: fallback.floorId,
      distanceAlongPathMeters: fallback.distanceAlongPathMeters ?? 0,
    };
  }

  /**
   * Corridor alignment: the camera's current facing is declared to be the route
   * direction at the user's committed 2D position. No compass is involved.
   * `yawOffsetDeg` is the SLAM yaw of true north: geographic bearing b renders at
   * SLAM yaw b + yawOffsetDeg. Returns null when the camera yaw is unusable.
   */
  /**
   * The real floor height under the user, from the tracking engine's hit test at
   * several points in the lower half of the view. Hits must lie 0.4-2.2 m below the
   * camera and at least two must agree within 15 cm. Returns null when the engine
   * cannot see the floor (the caller then estimates from typical phone height).
   * Arrows placed on a guessed floor that is off by tens of centimetres appear to
   * shrink and slide as the user walks (parallax).
   */
  const FLOOR_SAMPLE_POINTS = [[0.5, 0.7], [0.5, 0.8], [0.4, 0.85], [0.6, 0.85], [0.5, 0.92]];
  function detectFloorY(cam) {
    const hitTest = window.XR8?.XrController?.hitTest;
    if (typeof hitTest !== 'function' || !cam?.position) return null;
    const ys = [];
    for (const [x, y] of FLOOR_SAMPLE_POINTS) {
      let hits = [];
      try { hits = hitTest.call(window.XR8.XrController, x, y, ['DETECTED_SURFACE', 'ESTIMATED_SURFACE', 'FEATURE_POINT']) || []; } catch (_) { hits = []; }
      for (const hit of hits) {
        const hy = hit?.position?.y;
        const drop = cam.position.y - hy;
        if (Number.isFinite(hy) && drop >= 0.4 && drop <= 2.2) { ys.push(hy); break; }
      }
    }
    if (ys.length < 2) return null;
    ys.sort((a, b) => a - b);
    const median = ys[Math.floor(ys.length / 2)];
    const agreeing = ys.filter((y) => Math.abs(y - median) <= 0.15);
    if (agreeing.length < 2) return null;
    return { y: agreeing.reduce((sum, y) => sum + y, 0) / agreeing.length, samples: agreeing.length };
  }

  function resolveWorldAlignment(cam, routeBearingDeg) {
    const rawYaw = window.FplacesSlamHeading?.getRawYawDegrees?.(cam);
    if (rawYaw == null || Number.isNaN(rawYaw)) return null;
    if (routeBearingDeg == null || !Number.isFinite(routeBearingDeg)) return null;
    const headingDeg = ((routeBearingDeg % 360) + 360) % 360;
    return { headingDeg, yawOffsetDeg: rawYaw - headingDeg, rawYawDeg: rawYaw, headingSource: 'corridor' };
  }

  function resetXrSessionFlags() {
    window.__fplacesCameraSessionNotified = false;
    window.__fplacesXrSessionActive = false;
    window.__fplacesXrAwaitingOnStart = false;
  }

  let previewFallbackTimer = null;

  function schedulePreviewFallbackIfStillBroken(reason, delayMs) {
    if (previewFallbackTimer != null) return;
    previewFallbackTimer = window.setTimeout(() => {
      previewFallbackTimer = null;
      if (window.__fplacesXrScene && window.__fplacesXrCamera) return;
      fallbackToPreviewCamera(reason);
    }, delayMs ?? 4000);
  }

  async function fallbackToPreviewCamera(reason) {
    if (window.__fplacesPreviewFallbackDone) return;
    const video = document.getElementById('camera');
    if (video?.srcObject && window.FplacesCameraStart?.isStarted?.()) {
      SLOG()?.log?.('cameraFallback', 'Preview already active - skipping fallback', { reason });
      return;
    }
    if (!window.__fplacesXrAttempted && !window.FplacesCameraStart?.isStarted?.()) return;
    window.__fplacesPreviewFallbackDone = true;
    SLOG()?.log?.('cameraFallback', 'Recovering SLAM instead of compass', { reason });
    window.FplacesCameraStart?.resetForXrRetry?.();
    window.__fplacesArMode = 'slam';
    document.body.classList.remove('lv-compass-camera');
    document.body.classList.add('lv-slam-active');
    window.FplacesLiveViewHud?.setTrackingMode?.('slam-loading', 'Resuming AR…');
    window.__fplacesRecoverSlam?.(reason);
  }

  window.__fplacesFallbackToPreviewCamera = fallbackToPreviewCamera;

  /**
   * Runs every AR frame, so it only touches the DOM when something differs:
   * per-frame class/style writes force Safari to recalculate page styles.
   */
  function setStylesIfChanged(el, styles) {
    if (!el) return;
    for (const key in styles) if (el.style[key] !== styles[key]) el.style[key] = styles[key];
  }
  const SLAM_FEED_STYLES = { display: 'block', visibility: 'visible', opacity: '1', zIndex: '1', pointerEvents: 'none' };

  function showSlamCameraDomLayers() {
    const body = document.body.classList;
    for (const name of ['lv-compass-camera', 'lv-slam-video-display', 'lv-slam-preview-visible']) {
      if (body.contains(name)) body.remove(name);
    }
    if (!body.contains('lv-slam-active')) body.add('lv-slam-active');
    window.__fplacesArMode = 'slam';
    window.__fplacesSlamVideoDisplay = false;
    setStylesIfChanged(document.getElementById('camera'), { display: 'none' });
    setStylesIfChanged(document.getElementById('camerafeed'), SLAM_FEED_STYLES);
  }

  function readXrThreeScene() {
    return window.FplacesXrRendererPatch?.readXrScene?.() ?? null;
  }

  function ensureCameraFeedVisible(scene, camera, THREE, renderer) {
    showSlamCameraDomLayers();
    setStylesIfChanged(renderer?.domElement, { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'none' });
    window.__fplacesCameraTextureApplied = !!window.__fplacesUseCameraTextureBg;
    const isDesktop = window.FplacesXrRendererPatch?.isDesktopDev?.() ?? false;
    SLOG()?.logCheck?.(
      'camera-feed-layer',
      true,
      isDesktop
        ? 'SLAM canvas visible - desktop cameraTexture background (single XR8 camera)'
        : 'SLAM canvas visible - GlTextureRenderer + clearDepth-only THREE overlay',
      {
        isDesktop,
        customThreePipeline: false,
        useCameraTextureBg: !!window.__fplacesUseCameraTextureBg,
        slamVideoDisplay: !!window.__fplacesSlamVideoDisplay,
        rendererAutoClear: renderer?.autoClear ?? null,
      },
    );
    return true;
  }

  function notifyCameraSessionStarted() {
    if (!window.__fplacesXrScene || !window.__fplacesXrCamera) {
      return false;
    }
    if (window.__fplacesCameraSessionNotified) return true;

    window.__fplacesCameraSessionNotified = true;
    window.__fplacesXrAwaitingOnStart = false;
    window.__fplacesXrSessionActive = true;

    const video = document.getElementById('camera');
    if (video?.srcObject) {
      const stream = video.srcObject;
      stream.getTracks?.().forEach((track) => track.stop());
      video.srcObject = null;
    }
    if (video) video.style.display = 'none';

    const xr = readXrThreeScene();
    ensureCameraFeedVisible(
      window.__fplacesXrScene,
      window.__fplacesXrCamera,
      window.THREE,
      xr?.renderer,
    );

    window.FplacesCameraStart?.markStarted?.();
    window.__fplacesOnCameraStarted?.();
    scheduleCameraFeedHealthCheck();
    const feed = document.getElementById('camerafeed');
    SLOG()?.log?.('camera', 'XR camera feed visible', {
      feedW: feed?.width,
      feedH: feed?.height,
      clientW: feed?.clientWidth,
      clientH: feed?.clientHeight,
      customThreePipeline: false,
      useCameraTextureBg: !!window.__fplacesUseCameraTextureBg,
      slamVideoDisplay: !!window.__fplacesSlamVideoDisplay,
    });
    SLOG()?.logCheck?.(
      'xr-camera-notify',
      true,
      'notifyCameraSessionStarted - SLAM camera feed active',
      SLOG()?.snapshot?.(),
    );
    SLOG()?.runHealthCheck?.('xr-camera-notify');
    return true;
  }

  function sampleCanvasBrightness(canvas) {
    if (!canvas?.width || !canvas?.height) {
      return { brightness: null, pixel: null, error: 'canvas buffer size 0' };
    }
    try {
      const gl =
        canvas.getContext('webgl2', { preserveDrawingBuffer: true }) ||
        canvas.getContext('webgl', { preserveDrawingBuffer: true });
      if (!gl) return { brightness: null, pixel: null, error: 'no gl context' };
      const px = new Uint8Array(4);
      const x = Math.max(0, Math.floor(canvas.width / 2) - 1);
      const y = Math.max(0, Math.floor(canvas.height / 2) - 1);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const pixel = { r: px[0], g: px[1], b: px[2], a: px[3] };
      const brightness = (px[0] + px[1] + px[2]) / 3;
      return { brightness, pixel };
    } catch (error) {
      return { brightness: null, pixel: null, error: String(error) };
    }
  }

  let feedHealthTimer = null;

  function sampleCanvasHasImage(canvas) {
    const sample = sampleCanvasBrightness(canvas);
    if (sample.brightness == null) return true;
    return sample.brightness > 18;
  }

  async function forcePreviewCamera(reason) {
    window.__fplacesLastCameraFallbackReason = reason;
    SLOG()?.log?.('cameraFallback', 'Recovering SLAM instead of compass', { reason });
    window.__fplacesArMode = 'slam';
    document.body.classList.remove('lv-compass-camera');
    document.body.classList.add('lv-slam-active');
    window.FplacesLiveViewHud?.setTrackingMode?.('slam-loading', 'Resuming AR…');
    window.__fplacesRecoverSlam?.(reason);
  }

  function scheduleCameraFeedHealthCheck() {
    if (feedHealthTimer != null) return;
    // Only validate XR canvas after SLAM session confirmed - early checks false-trigger
    // when canvas has CSS size but internal buffer not ready yet (w/h = 0).
    if (!window.__fplacesCameraSessionNotified) return;
    feedHealthTimer = window.setTimeout(() => {
      feedHealthTimer = null;
      if (document.body.classList.contains('lv-compass-camera')) return;
      const feed = document.getElementById('camerafeed');
      if (!feed || feed.clientWidth === 0 || feed.clientHeight === 0) {
        SLOG()?.logCheck?.('canvas-health', false, 'XR canvas missing or zero layout size', {
          fix: 'Check FullWindowCanvas + XR8.run canvas - SLAM kept running (no compass fallback)',
          canvas: SLOG()?.snapshot?.()?.canvas,
        });
        return;
      }
      if (!feed.width || !feed.height) {
        SLOG()?.logCheck?.(
          'canvas-health',
          true,
          'XR canvas layout ok - buffer size pending (not forcing fallback)',
          {
            size: { w: feed.width, h: feed.height, cw: feed.clientWidth, ch: feed.clientHeight },
          },
        );
        return;
      }
      const hasImage = sampleCanvasHasImage(feed);
      SLOG()?.logCheck?.(
        'canvas-health',
        hasImage,
        hasImage
          ? 'XR canvas has image data'
          : 'XR canvas pixel read inconclusive (not forcing fallback)',
        {
          fix: hasImage
            ? null
            : 'Pixel read often false on XR8 canvas - check camera visually; SLAM kept running',
          size: { w: feed.width, h: feed.height, cw: feed.clientWidth, ch: feed.clientHeight },
        },
      );
      if (hasImage) {
        SLOG()?.runHealthCheck?.('canvas-health-ok');
      }
      // Do NOT forcePreviewCamera on canvas-black - readPixels is unreliable on XR8's
      // WebGL context and was killing SLAM while the feed was actually fine.
    }, 6000);
  }

  window.executeDemoCalibrationFlow = function executeDemoCalibrationFlow(options = {}) {
    const gate = window.FplacesSpatialAlignment;
    if (!gate?.canCalibrate(options.auto ? 'auto' : options.manual)) {
      if (options.auto) return false;
      const blocker = options.manual ? gate?.calibrationBlocker?.() ?? 'unknown' : 'not-a-user-tap';
      gate?.trace?.('align refused', { reason: blocker });
      if (options.manual) {
        window.FplacesLiveViewHud?.setStatus?.(blocker === 'tracking-settling' || blocker === 'tracking-initializing'
          ? 'Hold your phone steady for a moment, then tap Align route again.'
          : 'AR tracking is not ready. Move the phone slowly to look around, then tap Align route.', true);
        window.FplacesLiveViewHud?.showAlignmentPrompt?.();
      }
      return false;
    }
    if (!window.FplacesCameraStart?.isStarted?.()) {
      window.FplacesLiveViewHud?.setStatus?.('Start the camera, then tap Align route.', true);
      return false;
    }

    const nav = window.__fplacesNavigator;
    const route = nav?.route || window.fplacesActiveRoute;
    const path = route?.pathCoordinates || [];
    const snap = resolveCalibrationAnchor(nav);

    if (!snap || !path.length) {
      window.FplacesLiveViewHud?.setStatus?.(
        'Route not ready. Wait for the map route to sync, then calibrate.',
        true,
      );
      return;
    }

    const scene = window.__fplacesXrScene;
    const cam = window.__fplacesXrCamera;
    if (!scene) {
      window.FplacesLiveViewHud?.setStatus?.('Camera is getting ready. Try Align route again shortly.', true);
      return false;
    }

    if (!cam?.position || ![cam.position.x, cam.position.y, cam.position.z].every(Number.isFinite)) {
      window.FplacesLiveViewHud?.setStatus?.('Camera position unavailable. Hold the phone steady and retry alignment.', true);
      return false;
    }
    const floorId = nav?.floorId ?? snap.floorId;
    const anchor = window.FplacesAnchorEngine?.instance;
    // Reuse a height only while its world frame and floor are still valid.
    // Tracking/floor invalidation clears this reference in Phase 2.
    const ground = anchor?.isCalibrated && anchor.ground?.floorId === floorId ? anchor.ground : null;
    const configuredHeight = window.FPLACES_AR_CONFIG?.estimatedCameraHeightM;
    const cameraHeightM = Number.isFinite(configuredHeight) && configuredHeight > 0 ? configuredHeight : 1.5;
    // Fixed height below the camera unless measuring is enabled; a valid floor of the current world is reused.
    const detected = ground || !window.FPLACES_AR_CONFIG?.measureFloorAtAlignment ? null : detectFloorY(cam);
    // The direction the user is about to walk: the route segment at their 2D position.
    const routeBearing = nav?.getAlignmentBearingDegrees?.() ?? nav?.getTargetBearingDegrees?.();
    const alignment = resolveWorldAlignment(cam, routeBearing);
    if (!alignment || !Number.isFinite(alignment.yawOffsetDeg)) {
      gate.trace?.('align refused', { reason: alignment ? 'invalid-yaw' : 'camera-yaw-or-route-direction-unavailable' });
      window.FplacesLiveViewHud?.setStatus?.('Camera direction unavailable. Hold the phone upright and tap Align route again.', true);
      return false;
    }
    window.FplacesWorldRoute?.invalidate?.("calibration");

    const calibrated = window.FplacesAnchorEngine?.calibrate?.(
      {
        latitude: snap.latitude,
        longitude: snap.longitude,
      },
      alignment
        ? {
            yawOffsetDeg: alignment.yawOffsetDeg,
            slamX: cam?.position?.x,
            slamZ: cam?.position?.z,
            groundY: ground?.y ?? detected?.y ?? cam.position.y - cameraHeightM,
            groundKind: ground?.kind ?? (detected ? 'detected-surface' : 'estimated-camera-height'),
            floorId,
          }
        : undefined,
    );

    if (!calibrated) {
      window.FplacesLiveViewHud?.setStatus?.('Route position unavailable. Wait for the map position, then retry alignment.', true);
      return false;
    }

    window.FplacesArDebug?.log('XR', 'World alignment resolved', {
      yawOffsetDeg: alignment ? Math.round(alignment.yawOffsetDeg * 10) / 10 : 0,
      headingDeg: alignment ? Math.round(alignment.headingDeg * 10) / 10 : null,
      headingSource: alignment?.headingSource ?? 'none',
      routeBearing: routeBearing != null ? Math.round(routeBearing * 10) / 10 : null,
    });

    // The camera now faces the route direction by definition; heading guidance uses this frame.
    window.FplacesSlamHeading?.calibrate?.(cam, alignment.headingDeg);
    gate.calibrated?.({
      routeBearingDeg: Math.round(alignment.headingDeg),
      rawYawDeg: Math.round(alignment.rawYawDeg),
      alongMeters: snap.distanceAlongPathMeters ?? null,
      floorId,
      floorMethod: ground ? 'reused' : detected ? 'detected-surface' : 'estimated-1.5m',
      cameraHeightM: Math.round((cam.position.y - (ground?.y ?? detected?.y ?? cam.position.y - cameraHeightM)) * 100) / 100,
      anchorRevision: window.FplacesAnchorEngine?.instance?.revision ?? null,
    });
    window.FplacesWorldRoute?.setRoute?.(nav);
    window.FplacesWorldRoute?.ensureRibbon?.();

    window.FplacesLiveViewHud?.setStatus?.('Route aligned to the way you are facing. Tap Re-align if the arrows look off.');
    return true;
  };

  window.FplacesArCalibrationUi = { inject: injectCalibrationUi };
  if (window.document?.body) injectCalibrationUi();

  function slamTrackingLabel() {
    if (!window.FplacesCameraStart?.isStarted?.()) return 'Tap Start for camera';
    return 'AR active';
  }

  function runXrEngine(DBG) {
    if (window.__fplacesXrRunCalled && window.__fplacesXrSessionActive) return;
    if (window.__fplacesXrRunCalled && !window.__fplacesXrSessionActive) {
      try {
        window.XR8?.stop?.();
      } catch (_) {}
      window.__fplacesXrRunCalled = false;
      window.__fplacesXrAwaitingOnStart = false;
    }
    window.__fplacesXrRunCalled = true;
    window.__fplacesXrAttempted = true;

    if (!document.getElementById('camerafeed')) {
      document.body.insertAdjacentHTML(
        'beforeend',
        '<canvas id="camerafeed"></canvas>',
      );
    }

    const feed = document.getElementById('camerafeed');
    showSlamCameraDomLayers();
    if (feed) {
      feed.style.visibility = 'visible';
      feed.style.display = 'block';
      feed.style.zIndex = '1';
    }

    try {
      window.XR8.run({
        canvas: feed,
        allowedDevices: window.XR8.XrConfig.device().ANY,
        glContextConfig: { alpha: false, preserveDrawingBuffer: true },
      });
      DBG?.log('XR', 'XR8.run() called');
      SLOG()?.log?.('xrRun', 'XR8.run() called');
      SLOG()?.logCheck?.('xr8-run', true, 'XR8.run() invoked from user gesture', {
        canvasSize: { w: feed?.width, h: feed?.height, cw: feed?.clientWidth, ch: feed?.clientHeight },
      });
      window.FplacesLiveViewHud?.setStatus?.('Starting AR…');
      window.setTimeout(() => {
        if (document.body.classList.contains('lv-compass-camera')) return;
        if (window.__fplacesCameraSessionNotified) return;
        if (!window.__fplacesXrAttempted) return;
        SLOG()?.logCheck?.(
          'xr-camera-timeout',
          false,
          'XR camera session not confirmed after 18s - SLAM kept running; check onStart logs',
          {},
        );
      }, 18000);
    } catch (error) {
      window.__fplacesXrRunCalled = false;
      window.__fplacesXrAwaitingOnStart = false;
      DBG?.warn('XR', 'XR8.run failed - preview camera remains active', {
        error: String(error),
      });
      SLOG()?.log?.('xrRun', 'XR8.run() threw', { error: String(error) });
      throw error;
    }
  }

  window.__fplacesRunXrEngine = function runXrFromBootstrap() {
    runXrEngine(window.FplacesArDebug);
  };

  let resetNavScene = null;
  window.__fplacesResetXrNavScene = function resetXrNavScene() {
    resetNavScene?.();
  };

  window.FplacesXrNavScene = {
    /** Test seam: the per-frame camera-layer upkeep. */
    _tryAutoAlign: (camera) => tryAutoAlign(camera),
    _ensureCameraFeedVisible: (renderer) => ensureCameraFeedVisible(null, null, window.THREE, renderer),
    start({ navigator, hud }) {
      const DBG = window.FplacesArDebug;
      const THREE = window.THREE;
      const cfg = window.FPLACES_AR_CONFIG || {};
      if (!THREE) {
        DBG?.error('XR', 'THREE.js not loaded - cannot start XR scene');
        return;
      }

      DBG?.log('XR', 'FplacesXrNavScene.start()', {
        useWorldRoute: cfg.useWorldRoute !== false,
      });

      injectCalibrationUi();

      let lastHudAt = 0;
      let lastAuxAt = 0;
      let xrCamera = null;
      let xrScene = null;
      let xrInitialized = false;

      resetNavScene = () => {
        xrInitialized = false;
        xrScene = null;
        xrCamera = null;
      };

      function setupXrScene() {
        if (xrInitialized) return true;
        if (!THREE) return false;

        const xr = readXrThreeScene();
        const scene = xr?.scene;
        const camera = xr?.camera;
        const renderer = xr?.renderer;
        if (!scene || !camera) {
          return false;
        }

        xrScene = scene;
        window.__fplacesXrScene = scene;
        xrCamera = camera;
        window.__fplacesXrCamera = camera;

        ensureCameraFeedVisible(scene, camera, THREE, renderer);
        scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.4));
        // Experimental person occlusion; does nothing unless turned on.
        window.FplacesPersonOcclusion?.attach?.({ THREE, scene, renderer });

        if (cfg.useSlamHeading !== false) {
          // Heading is calibrated only when the user aligns the route (corridor alignment).
          const headingOk = window.FplacesSlamHeading?.activate?.(xrCamera);
          window.FplacesOrientationCompass?.setWebGlActive?.(true);
          SLOG()?.log?.('slamHeading', 'SlamHeading activate result', { headingOk });
        } else if (cfg.useWebGlArrows !== false) {
          window.FplacesOrientationCompass?.setWebGlActive?.(true);
        }

        if (cfg.useWorldRoute !== false && xrScene && xrCamera) {
          window.FplacesWorldRoute?.attach?.({ THREE, scene: xrScene, camera: xrCamera });
          if (navigator.route) {
            window.FplacesWorldRoute?.setRoute?.(navigator);
          }
        } else if (cfg.useWebGlArrows !== false && xrCamera) {
          window.FplacesPathArrows3d?.attach?.({ THREE, camera: xrCamera });
        }

        if (!notifyCameraSessionStarted()) {
          return false;
        }

        // Arrows appear once the route is aligned: automatically when tracking settles
        // (tryAutoAlign, per frame) or when the user taps Align route.
        window.FplacesSpatialAlignment?.syncButton?.();
        window.FplacesLiveViewHud?.showAlignmentPrompt?.();

        window.__fplacesPreviewFallbackDone = false;
        window.__fplacesArMode = 'slam';
        window.FplacesLiveViewHud?.setTrackingMode?.('slam', slamTrackingLabel());
        SLOG()?.audit?.('xr-onStart');
        SLOG()?.runHealthCheck?.('xr-onStart');

        navigator.onUpdate = onNavUpdate;
        navigator.notify();

        xrInitialized = true;
        return true;
      }

      function updateHudThrottled(state) {
        const now = performance.now();
        if (now - lastHudAt < 200) return;
        lastHudAt = now;
        hud.update(state);
      }

      function onNavUpdate(state) {
        updateHudThrottled(state);
      }

      function updateWorldRoute() {
        if (cfg.useWorldRoute === false) {
          window.FplacesPathArrows3d?.update?.({ navigator });
          return;
        }
        window.FplacesWorldRoute?.update?.({ navigator });
      }

      const navModule = () => ({
        name: 'fplaces-navigation',

        onStart() {
          DBG?.log('XR', 'XR pipeline onStart fired');
          SLOG()?.log?.('onStart', 'XR pipeline onStart fired');
          if (!setupXrScene()) {
            SLOG()?.log?.('onStart', 'xrScene not ready in onStart - will retry in onUpdate');
          }
        },

        listeners: [
          { event: 'reality.trackingstatus', process: event => window.FplacesSpatialAlignment?.observe(
            event?.status ?? event?.detail?.status, event?.reason ?? event?.detail?.reason) },
          { event: 'reality.cameraconfigured', process: ({ detail }) => {
            if (detail?.recenter) window.FplacesSpatialAlignment?.invalidate('World frame changed.');
          } },
        ],
        onDetach() { window.FplacesSpatialAlignment?.invalidate('Camera detached.'); },
        // A pause keeps the alignment suspended; it is restored (or given up) once
        // tracking reports again. A detach or an explicit recenter still invalidates.
        onPaused() { window.FplacesSpatialAlignment?.suspend?.('Camera paused.'); },
        onResume() { window.FplacesSpatialAlignment?.syncButton?.(); },
        onUpdate({ processCpuResult } = {}) {
          window.FplacesSpatialAlignment?.observe(processCpuResult?.reality?.trackingStatus, processCpuResult?.reality?.trackingReason);
          window.FplacesArTelemetry?.frame?.(performance.now());
          // Share the aligned camera heading so the 2D map cone points the same way as the arrows.
          window.FplacesArChannel?.sendPose?.({
            aligned: !!window.FplacesSpatialAlignment?.aligned,
            headingDeg: window.FplacesOrientationCompass?.getDeviceHeading?.() ?? null,
          });
          if (!xrInitialized) {
            setupXrScene();
          }
          const xr = readXrThreeScene();
          if (xr?.scene && xr?.camera) {
            ensureCameraFeedVisible(xr.scene, xr.camera, THREE, xr.renderer);
          }
          if (xrCamera && cfg.useSlamHeading !== false) {
            window.FplacesSlamHeading?.update?.(xrCamera);
          }
          if (xrCamera) tryAutoAlign(xrCamera);
          if (
            xrScene &&
            cfg.useWorldRoute !== false &&
            window.FplacesAnchorEngine?.isCalibrated
          ) {
            const floorId =
              navigator.floorId ||
              null;
            window.FplacesPathGeometry?.updateLeadingArrow?.(
              xrScene,
              xrCamera,
              floorId,
            );
            window.FplacesIncrementalPath?.updateVisuals?.(performance.now());
          }
          const now = performance.now();
          if (now - lastAuxAt >= 120) {
            lastAuxAt = now;
            if (
              xrScene &&
              window.FplacesAnchorEngine?.isCalibrated &&
              !window.FplacesPathGeometry?.hasRibbon?.(xrScene)
            ) {
              window.FplacesWorldRoute?.ensureRibbon?.();
            }
            window.FplacesStepFollow?.tick?.(xrCamera, navigator);
            updateWorldRoute();
            const worldRouteActive =
              cfg.useWorldRoute !== false &&
              window.FplacesWorldRoute?.isAttached?.();
            if (!worldRouteActive) {
              window.FplacesPathGeometry?.update?.(xrScene, xrCamera);
            }
            window.FplacesVisualTrackingMonitor?.tick?.();
          }
          const needHud = now - lastHudAt >= 200;
          if (needHud) {
            const state = navigator.getState?.();
            if (state) updateHudThrottled(state);
          }
        },
      });

      const fplacesRuntimeErrorModule = () => ({
        name: 'fplaces-runtime-error',
        onException(error) {
          window.FplacesSpatialAlignment?.invalidate('Tracking error.');
          DBG?.captureRuntimeError?.('XR.onException', error);
        },
      });

      let pipelineRegistered = false;
      const onxrloaded = () => {
        if (pipelineRegistered || !window.XR8?.addCameraPipelineModules) return;
        pipelineRegistered = true;
        const XRExtras = window.XRExtras || {};
        window.__fplacesThreePipeline = null;
        window.__fplacesUseCameraTextureBg = false;

        if (window.XR8?.Threejs?.configure) {
          window.XR8.Threejs.configure({ renderCameraTexture: true });
        }
        if (window.XR8?.XrController?.configure) {
          window.XR8.XrController.configure({ enableLighting: false });
        }

        const rendererPatch = window.FplacesXrRendererPatch?.createModule?.();
        if (!rendererPatch) {
          DBG?.error('XR', 'FplacesXrRendererPatch missing - cannot patch SLAM renderer');
          return;
        }

        const isDesktop = window.FplacesXrRendererPatch?.isDesktopDev?.() ?? false;
        const pipelineModules = isDesktop
          ? [
              XR8.Threejs.pipelineModule(),
              rendererPatch,
              XR8.XrController.pipelineModule(),
              XRExtras.FullWindowCanvas?.pipelineModule?.(),
              fplacesRuntimeErrorModule(),
              navModule(),
            ]
          : [
              XR8.GlTextureRenderer.pipelineModule(),
              XR8.Threejs.pipelineModule(),
              rendererPatch,
              XR8.XrController.pipelineModule(),
              XRExtras.FullWindowCanvas?.pipelineModule?.(),
              fplacesRuntimeErrorModule(),
              navModule(),
            ];

        // Person occlusion adds the engine's pixel reader only when turned on.
        pipelineModules.push(...(window.FplacesPersonOcclusion?.pipelineModules?.(XR8) ?? []));
        XR8.addCameraPipelineModules(pipelineModules.filter(Boolean));

        window.__fplacesXrPipelineReady = true;
        window.FplacesArDebug?.log('XR', 'Pipeline ready - waiting for camera start tap');
        SLOG()?.log?.('pipeline', 'XR camera pipeline modules registered');
        SLOG()?.logCheck?.('xr-pipeline', true, 'XR camera pipeline modules registered', {
          isDesktop,
          modules: isDesktop
            ? ['Threejs', 'fplaces-renderer-patch', 'XrController', 'FullWindowCanvas', 'fplaces-navigation']
            : ['GlTextureRenderer', 'Threejs', 'fplaces-renderer-patch', 'XrController', 'FullWindowCanvas', 'fplaces-navigation'],
        });
      };

      window.addEventListener('xrloaded', onxrloaded, { once: true });
      if (window.XR8?.addCameraPipelineModules) {
        onxrloaded();
      }
    },
  };
})();

