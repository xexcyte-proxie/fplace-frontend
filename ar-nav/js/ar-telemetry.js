/**
 * AR → parent telemetry for the PWA LOG overlay. Read-only: never changes
 * navigation, tracking or rendering.
 *
 *   fplaces_ar_log      every AR debug line (rate-capped)
 *   fplaces_ar_metrics  once per second: frame timing, tracking, anchor, arrows
 *
 * Messages go only to an explicit origin (configured pwaOrigin, else the
 * embedding page's origin, else our own), never '*'.
 */
(function () {
  const METRICS_INTERVAL_MS = 1000;
  const LONG_FRAME_MS = 50;
  const LOG_BUDGET_PER_SECOND = 20;
  const TRAIL_GROUP_NAME = 'ar_navigation_incremental_path';

  function parentOrigin() {
    const configured = window.FPLACES_AR_CONFIG?.pwaOrigin;
    if (configured) {
      try { return new URL(configured).origin; } catch (_) { /* fall through */ }
    }
    if (document.referrer) {
      try { return new URL(document.referrer).origin; } catch (_) { /* fall through */ }
    }
    return window.location.origin;
  }

  function post(message) {
    if (window.parent === window) return false;
    try {
      window.parent.postMessage(message, parentOrigin());
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---- Logs ----------------------------------------------------------------
  let logWindowStart = 0;
  let logsInWindow = 0;
  let droppedLogs = 0;

  function safeDetail(detail) {
    if (detail == null) return null;
    try {
      const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
      return text.length > 300 ? `${text.slice(0, 297)}...` : text;
    } catch (_) {
      return '[unserialisable]';
    }
  }

  function log(level, phase, message, detail) {
    const now = performance.now();
    if (now - logWindowStart >= 1000) { logWindowStart = now; logsInWindow = 0; }
    if (++logsInWindow > LOG_BUDGET_PER_SECOND && level === 'log') { droppedLogs++; return; }
    post({ type: 'fplaces_ar_log', level, phase: String(phase ?? ''), message: String(message ?? '').slice(0, 300),
      detail: safeDetail(detail), droppedLogs });
  }

  // ---- Metrics ---------------------------------------------------------------
  let windowStart = null;
  let lastFrameAt = null;
  let frameGaps = [];
  let longFrames = 0;
  let visibilityToggles = 0;
  const arrowState = new Map(); // trailInstanceId → { x, y, z, yaw, visible, revision }
  let maxMoveMm = 0;
  let maxTiltDeg = 0; // Largest chevron tilt (lean back / stand up) seen in the window.
  let maxYawDeg = 0;

  function round(value) {
    return Number.isFinite(value) ? Math.round(value) : null;
  }

  function percentile(values, p) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  function sampleArrows(scene, revision) {
    const group = scene?.getObjectByName?.(TRAIL_GROUP_NAME);
    const children = group?.children || [];
    let visible = 0;
    const seen = new Set();
    for (const child of children) {
      const id = child.userData?.trailInstanceId;
      if (id == null) continue;
      seen.add(id);
      if (child.visible) visible++;
      const tiltRad = child.children?.[0]?.userData?.tiltRad;
      if (child.visible && Number.isFinite(tiltRad)) maxTiltDeg = Math.max(maxTiltDeg, tiltRad * 180 / Math.PI);
      child.updateMatrixWorld?.();
      const e = child.matrixWorld?.elements;
      const x = e ? e[12] : child.position.x;
      const y = e ? e[13] : child.position.y;
      const z = e ? e[14] : child.position.z;
      const yaw = child.rotation?.y ?? 0;
      const prior = arrowState.get(id);
      if (!prior || prior.revision !== revision) {
        // Placement for this anchor revision: measure all later movement against it.
        arrowState.set(id, { x, y, z, yaw, visible: child.visible, revision });
        continue;
      }
      maxMoveMm = Math.max(maxMoveMm, Math.hypot(x - prior.x, y - prior.y, z - prior.z) * 1000);
      maxYawDeg = Math.max(maxYawDeg, Math.abs(((yaw - prior.yaw) * 180 / Math.PI + 540) % 360 - 180));
      if (prior.visible !== child.visible) { visibilityToggles++; prior.visible = child.visible; }
    }
    for (const id of arrowState.keys()) if (!seen.has(id)) arrowState.delete(id);
    return { arrowCount: seen.size, visibleArrows: visible };
  }

  function occlusionMetrics() {
    const s = window.FplacesPersonOcclusion?.stats?.();
    if (!s) return { occlusionStatus: 'absent' };
    return {
      occlusionStatus: s.status,
      occlusionDelegate: s.delegate ?? null,
      occlusionError: s.error ? String(s.error).slice(0, 120) : null,
      occlusionInferMs: Math.round(s.inferMs || 0),
      occlusionRoundTripMs: Math.round(s.roundTripMs || 0),
      occlusionMasksPerSec: s.masksPerSecond ?? 0,
      occlusionCoverage: Math.round((s.coverage || 0) * 1000) / 1000,
      occlusionSeen: (s.seen || []).join(',') || null,
      occlusionIgnored: !!s.ignored,
    };
  }

  /** Call once per rendered XR frame. */
  function frame(now = performance.now()) {
    if (lastFrameAt != null) {
      const gap = now - lastFrameAt;
      frameGaps.push(gap);
      if (gap > LONG_FRAME_MS) longFrames++;
    }
    lastFrameAt = now;
    windowStart ??= now;
    const anchor = window.FplacesAnchorEngine?.instance || window.FplacesAnchorEngine;
    const revision = anchor?.revision ?? null;
    const arrows = sampleArrows(window.__fplacesXrScene, revision);
    if (now - windowStart < METRICS_INTERVAL_MS) return;

    const elapsed = now - windowStart;
    const tracking = window.FplacesSpatialAlignment?.diagnosticSnapshot?.() || {};
    const nav = window.__fplacesNavigator;
    post({
      type: 'fplaces_ar_metrics',
      metrics: {
        fps: frameGaps.length ? Math.round(frameGaps.length * 10000 / elapsed) / 10 : 0,
        frameP95Ms: percentile(frameGaps, 0.95),
        longFrames,
        trackingStatus: tracking.status ?? null,
        trackingReason: tracking.trackingReason ?? null,
        trackingSettled: tracking.trackingSettled ?? null,
        needsManual: tracking.needsManual ?? null,
        aligned: !!anchor?.isCalibrated,
        anchorRevision: revision,
        groundKind: anchor?.ground?.kind ?? null,
        arrowCount: arrows.arrowCount,
        visibleArrows: arrows.visibleArrows,
        visibilityToggles,
        arrowMaxMoveMm: Math.round(maxMoveMm * 10) / 10,
        arrowMaxYawDeg: Math.round(maxYawDeg * 10) / 10,
        arrowMaxTiltDeg: Math.round(maxTiltDeg),
        arMode: window.__fplacesArMode ?? null,
        alongMeters: nav?.alongMeters ?? null,
        engineVersion: window.FplacesEngineLoader?.engine?.version ?? null,
        droppedLogs,
        headingDeg: round(window.FplacesSlamHeading?.isCalibrated?.() ? window.FplacesSlamHeading.getHeadingDegrees?.() : null),
        targetBearingDeg: round(nav?.getTargetBearingDegrees?.()),
        facingDeltaDeg: tracking.facingDeltaDeg ?? null,
        facingRoute: tracking.facingRoute ?? null,
        arrowsMissing: tracking.arrowsMissing ?? null,
        blocker: tracking.blocker ?? null,
        // Person/obstacle occlusion: is the segmenter loaded and producing masks?
        ...occlusionMetrics(),
      },
    });
    windowStart = now; frameGaps = []; longFrames = 0; visibilityToggles = 0; maxMoveMm = 0; maxYawDeg = 0; maxTiltDeg = 0;
  }

  window.FplacesArTelemetry = Object.freeze({ log, frame, post });
})();
