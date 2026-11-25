/**
 * AR navigation store: holds what the 2D layer sends over the channel and nothing else.
 *
 *   route     the route geometry (set on `route`)
 *   guidance  finished turn-by-turn guidance from 2D (set on `guidance`)
 *   progress  committed metres along the route + floor (set on `progress`)
 *
 * AR never computes position, snaps GPS, advances steps, words instructions or decides
 * arrival. Geometry helpers here (point/bearing at the committed distance) only turn
 * 2D progress into something the camera view can draw.
 */
(function () {
  const geometry = () => window.FplacesRouteGeometry;
  const FLOOR_BANNER_MS = 4500;

  function bearingDegrees(from, to) {
    return window.FplacesGeoMath.bearingDegrees(from, to);
  }

  function sameRoute(a, b) {
    if (!a || !b) return false;
    const hashA = a.geometryHash || a.pathHash || '';
    const hashB = b.geometryHash || b.pathHash || '';
    // Without a route id and geometry hash we cannot prove it is the same route.
    if (!a.routeId || !hashA) return false;
    return a.routeId === b.routeId && (a.routeVersion ?? 1) === (b.routeVersion ?? 1) && hashA === hashB;
  }

  class NavigationStore {
    constructor() {
      this.onUpdate = null;
      this.reset();
    }

    reset() {
      this.route = null;
      this.guidance = null;
      this.alongMeters = null;
      this.floorId = null;
      this.positionReliable = false;
      this.arrived = false;
      this.floorChangeMessage = '';
      this._floorChangeUntil = 0;
      this._floorNames = {};
      this._guidanceTracker = null;
    }

    /** New route from 2D. Re-sending the same route keeps progress and the world anchor. */
    setRoute(route) {
      if (route && sameRoute(route, this.route)) {
        this.route = { ...this.route, ...route, pathCoordinates: this.route.pathCoordinates };
        this.notify();
        return;
      }
      window.FplacesArDebug?.log('Store', 'setRoute', { hasRoute: !!route, routeId: route?.routeId, routeVersion: route?.routeVersion });
      window.FplacesRouteLaneHeading?.reset?.();
      this.reset();
      if (route?.pathCoordinates?.length) {
        route.pathCoordinates = window.FplacesFloorTransitions?.ensurePathFloors?.(route.pathCoordinates) || route.pathCoordinates;
      }
      this.route = route || null;
      for (const floor of route?.floors || []) {
        if (floor?.id) this._floorNames[floor.id] = floor.name || floor.id;
      }
      this.floorId = route?.pathCoordinates?.[0]?.floorId ?? null;
      window.FplacesMinimap?.setRoute?.(route?.pathCoordinates || null);
      this.notify();
      window.FplacesWorldRoute?.setRoute?.(this);
    }

    applyGuidance(guidance) {
      if (!guidance || typeof guidance !== 'object') return;
      this.guidance = guidance;
      this.arrived = guidance.arrived === true;
      this.notify();
    }

    applyProgress(progress) {
      if (!progress || !Number.isFinite(progress.alongMeters) || !this.route) return;
      const total = this.totalMeters();
      this.alongMeters = Math.max(0, Math.min(total || Infinity, progress.alongMeters));
      this.positionReliable = progress.positionReliable !== false;
      if (progress.floorId && progress.floorId !== this.floorId) this.onFloorChanged(this.floorId, progress.floorId);
      this.notify();
    }

    /** Presentation of a 2D floor change; the floor itself is decided by 2D. */
    onFloorChanged(previous, floorId) {
      this.floorId = floorId;
      if (!previous) return;
      const transition = (window.FplacesFloorTransitions?.detectTransitions?.(this.route) || [])
        .find((t) => t.toFloorId === floorId);
      const kind = transition?.kind;
      const action = kind === 'elevator' ? 'Take the elevator' : kind === 'stairs' ? 'Take the stairs'
        : kind === 'escalator' ? 'Take the escalator' : 'Floor change';
      this.floorChangeMessage = `${action} - now on ${this.floorLabel(floorId)}`;
      this._floorChangeUntil = performance.now() + FLOOR_BANNER_MS;
      if (window.FplacesWorldRoute?.isAttached?.()) window.FplacesWorldRoute.setRoute(this);
    }

    floorLabel(floorId) {
      if (!floorId) return '';
      return this._floorNames[floorId] || `Floor ${floorId}`;
    }

    totalMeters() {
      const path = this.route?.pathCoordinates || [];
      return path.length ? geometry().totalPathLengthMeters(path) : 0;
    }

    /** Committed 2D distance along the route; 0 until the first progress arrives. */
    getDisplayAlongPathMeters() {
      return this.alongMeters ?? 0;
    }

    /** Point on the route at the committed distance. */
    getDisplaySnap() {
      const path = this.route?.pathCoordinates || [];
      if (!path.length) return null;
      return geometry().snapAtDistanceAlongPath(path, this.getDisplayAlongPathMeters());
    }

    /** Route direction ahead of the committed point (shorter look-ahead approaching a turn). */
    getTargetBearingDegrees() {
      const path = this.route?.pathCoordinates || [];
      if (path.length < 2) return null;
      const snap = this.getDisplaySnap();
      if (!snap) return null;
      const toNext = this.guidance?.distanceToNextMeters;
      const lookahead = Number.isFinite(toNext) && toNext > 0 && toNext < 18 ? Math.max(4, toNext * 0.75) : 14;
      const target = geometry().pointAtDistanceAlongPath?.(path, snap, lookahead);
      if (target) return bearingDegrees(snap, target);
      const i = Math.min(snap.segmentIndex ?? 0, path.length - 2);
      return bearingDegrees(path[i], path[i + 1]);
    }

    /**
     * The direction the user is about to walk: the route segment at the committed
     * point, or the next one when a turn is less than a metre ahead. Corridor
     * alignment declares the camera's facing to be this direction.
     */
    getAlignmentBearingDegrees() {
      const path = this.route?.pathCoordinates || [];
      if (path.length < 2) return null;
      const snap = this.getDisplaySnap();
      if (!snap) return null;
      const geo = window.FplacesGeoMath;
      const length = (i) => geo.segmentHorizontalMeters?.(path[i], path[i + 1]) ?? geo.haversineMeters(path[i], path[i + 1]);
      let i = Math.min(Math.max(0, snap.segmentIndex ?? 0), path.length - 2);
      if ((1 - (snap.t ?? 0)) * length(i) < 1 && i < path.length - 2) i++;
      // Skip zero-length points and floor connectors.
      while (i < path.length - 2 && (length(i) < 0.2 || path[i].floorId !== path[i + 1].floorId)) i++;
      return bearingDegrees(path[i], path[i + 1]);
    }

    /**
     * Signed degrees from the camera heading to the direction of the segment the user
     * is on. Deliberately not a look-ahead point: near a sharp turn that point is
     * already around the corner and would report "facing away" while walking correctly.
     */
    getAlignmentDeltaDegrees(deviceHeading) {
      const target = this.getAlignmentBearingDegrees() ?? this.getTargetBearingDegrees();
      if (target == null || deviceHeading == null) return null;
      let delta = target - deviceHeading;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;
      return delta;
    }

    /** Remaining distance as reported by 2D. */
    distanceRemainingToDestinationMeters() {
      return this.guidance?.remainingMeters ?? null;
    }

    /** What the instruction card shows: 2D guidance plus the phone-pointing hint. */
    getLiveGuidance(deviceHeading) {
      const api = window.FplacesLiveGuidance;
      if (!api?.createGuidanceTracker) {
        return { primary: { label: 'Navigation unavailable', symbol: 'explore' }, distanceLabel: 'Use the map to continue',
          alignmentPrompt: null, uncertain: true };
      }
      this._guidanceTracker ??= api.createGuidanceTracker();
      return this._guidanceTracker.update({
        guidance: this.guidance,
        destinationName: this.route?.destinationName,
        alignmentDeltaDeg: deviceHeading != null ? this.getAlignmentDeltaDegrees(deviceHeading) : null,
      }, performance.now());
    }

    getState() {
      const g = this.guidance;
      const snap = this.getDisplaySnap();
      const bearing = this.getTargetBearingDegrees();
      return {
        instruction: g?.instruction ?? '',
        maneuverIndex: g?.stepIndex ?? 0,
        maneuverCount: g?.stepCount ?? (this.route?.maneuvers?.length ?? 0),
        destinationName: this.route?.destinationName,
        distanceMeters: this.route?.distanceMeters,
        distanceRemainingMeters: g?.remainingMeters ?? null,
        distanceToTargetMeters: g?.distanceToNextMeters ?? null,
        distanceToNextManeuverMeters: g?.distanceToNextMeters ?? null,
        etaSeconds: g?.etaSeconds ?? null,
        offPathMessage: g?.offRoute ? 'Return to the route' : '',
        floorId: this.floorId,
        floorLabel: this.floorLabel(this.floorId),
        floorChangeMessage: this._floorChangeUntil && performance.now() < this._floorChangeUntil ? this.floorChangeMessage : '',
        venuePositionActive: this.alongMeters != null,
        targetBearingDegrees: bearing,
        navigationBearing: bearing,
        externalHeadingDegrees: null,
        snappedOnPath: snap,
        alongMeters: this.alongMeters,
        positionReliable: this.positionReliable,
        arrived: this.arrived,
        hasPosition: this.alongMeters != null,
      };
    }

    notify() {
      const state = this.getState();
      if (typeof this.onUpdate === 'function') this.onUpdate(state);
      window.FplacesOrientationCompass?.attachNavigator?.(this);
      const heading = window.FplacesSlamHeading?.isActive?.()
        ? window.FplacesSlamHeading.getHeadingDegrees?.()
        : window.FplacesOrientationCompass?.getDeviceHeading?.() ?? null;
      const now = performance.now();
      if (!this._lastMinimapAt || now - this._lastMinimapAt > 300) {
        this._lastMinimapAt = now;
        window.FplacesMinimap?.update?.(this, heading ?? null);
      }
      // Confirmed arrival/reset must render even if XR's frame loop is paused.
      if (!window.__fplacesXrSessionActive || state.arrived || window.document?.body?.classList?.contains('lv-arrived')) {
        window.FplacesLiveViewHud?.update?.(state, this);
      }
      window.FplacesArDebug?.logNavStateThrottled?.('Store', 'State notify', state, 2500);
    }
  }

  window.FplacesNavigationStore = NavigationStore;
})();
