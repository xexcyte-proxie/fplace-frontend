/** Shared, pure evidence policy. No sensor, DOM, clock, or navigation writes. */
(function (root) {
  const finite = Number.isFinite;
  const point = p => !!p && finite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    finite(p.longitude) && Math.abs(p.longitude) <= 180;
  const fresh = (at, now, age) => finite(at) && finite(now) && at <= now + 1000 && now - at <= age;
  const normalize = n => ((n % 360) + 360) % 360;

  function headingFromEvent(event, now, screenDegrees = 0) {
    const webkit = finite(event?.webkitCompassHeading);
    const degrees = webkit ? event.webkitCompassHeading
      : finite(event?.alpha) ? 360 - event.alpha + screenDegrees : null;
    if (!finite(degrees)) return null;
    const earth = webkit || event.absolute === true;
    const accuracy = finite(event.webkitCompassAccuracy) && event.webkitCompassAccuracy >= 0
      ? event.webkitCompassAccuracy : null;
    return { degrees: normalize(degrees), reference: earth ? 'earth' : 'relative-device', referenceAxis: 'device-orientation',
      northReference: webkit ? 'magnetic' : earth ? 'unknown' : 'not-applicable',
      source: webkit ? 'webkit-compass' : earth ? 'absolute-orientation' : 'relative-orientation',
      observedAt: now, accuracyDegrees: accuracy, confidence: accuracy == null ? 'unknown' : 'reported' };
  }

  function headingStatus(observation, now, maxError) {
    if (!observation || observation.reference !== 'earth' || !finite(observation.degrees)) return 'heading-reference';
    if (!fresh(observation.observedAt, now, 1500)) return 'heading-stale';
    if (observation.confidence !== 'reported' || !finite(observation.accuracyDegrees) || observation.accuracyDegrees < 0 ||
        !finite(maxError) || observation.accuracyDegrees > maxError) return 'heading-accuracy';
    if (observation.northReference !== 'true' &&
        !(observation.northReference === 'magnetic' && finite(observation.trueNorthCorrectionDegrees))) return 'heading-north-reference';
    if (observation.referenceAxis !== 'camera-forward') return 'heading-axis';
    return null;
  }

  function trueHeading(observation) {
    if (!observation || observation.reference !== 'earth') return null;
    if (observation.northReference === 'true') return normalize(observation.degrees);
    if (observation.northReference === 'magnetic' && finite(observation.trueNorthCorrectionDegrees))
      return normalize(observation.degrees + observation.trueNorthCorrectionDegrees);
    return null;
  }

  function localizationStatus(spatial, route, now) {
    if (spatial?.schemaVersion !== 1 || spatial.routeId !== route?.routeId ||
        spatial.routeVersion !== route?.routeVersion || spatial.mapId !== route?.mapId) return 'position-contract';
    if (!point(spatial.raw)) return 'position-unavailable';
    if (!fresh(spatial.raw.timestamp, now, 15000)) return 'position-stale';
    if (!spatial.accepted) return 'position-unavailable';
    const qualification = spatial.qualification;
    if (!qualification || !['surveyed-checkpoint', 'qualified-indoor-provider'].includes(qualification.method)) return 'localization-unqualified';
    if (!qualification.evidenceId || qualification.mapId !== route.mapId || qualification.coverage !== 'inside' ||
        !fresh(qualification.observedAt, now, 15000) || !finite(qualification.validUntil) || qualification.validUntil < now)
      return 'localization-unqualified';
    if (!finite(qualification.maxPositionErrorMeters) || qualification.maxPositionErrorMeters <= 0 ||
        !finite(qualification.maxCrossTrackMeters) || qualification.maxCrossTrackMeters < 0 ||
        !finite(qualification.maxHeadingErrorDegrees) || qualification.maxHeadingErrorDegrees <= 0 ||
        !finite(qualification.minFloorConfidence) || qualification.minFloorConfidence <= 0 || qualification.minFloorConfidence > 1)
      return 'localization-bounds';
    if (!finite(spatial.raw.accuracy) || spatial.raw.accuracy < 0 || spatial.raw.accuracy > qualification.maxPositionErrorMeters)
      return 'position-accuracy';
    const floor = qualification.floor;
    if (!floor?.floorId || !['provider', 'surveyed-checkpoint'].includes(floor.provenance) ||
        !finite(floor.confidence) || floor.confidence < qualification.minFloorConfidence || floor.confidence > 1 ||
        spatial.floor?.floorId !== floor.floorId || !['provider', 'surveyed-checkpoint'].includes(spatial.floor.provenance) ||
        !finite(spatial.floor.confidence) || spatial.floor.confidence < qualification.minFloorConfidence || spatial.floor.confidence > 1 ||
        spatial.committed?.floorId !== floor.floorId) return 'floor-unqualified';
    if (!point(spatial.committed) || !finite(spatial.committed.alongPathMeters) || spatial.committed.alongPathMeters < 0 ||
        !point(spatial.projected) || !finite(spatial.projected.alongPathMeters) || spatial.projected.alongPathMeters < 0 ||
        !finite(spatial.projected.offRouteMeters) || spatial.projected.offRouteMeters < 0 ||
        spatial.projected.offRouteMeters > qualification.maxCrossTrackMeters) return 'off-route';
    return null;
  }

  const messages = {
    'session-error': 'AR stopped. Return to the map and reopen Live View.',
    'route-unavailable': 'Generate a route on the map.',
    'camera-unavailable': 'Start the camera to use Live View.',
    'engine-unavailable': 'The camera is running; world tracking is not ready. Use the map while it starts.',
    'tracking-unavailable': 'Finding your surroundings. Move your phone slowly.',
    'position-contract': 'Waiting for a complete navigation snapshot from the map.',
    'navigation-sync': 'The navigation update is incomplete or inconsistent. Waiting for the map to synchronize.',
    'position-unavailable': 'Location is unavailable. Use the map to continue.',
    'position-stale': 'Location is out of date. Use the map while it recovers.',
    'localization-unqualified': 'Indoor location is not verified. Use the map to continue.',
    'localization-bounds': 'Indoor positioning has no verified accuracy bounds. Use the map.',
    'position-accuracy': 'Location accuracy is insufficient. Use the map while it recovers.',
    'floor-unqualified': 'Your floor is not verified. Check your location on the map.',
    'off-route': 'Your position does not match the route. Check the map.',
    'heading-reference': 'An absolute facing reference is unavailable. Use the map.',
    'heading-stale': 'Facing information is out of date. Hold your phone steady.',
    'heading-accuracy': 'Facing accuracy is not verified. Use the map.',
    'heading-north-reference': 'The heading is not registered to map north. Use the map.',
    'heading-axis': 'The phone heading is not related to the camera view. Use the map.',
    'registration-required': 'Align the route at your verified location.',
  };

  function evaluate(input) {
    const route = input.route;
    let reason = !route?.routeId || !Number.isInteger(route.routeVersion) || !route.mapId || !route.pathCoordinates?.length
      || route.pathCoordinates.length < 2 || route.routeVersion < 1 ? 'route-unavailable' : input.sessionError ? 'session-error' : !input.cameraReady ? 'camera-unavailable'
        : input.engineReady === false ? 'engine-unavailable' : !input.trackingReady ? 'tracking-unavailable' : input.navigationSyncReason ? 'navigation-sync' : localizationStatus(input.spatial, route, input.now);
    const locationReason = route ? localizationStatus(input.spatial, route, input.now) : 'position-contract';
    const headingReason = headingStatus(input.heading, input.now, input.spatial?.qualification?.maxHeadingErrorDegrees);
    const canCalibrate = !reason && !headingReason;
    const registration = input.registration;
    const registered = !!(registration?.mode === 'absolute-heading' && registration.worldSessionId === input.worldSessionId &&
      registration.mapId === route?.mapId && registration.evidenceId === input.spatial?.qualification?.evidenceId &&
      registration.floorId === input.spatial?.floor?.floorId && registration.headingReference === 'true');
    // An established camera-world transform does not need a new compass event each frame.
    if (!reason && !registered) reason = headingReason || 'registration-required';
    const calibrationReason = reason && reason !== 'registration-required' ? reason : headingReason;
    return { reason, locationReason, headingReason, registered, message: reason ? messages[reason] : 'Route guidance ready',
      localizationQualified: locationReason == null, canCalibrate,
      calibrationReason, calibrationMessage: calibrationReason ? messages[calibrationReason] : 'Ready to estimate route alignment.',
      canShowWorldGuidance: !reason && registered && !input.arrived,
      canGiveNavigationInstruction: !reason && registered && !input.arrived,
      arrivalPresentation: input.arrived ? (locationReason == null && route?.pathCoordinates?.at(-1)?.floorId === input.spatial?.floor?.floorId
        ? 'arrived' : 'route-complete') : null };
  }

  // UI state comes from evidence reasons, never from a generic uncertain flag.
  function guidanceState(readiness, parentStatus) {
    const reason = readiness?.reason || 'navigation-unavailable';
    let label = 'Navigation unavailable', group = 'route', trackingLabel = 'Map guidance available';
    if (['route-unavailable','position-contract','navigation-sync'].includes(reason)) label = 'Synchronizing navigation';
    else if (reason === 'session-error') { label = 'Live View unavailable'; trackingLabel = label; }
    else if (reason === 'camera-unavailable') { label = 'Start the camera'; group = 'camera'; trackingLabel = 'Camera needed'; }
    else if (reason === 'engine-unavailable') { label = 'Camera preview only'; group = 'engine'; trackingLabel = 'Camera active'; }
    else if (reason === 'tracking-unavailable') { label = 'Finding your surroundings'; group = 'tracking'; trackingLabel = 'Finding surroundings…'; }
    else if (reason.startsWith('position-')) { label = parentStatus === 'acquiring' ? 'Finding your location' : 'Position uncertain'; group = 'position'; trackingLabel = 'Location needed'; }
    else if (reason === 'floor-unqualified') { label = 'Verify your floor'; group = 'floor'; }
    else if (reason === 'off-route') { label = 'Check the route on the map'; group = 'position'; }
    else if (reason.startsWith('localization-')) { label = 'AR location not verified'; group = 'localization'; }
    else if (reason.startsWith('heading-')) {
      label = reason === 'heading-axis' ? 'Camera heading unavailable' : reason === 'heading-north-reference' ? 'Heading reference unavailable' : reason === 'heading-reference' ? 'Finding your direction' : 'Heading uncertain';
      group = 'heading'; trackingLabel = 'Heading needed';
    } else if (reason === 'registration-required') { label = 'Align the route'; group = 'registration'; trackingLabel = 'Alignment needed'; }
    return { reason, label, group, trackingLabel, message: readiness?.message || 'Use the map to continue.',
      requiresAlignment: reason === 'registration-required' && readiness?.canCalibrate === true };
  }

  // Rendering permission is separate from qualified navigation. The experimental
  // transform is a deliberately user-supplied route-facing guess, never evidence.
  function presentation(readiness, input) {
    const base = { ...guidanceState(readiness, input.parentStatus), readiness };
    if (readiness.canShowWorldGuidance && input.calibrated !== false)
      return { ...base, mode:'qualified', canRender:true, canAlign:readiness.canCalibrate, trackingLabel:'AR guidance ready' };
    const hidden = { ...base, mode:'hidden', canRender:false, canAlign:readiness.canCalibrate };
    if (input.arrived) return { ...hidden, canAlign:false, trackingLabel:'Route complete' };
    if (!input.experimentalEnabled || input.arrived || !input.parentLive) return hidden;
    const s = input.spatial, route = input.route;
    const hardFailure = ['route-unavailable','session-error','camera-unavailable','engine-unavailable','tracking-unavailable','navigation-sync','position-contract','position-stale'];
    if (hardFailure.includes(readiness.reason) || !s || s.routeId !== route?.routeId ||
        s.routeVersion !== route?.routeVersion || s.mapId !== route?.mapId) return hidden;
    if (!s.accepted || !input.parentReliable || !point(s.raw) || !fresh(s.raw.timestamp,input.now,15000) ||
        !finite(s.raw.accuracy) || s.raw.accuracy < 0)
      return { ...hidden, label:'Position uncertain', message:'GPS is unavailable or unreliable. Use the map.', group:'position' };
    if (s.raw.source !== 'gps') return hidden;
    const c = s.committed, index = c?.segmentIndex, path = route.pathCoordinates;
    if (!point(c) || !finite(c.alongPathMeters) || c.alongPathMeters < 0 || !c.floorId ||
        !Number.isInteger(index) || index < 0 || index >= path.length - 1 ||
        path[index].floorId !== c.floorId || path[index+1].floorId !== c.floorId ||
        !point(path[index]) || !point(path[index+1]) ||
        (path[index].latitude === path[index+1].latitude && path[index].longitude === path[index+1].longitude)) return hidden;
    const r = input.registration;
    const registered = input.calibrated && r?.mode === 'experimental-route-facing' && r.headingReference === 'assumed-route-facing' &&
      r.worldSessionId === input.worldSessionId && r.mapId === route.mapId &&
      r.routeId === route.routeId && r.routeVersion === route.routeVersion && r.floorId === c.floorId;
    return { ...hidden, canRender:!!registered, canAlign:true, requiresAlignment:!registered,
      mode:registered ? 'experimental' : 'hidden', group:'experimental',
      trackingLabel:'Experimental GPS-AR', label:registered ? 'Experimental GPS-AR' : 'Align GPS-AR test',
      message:registered ? 'GPS, floor and facing alignment are unverified. Follow the map.'
        : 'Test only: face the active route direction shown on the map, then tap Align test to route. GPS, floor and facing are unverified.' };
  }

  root.FplacesSpatialContract = { headingFromEvent, headingStatus, trueHeading, localizationStatus, evaluate, guidanceState, presentation };
})(typeof globalThis !== 'undefined' ? globalThis : this);
