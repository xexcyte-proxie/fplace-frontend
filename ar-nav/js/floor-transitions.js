/**
 * Multi-floor transition metadata and floor-aware path filtering for AR rendering.
 * Vertical geometry is not faked - connectors are tracked for future vertical path support.
 */
(function () {
  const CONNECTION_PATTERNS = [
    { pattern: /elevator/i, kind: 'elevator' },
    { pattern: /escalat/i, kind: 'escalator' },
    { pattern: /stair/i, kind: 'stairs' },
    { pattern: /connection/i, kind: 'connection' },
  ];

  function classifyConnection(step) {
    const text = `${step?.actionType ?? ''} ${step?.instruction ?? ''}`;
    for (const { pattern, kind } of CONNECTION_PATTERNS) {
      if (pattern.test(text)) return kind;
    }
    return 'unknown';
  }

  function ensurePathFloors(path) {
    if (!path?.length) return [];
    const geo = window.FplacesGeoMath;
    const normalized = window.FplacesRouteGeometry?.normalizePath?.(path) || path;
    const enriched = normalized.map((p) => ({ ...p }));

    for (let i = 1; i < enriched.length; i++) {
      if (!enriched[i].floorId && enriched[i - 1].floorId) {
        enriched[i].floorId = enriched[i - 1].floorId;
      }
    }
    for (let i = enriched.length - 2; i >= 0; i--) {
      if (!enriched[i].floorId && enriched[i + 1].floorId) {
        enriched[i].floorId = enriched[i + 1].floorId;
      }
    }
    for (let i = 0; i < enriched.length; i++) {
      if (!enriched[i].floorId) enriched[i].floorId = 'unknown';
    }
    return enriched;
  }

  function detectTransitions(route) {
    const path = ensurePathFloors(route?.pathCoordinates || []);
    const maneuvers = route?.maneuvers || [];
    const transitions = [];
    const used = new Set();
    let along = 0;
    const located = maneuvers.map(m => {
      const at = Number.isFinite(m.alongPathMeters) ? m.alongPathMeters : Number.isInteger(m.pathIndex)
        ? window.FplacesRouteGeometry.totalPathLengthMeters(path.slice(0, m.pathIndex + 1)) : along;
      along += Math.max(0, Number(m.distanceMeters) || 0);
      return { ...m, at };
    });
    let transitionAlong = 0;

    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i];
      const b = path[i + 1];
      transitionAlong += window.FplacesGeoMath.segmentHorizontalMeters(a, b);
      if (a.floorId && b.floorId && a.floorId !== b.floorId) {
        const candidates = located.filter(m => !used.has(m) && /connection|elevator|escalat|stair/i.test(`${m.actionType || ''} ${m.instruction || ''}`));
        const maneuver = candidates.find(m => m.pathIndex === i + 1) || candidates
          .sort((x, y) => Math.abs(x.at - transitionAlong) - Math.abs(y.at - transitionAlong))[0];
        if (maneuver) used.add(maneuver);
        transitions.push({
          pathIndex: i + 1,
          fromFloorId: a.floorId,
          toFloorId: b.floorId,
          kind: classifyConnection(maneuver),
          instruction: maneuver?.instruction,
        });
      }
    }

    return transitions;
  }

  function filterPathForFloor(path, floorId, alongMeters = 0) {
    if (!floorId || !path?.length) return path || [];
    const state = window.FplacesVisualRouteState;
    if (state) return state.select(state.prepare({ pathCoordinates: ensurePathFloors(path) }), floorId, alongMeters)?.pathCoordinates || [];
    // Safe fallback before the renderer is loaded: never join disconnected visits.
    const first = path.findIndex(p => p.floorId === floorId);
    if (first < 0) return [];
    let end = first + 1;
    while (end < path.length && path[end].floorId === floorId) end++;
    return path.slice(first, end);
  }

  function isInTransition(path, alongMeters, windowM = 3) {
    const transitions = detectTransitions({ pathCoordinates: path });
    if (!transitions.length) return null;

    const geo = window.FplacesRouteGeometry;
    for (const tr of transitions) {
      const snap = geo?.snapAtDistanceAlongPath?.(path, alongMeters);
      const trSnap = geo?.snapAtDistanceAlongPath?.(
        path,
        geo?.totalPathLengthMeters?.(path.slice(0, tr.pathIndex + 1)) ?? 0,
      );
      if (!snap || !trSnap) continue;
      if (Math.abs(snap.distanceAlongPathMeters - trSnap.distanceAlongPathMeters) <= windowM) {
        return tr;
      }
    }
    return null;
  }

  window.FplacesFloorTransitions = {
    classifyConnection,
    ensurePathFloors,
    detectTransitions,
    filterPathForFloor,
    isInTransition,
  };
})();
