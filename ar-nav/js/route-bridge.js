/**
 * AR route hub. Routes reach AR only over the versioned channel (ar-channel.js).
 * This normalizes the payload, keeps it as window.fplacesActiveRoute and notifies
 * listeners (bootstrap). It also receives the parent's AR lifecycle messages
 * (camera permission, activate). It has no position, GPS or progress inputs.
 */
(function () {
  const DBG = () => window.FplacesArDebug;
  const listeners = new Set();

  function ensureRouteFloors(route) {
    if (!route?.pathCoordinates?.length) return route;
    const ensure = window.FplacesFloorTransitions?.ensurePathFloors;
    route.pathCoordinates = ensure
      ? ensure(route.pathCoordinates)
      : route.pathCoordinates.map((p) => ({ ...p, floorId: p.floorId || 'unknown' }));
    return route;
  }

  /** Structural checks only; the route itself is produced and validated by the 2D layer. */
  function normalizeRoute(payload) {
    if (!payload || payload.type === 'route_stop') return null;
    const path = Array.isArray(payload.pathCoordinates) ? payload.pathCoordinates : [];
    const usable = path.length >= 2 && path.every((p) =>
      Number.isFinite(Number(p?.latitude)) && Number.isFinite(Number(p?.longitude)));
    if (!usable) {
      DBG()?.error('Bridge', 'Route rejected: needs at least two valid path points', {
        routeId: payload.routeId, pathPoints: path.length,
      });
      window.FplacesLiveViewHud?.setStatus?.('Route could not be shown. Close AR and try again.', true);
      return null;
    }
    const geometryHash = payload.geometryHash || payload.pathHash || window.FplacesGeoMath?.pathGeometryHash?.(path) || '';
    return ensureRouteFloors({
      type: payload.type || 'route_update',
      legCount: payload.legCount ?? payload.legs?.length ?? 0,
      currentLegIndex: payload.currentLegIndex ?? 0,
      instructions: payload.instructions || '',
      destinationName: payload.destinationName || 'Destination',
      destinationFloorName: payload.destinationFloorName || '',
      destinationAreaHint: payload.destinationAreaHint || '',
      distanceMeters: payload.distanceMeters ?? null,
      durationSeconds: payload.durationSeconds ?? null,
      mapId: payload.mapId || '',
      origin: payload.origin || null,
      destination: payload.destination || null,
      pathCoordinates: path,
      maneuvers: Array.isArray(payload.maneuvers) ? payload.maneuvers : [],
      legs: Array.isArray(payload.legs) ? payload.legs : [],
      floors: Array.isArray(payload.floors) ? payload.floors : [],
      floorTransitions: Array.isArray(payload.floorTransitions) ? payload.floorTransitions : [],
      routeId: payload.routeId || '',
      routeVersion: payload.routeVersion ?? 1,
      generatedAt: payload.generatedAt ?? null,
      updatedAt: payload.updatedAt ?? payload.generatedAt ?? null,
      geometryHash,
      pathHash: geometryHash,
      navigationMode: payload.navigationMode || 'walk',
    });
  }

  const LOCAL_DEV_ORIGIN =
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

  const LAN_DEV_ORIGIN =
    /^https?:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/i;

  let capturedParentOrigin = null;

  function normalizeOriginEntry(entry) {
    if (!entry || typeof entry !== 'string') return null;
    try {
      return entry.includes('://') ? new URL(entry).origin : new URL(`https://${entry}`).origin;
    } catch {
      return entry;
    }
  }

  function resolveProductionPwaOrigins() {
    const cfg = window.FPLACES_AR_CONFIG || {};
    return [cfg.pwaOrigin, cfg.pwaHost].map(normalizeOriginEntry).filter(Boolean);
  }

  function isStructurallyAllowedOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    if (origin === window.location.origin) return true;
    if (LOCAL_DEV_ORIGIN.test(origin)) return true;
    if (LAN_DEV_ORIGIN.test(origin)) return true;
    return resolveProductionPwaOrigins().includes(origin);
  }

  function isAllowedMessageOrigin(origin) {
    if (!isStructurallyAllowedOrigin(origin)) return false;
    if (capturedParentOrigin == null) {
      capturedParentOrigin = origin;
      DBG()?.log('Bridge', 'Captured trusted parent origin', { origin });
      return true;
    }
    return origin === capturedParentOrigin;
  }

  function emitRoute(route) {
    for (const fn of listeners) {
      try {
        fn(route);
      } catch (error) {
        DBG()?.error('Bridge', 'Route listener threw', { error: String(error) });
      }
    }
  }

  window.FplacesRouteBridge = {
    onRoute(callback) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },

    /** Called by the channel's `route` handler. */
    applyRoute(payload, source) {
      const route = normalizeRoute(payload);
      if (!route) return null;
      window.fplacesActiveRoute = route;
      DBG()?.log('Bridge', `Route accepted from ${source || 'unknown'}`, DBG()?.routeSummary?.(route));
      emitRoute(route);
      return route;
    },
  };

  // Lifecycle only: navigation data never arrives this way.
  window.addEventListener('message', (event) => {
    if (!isAllowedMessageOrigin(event.origin)) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'fplaces_permissions') {
      DBG()?.log('Bridge', 'Parent permission state', { camera: data.camera });
      window.FplacesCameraStart?.applyParentPermissions?.(data);
      return;
    }
    if (data.type === 'fplaces_activate') {
      window.__fplacesActivateLiveView?.(data.launch || {});
    }
  });
})();
