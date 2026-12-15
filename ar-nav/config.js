/**
 * 8th Wall + fplaces AR configuration.
 */
(function () {
  const params = new URLSearchParams(window.location.search);

  window.FPLACES_AR_CONFIG = {
    /** Bumped when AR camera/SLAM boot changes - check console on load. */
    buildId: "20261209-android-feed-v1",
    xrMode: "auto",
    arrowDistanceM: 2.5,
    showPathInWorld: true,
    useWorldRoute: true,
    useSlamHeading: true,
    /** Off by default: auto-compass on a black XR canvas was killing SLAM. */
    poorLightingPrompt: false,
    poorLightingDarkLuma: 22,
    poorLightingDimLuma: 48,
    poorLightingLowContrast: 11,
    useWebGlArrows: true,
    usePathRibbon: false,
    /** Red current-position pin - off; trail chevrons + HUD carry guidance. */
    showLeadingLocationMarker: false,
    /**
     * Shape of the AR trail (metres in the SLAM frame; chevron forward is -Z).
     * The route's corners become arcs, chevrons are spaced along the rounded path
     * from the user's position up to drawDistanceM ahead, each one turned along the
     * path at its own point, and far ones tilted toward the camera.
     */
    trailPath: {
      filletRadiusM: 2, // Corner arc radius (wide sweep, like a hand-drawn path); smaller where a neighbouring segment is short (never past half of it).
      maxFilletTurnDeg: 150, // Sharper turns (U-turns) keep their corner.
      straightSpacingM: 0.9, // Chevron spacing on straight runs.
      bendSpacingM: 0.9, // Chevron spacing on corner arcs (at least chevronWidthM, so they never overlap).
      drawDistanceM: 6.4, // Path drawn this far ahead of the user (about 7 chevrons at 0.9 m spacing).
      maxTiltDeg: 0, // Lean far chevrons back toward the camera (0 = flat on the floor, like floor paint).
      tiltFullM: 6, // ...reaching maxTiltDeg this far away.
      sideTiltDeg: 90, // Chevrons seen broadside (the leg past a turn) stand fully upright, like signs: >>>>
      sideOnFromDeg: 50, // Stand up where the route has turned this far from the user's direction...
      sideOnFullDeg: 60, // ...fully upright from here (short in-between: half-raised ones look twisted).
      sideViewFromDeg: 25, // ...and only while seen broadside: end-on or oblique ones (slivers, overlaps)
      sideViewFullDeg: 40, // lie flat below sideViewFromDeg, stand fully from sideViewFullDeg.
      sideTiltFromM: 1.5, // Only from this far away (chevrons near the user stay flat on the floor),
      sideTiltFullM: 4, // fully from here.
      maxChevrons: 32, // Most chevrons shown at once; also the size of the reusable mesh pool.
      chevronWidthM: 0.7,
      chevronLengthM: 0.4, // At most bendSpacingM, so chevrons in a bend do not overlap.
    },
    trailArrowDepthM: 0.04, // Visible 3D edge.
    trailArrowColor: 0x22e5f0, // Bright cyan face.
    trailArrowEdgeColor: 0x0e8f99, // Darker cyan sides, so the thickness reads.
    trailOutline: true, // Light glowing rim around each chevron's top face.
    trailOutlineColor: 0xc9fdff,
    trailOutlineWidthM: 0.03,
    trailStartTriangle: true, // The piece nearest the user is a solid triangle heading the trail.
    trailArrowOpacity: 0.95,
    trailArrowThicknessScale: 1.12, // Preserve the existing rendered thickness.
    /** Keep fixed positions; fade/hide the whole mesh near the camera, never billboard. */
    trailMinCameraDepthM: 0.35, // Chevrons stay visible close up (fade only right at the lens)...
    trailCameraFadeM: 0.3,
    trailMembershipStableMs: 180, // Stable slot set before noncritical creation/removal.
    /** The floor is this far below the camera at alignment (phone held at chest height). */
    estimatedCameraHeightM: 1.5,
    /**
     * Measure the floor with the engine's hit test instead of the fixed height above.
     * Off: outdoor tests read kerbs and ledges as the floor (0.44-0.95 m camera heights).
     */
    measureFloorAtAlignment: false,
    /** Fresh NORMAL tracking must persist before committing a new world anchor. */
    trackingSettleMs: 750,
    groundOffsetM: 0.04, // Above the estimated horizontal walking surface.
    /** Sliding trail; retain meshes until their grid marks leave the window. */
    useIncrementalPath: true,
    /** Look-ahead for trail arrows; dropped zigzag marks are refilled up to here. */
    incrementalPathHorizonM: 20,
    /** Drop a chevron once the user is this close along the path (meters). */
    incrementalPathPassM: 0.5,
    /** Refuse a second chevron closer than this in world XZ (meters). */
    incrementalPathMinSeparationM: 1,
    incrementalPathSpacingM: 1.6,
    incrementalPathMaxVisible: 6,
    /** Legacy density caps also constrain the incremental trail. */
    nearFieldStartM: 6,
    nearFieldSpacingM: 1.6,
    nearFieldMaxArrows: 6,
    /** Legacy floor-arrow scale (the trail sizes chevrons with trailPath instead). */
    nearFieldArrowScale: 1,
    nearFieldLeadGapM: 1,
    /** When remaining path is short, shrink reveal + density instead of dumping a full trail. */
    shortRemainingThresholdM: 12,
    shortRemainingRevealM: 4,
    /** Hide trail when this close to destination (arrival imminent). */
    arrivalClearRemainingM: 1.8,
    /** Destination pin appears when the remaining walk is this close. */
    destinationRevealRemainingM: 8,
    /** Big red location pin spinning over the destination (any field overrides the default). */
    destinationPin: {
      heightM: 1.4, // Tip to top of the head.
      headRadiusM: 0.42,
      depthM: 0.14, // Thickness, so it never turns paper-thin as it spins.
      hoverM: 0.12, // Tip floats this far above the floor.
      bobM: 0.05,
      spinDegPerSec: 120, // One full turn every 3 seconds.
      color: 0xe53935, // Red face.
      edgeColor: 0x9e1b1b, // Darker red sides.
      dotColor: 0xffffff, // White dot in the head.
    },
    floorArrowSpacingM: 3,
    floorArrowCount: 6,
    floorArrowLeadInM: 1.1,
    /** Single leading guidance arrow - meters ahead along path floor. */
    leadingArrowDistanceM: 2.2,
    /** Visual scale - match trail chevrons (Google shows uniform row). */
    leadingArrowScale: 1.22,
    /** Advance to next path node when within this distance (Google AR: 2–5 m). */
    waypointAdvanceThresholdM: 3,
    /** Per-frame Quaternion.Slerp factor toward target orientation. */
    arrowRotationSlerpT: 0.15,
    /** π rad Euler-only correction for trail chevron rotation.y (pathHeadingYawRad). Not used by LookRotation. */
    arrowHeadingOffsetRad: Math.PI,
    externalPositionTimeoutMs: 3500,
    xrLoadTimeoutMs: 25000,
    arDebug: false,
    arDebugPanel: false,
    /** Production PWA origin allowed to postMessage into this AR frame (e.g. https://your-pwa.app). */
    pwaOrigin: "",
    /**
     * Experimental: hide arrows where a person is in front of them.
     * "off" | "on" | "debug" (magenta mask + timing). Set with ?occlusion=1|debug|0,
     * remembered on this device (the PWA's ?ar-occlusion= sets the same key).
     */
    personOcclusion: "off",
    /** Minimum time between person masks (ms). Estimate: ~8 masks/s. */
    personOcclusionIntervalMs: 120,
    /** Longest side of the camera frame given to the model (px). */
    personOcclusionMaxDimension: 256,
    /** Grow the mask by this many mask pixels to cover movement between masks. */
    personOcclusionDilatePx: 2,
    /** Optional shrink before blob filtering (mask px). 0 keeps thin arms and legs. */
    personOcclusionErodePx: 0,
    /**
     * Ignore "person" blobs smaller than this (mask px). Blank frames gave false blobs
     * up to ~30 px; a person 10 m away is roughly 250+ px (estimate).
     */
    personOcclusionMinAreaPx: 60,
    /** Hide a mask older than this (ms) instead of drawing it in the wrong place. */
    personOcclusionStaleMs: 600,
    /**
     * What hides arrows (DeepLab v3 label names). People only by default: the most
     * reliable class. Optional extras: "chair", "dining table", "sofa", "potted plant",
     * "bicycle", "motorbike", "car", "bus", "dog", "cat". Avoid "tv": in testing it
     * labelled a whole plain wall. The model cannot recognise bags, boxes, pillars or walls.
     */
    personOcclusionClasses: ["person"],
    /** Ignore a mask covering more than this share of the view (misreading). Estimate. */
    personOcclusionMaxCoverage: 0.6,
  };

  const OCCLUSION_KEY = "fplaces.ar.personOcclusion";
  const occlusionParam = params.get("occlusion");
  try {
    if (occlusionParam === "1" || occlusionParam === "on" || occlusionParam === "true") {
      window.localStorage.setItem(OCCLUSION_KEY, "on");
    } else if (occlusionParam === "debug") {
      window.localStorage.setItem(OCCLUSION_KEY, "debug");
    } else if (occlusionParam === "0" || occlusionParam === "off" || occlusionParam === "false") {
      window.localStorage.removeItem(OCCLUSION_KEY);
    }
    const storedOcclusion = window.localStorage.getItem(OCCLUSION_KEY);
    if (storedOcclusion === "on" || storedOcclusion === "debug") {
      window.FPLACES_AR_CONFIG.personOcclusion = storedOcclusion;
    }
  } catch {
    if (occlusionParam === "1" || occlusionParam === "on" || occlusionParam === "debug") {
      window.FPLACES_AR_CONFIG.personOcclusion = occlusionParam === "debug" ? "debug" : "on";
    }
  }
  // Set by the app's build (VITE_AR_PERSON_OCCLUSION, e.g. in .env.development):
  // wins over the device setting and is not saved.
  const occlusionBuild = params.get("occlusionBuild");
  if (occlusionBuild === "on" || occlusionBuild === "debug" || occlusionBuild === "off") {
    window.FPLACES_AR_CONFIG.personOcclusion = occlusionBuild;
  }

  // Testing aid from the app's dev build (VITE_AR_FOLLOW_STEPS): see step-follow.js.
  if (params.get("followSteps") === "1") {
    window.FPLACES_AR_CONFIG.followSteps = true;
  }

  const urlMode = params.get("xrMode");
  if (urlMode) {
    window.FPLACES_AR_CONFIG.xrMode = urlMode;
  }

  const arDebug = params.get("arDebug");
  if (arDebug === "1" || arDebug === "true") {
    window.FPLACES_AR_CONFIG.arDebug = true;
    window.FPLACES_AR_CONFIG.arDebugPanel = true;
  } else if (arDebug === "0" || arDebug === "false") {
    window.FPLACES_AR_CONFIG.arDebug = false;
    window.FPLACES_AR_CONFIG.arDebugPanel = false;
  }

  const worldRoute = params.get("worldRoute");
  if (worldRoute === "0" || worldRoute === "false") {
    window.FPLACES_AR_CONFIG.useWorldRoute = false;
  }

  const pwaOrigin = params.get("pwaOrigin");
  if (pwaOrigin) {
    window.FPLACES_AR_CONFIG.pwaOrigin = pwaOrigin;
  }

  const cameraReady = params.get("cameraReady");
  if (cameraReady === "1" || cameraReady === "true") {
    window.FPLACES_AR_CONFIG.cameraReady = true;
  }

  // SLAM needs a secure context (HTTPS). Off-venue demo is fine once XR runs.
  if (!params.get("xrMode") && !window.isSecureContext) {
    window.FPLACES_AR_CONFIG.xrMode = "fallback";
  }
})();
