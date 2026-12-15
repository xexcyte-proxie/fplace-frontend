/**
 * Incremental AR path — a sliding window of at most N world-anchored chevrons.
 * Meshes are reconciled to the domain slot set; extras are removed. Corners are
 * drawn as smooth curves of evenly spaced arrows; occupancy still refuses any
 * arrow that would overlap another, so arrows cannot pile.
 */
(function () {
  const TRAIL_GROUP_NAME = "ar_navigation_incremental_path";
  const DESTINATION_GROUP_NAME = "ar_navigation_destination";
  const FADE_IN_MS = 280;


  let pathKeyCache = null;
  let nextInstanceId = 1;
  const membershipGate = window.FplacesIncrementalPathSpawn.createMembershipGate();
  let cameraRef = null;
  /** Route direction where the user is: chevrons turned well away from it stand up. */
  let userRouteDirection = null;
  let cameraPoint = null;
  let directionOrigin = null;
  let directionTip = null;
  let trailGroup = null;
  let destinationGroup = null;
  let spawnedKeys = new Set();
  let pulsePhase = 0;
  let lastPulseAt = 0;
  let lastVisualsAt = -Infinity;

  function cfg() {
    return window.FPLACES_AR_CONFIG || {};
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function segmentKey(place) {
    return `seg:${round2(place.alongM)}`;
  }

  function spawnApi() {
    return window.FplacesIncrementalPathSpawn;
  }

  function yawFromDirection(dx, dz) {
    return window.FplacesQuaternionAlignment?.pathHeadingYawRad?.(dx, dz) ?? Math.atan2(dx, dz) + Math.PI;
  }

  // The rounded path and its marks are rebuilt only when the route's coordinates
  // (compared by value: callers may update points in place) or the config change.
  let filletCache = { signature: null, config: null, path: null, marks: null };

  function pointsSignature(points) {
    let sig = String(points.length);
    for (const p of points) sig += `|${p?.x},${p?.z}`;
    return sig;
  }

  function filletedPath(points) {
    const config = cfg().trailPath;
    const signature = pointsSignature(points);
    if (filletCache.signature === signature && filletCache.config === config) return filletCache;
    const api = spawnApi();
    const path = api?.buildFilletedPath?.(points, cfg()) ?? null;
    filletCache = { signature, config, path, marks: path ? api.trailMarksOnPath(path, cfg()) : null };
    return filletCache;
  }

  /**
   * One chevron at rounded-path metres `s`: on the arc inside a corner, and yawed
   * along the path's own direction at that point, so a bend turns step by step.
   */
  function placementAtS(path, s, floorY) {
    const at = spawnApi().pathPointAtS(path, s);
    return {
      x: at.x,
      y: floorY,
      z: at.z,
      rotationY: yawFromDirection(at.dirX, at.dirZ),
      // Millimetre precision: keeps slot keys and logged metres free of float noise.
      alongM: Math.round(spawnApi().pathUAtS(path, s) * 1000) / 1000,
      trailS: s,
      kind: at.kind,
      segmentIndex: at.segmentIndex,
      routeDirection: { x: at.dirX, z: at.dirZ },
    };
  }

  /** Placements for marks given in original-polyline metres (2D navigation metres). */
  function placementsAtMarks(points, marks, floorY) {
    if (!marks?.length || !Number.isFinite(floorY)) return [];
    const { path } = filletedPath(points);
    if (!path) return [];
    const out = [];
    for (const mark of marks) {
      if (!Number.isFinite(mark) || mark < 0 || mark > path.totalU) continue;
      const place = placementAtS(path, spawnApi().pathSAtU(path, mark), floorY);
      place.alongM = mark;
      out.push(place);
    }
    return out;
  }

  function resolveTrailDensity(alongM, totalLen) {
    const spawn = window.FplacesIncrementalPathSpawn?.resolveTrailMarks?.(
      alongM,
      totalLen,
      cfg(),
    );
    if (spawn) return spawn;
    return {
      spacing: 2,
      revealAheadM: 16,
      maxVisible: 8,
      nearScale: 1,
      remaining: Math.max(0, totalLen - alongM),
      clearTrail: false,
      spawnFrom: alongM + 2,
      spawnTo: alongM + 16,
      canSpawn: true,
      minSeparationM: 1,
      marks: [],
      candidates: [],
    };
  }

  function ensureTrailGroup(THREE, scene) {
    if (trailGroup && scene.getObjectByName(TRAIL_GROUP_NAME)) {
      return trailGroup;
    }
    trailGroup = new THREE.Group();
    directionOrigin = new THREE.Vector3();
    directionTip = new THREE.Vector3();
    trailGroup.name = TRAIL_GROUP_NAME;
    scene.add(trailGroup);
    return trailGroup;
  }

  /**
   * Chevrons leaving the window wait here (outside the scene) and are reused for
   * the next ones entering it, so walking does not create or dispose meshes.
   */
  let meshPool = [];

  function poolCapacity() {
    return Math.max(0, spawnApi()?.trailPathConfig?.(cfg())?.maxChevrons ?? 32);
  }

  function spawnPlacement(THREE, group, place) {
    const fade = cfg().trailArrowOpacity ?? 0.95;
    let mesh = meshPool.pop();
    if (mesh) {
      mesh.userData = { kind: place.kind || "straight" };
      mesh.visible = true;
      const body = mesh.children[0];
      if (body) {
        body.rotation.x = 0;
        body.rotation.y = 0;
        body.rotation.z = 0;
        body.position.y = 0;
        body.userData.tiltRad = 0;
      }
    } else {
      const factory = window.FplacesFloorArrows?.createTrailSegment;
      if (!factory) return null;
      // Chevron size comes from trailPath.chevronWidthM / chevronLengthM, not a scale.
      mesh = factory(THREE, place, fade, 1);
    }
    applyPlacement(mesh, place);
    mesh.userData.spawnAt = performance.now();
    mesh.userData.targetOpacity = fade;
    mesh.userData.segmentKey = segmentKey(place);
    mesh.userData.alongM = place.alongM;
    mesh.userData.trailInstanceId = nextInstanceId++;
    group.add(mesh);
    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.record('create', {
      id: mesh.userData.trailInstanceId, slot: mesh.userData.segmentKey, alongM: place.alongM,
    });
    return mesh;
  }

  /** The trail piece nearest the user is drawn as a solid triangle that heads the trail. */
  function styleTrailStart(THREE, group) {
    const style = window.FplacesFloorArrows?.styleTrailSegment;
    if (!style || !group) return;
    const useStart = cfg().trailStartTriangle !== false;
    let first = null;
    for (const child of group.children) {
      if (!Number.isFinite(child.userData?.alongM)) continue;
      if (!first || child.userData.alongM < first.userData.alongM) first = child;
    }
    group.children.forEach((child) => style(THREE, child, useStart && child === first ? "start" : "chevron"));
  }

  function applyPlacement(mesh, place) {
    mesh.position.set(place.x, place.y, place.z);
    mesh.rotation.y = place.rotationY ?? 0;
    mesh.userData.segmentIndex = place.segmentIndex;
    mesh.userData.routeDirection = place.routeDirection;
  }

  /** Take a chevron out of the trail and keep it for reuse (or dispose it if the pool is full). */
  function releaseTrailChild(child, reason = "slot-window-change") {
    if (!child) return;
    if (meshPool.length >= poolCapacity()) {
      disposeTrailChild(child, reason);
      return;
    }
    window.FplacesTrailDiagnostics?.removed(child, reason);
    child.visible = false;
    meshPool.push(child);
  }

  function disposePool() {
    meshPool.forEach((child) => child.traverse((obj) => {
      if (obj.isMesh && obj.material && !Array.isArray(obj.material)) obj.material.dispose?.();
    }));
    meshPool = [];
  }

  function disposeTrailChild(child, reason = "slot-window-change") {
    if (!child) return;
    window.FplacesTrailDiagnostics?.removed(child, reason);
    child.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.material && !Array.isArray(obj.material)) {
        obj.material.dispose?.();
      }
    });
  }

  function disposeOwnedMeshes(root) {
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.geometry?.dispose?.();
      if (obj.material && !Array.isArray(obj.material)) {
        obj.material.dispose?.();
      } else if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m?.dispose?.());
      }
    });
  }

  function clearTrailMeshes() {
    membershipGate.reset();
    if (!trailGroup) return;
    const toRemove = [...trailGroup.children];
    toRemove.forEach((child) => {
      if (child.userData?.segmentKey) {
        spawnedKeys.delete(child.userData.segmentKey);
      }
      trailGroup.remove(child);
      releaseTrailChild(child, "arrival-window");
    });
  }

  /**
   * Commit stable desired membership, then add missing slots and remove obsolete ones.
   */
  function reconcileTrail(THREE, group, desired) {
    const desiredKeys = new Set(desired.map((place) => segmentKey(place)));
    const configured = cfg().trailMembershipStableMs;
    const delay = Number.isFinite(configured) ? Math.max(0, Math.min(500, configured)) : 180;
    const accepted = membershipGate.accept([...desiredKeys].join('|'), performance.now(), delay);
    if (!accepted) {
      // Keep existing membership while still refreshing unchanged transforms.
      desired.forEach(place => {
        const retained = group.children.find(child => child.userData.segmentKey === segmentKey(place));
        if (retained) applyPlacement(retained, place);
      });
      return;
    }

    [...group.children].forEach((child) => {
      const key = child.userData?.segmentKey;
      if (key && desiredKeys.has(key)) return;
      if (key) spawnedKeys.delete(key);
      group.remove(child);
      releaseTrailChild(child);
    });

    const have = new Set(
      group.children
        .map((child) => child.userData?.segmentKey)
        .filter(Boolean),
    );

    desired.forEach((place) => {
      const key = segmentKey(place);
      if (have.has(key)) {
        const retained = group.children.find(child => child.userData?.segmentKey === key);
        applyPlacement(retained, place);
        return;
      }
      spawnedKeys.add(key);
      spawnPlacement(THREE, group, place);
    });
  }

  /** Size, colour and motion of the destination pin (config destinationPin overrides). */
  function destinationPinConfig() {
    return {
      heightM: 1.4, // Tip to top of the pin head.
      headRadiusM: 0.42,
      depthM: 0.14, // Thickness, so the spinning pin never turns paper-thin.
      hoverM: 0.12, // Tip floats this far above the floor.
      bobM: 0.05,
      spinDegPerSec: 120,
      color: 0xe53935, // Red face.
      edgeColor: 0x9e1b1b, // Darker red sides.
      dotColor: 0xffffff, // White dot in the head.
      ...(cfg().destinationPin || {}),
    };
  }

  /**
   * Classic map-pin outline in the XY plane: a round head on a point, tip at the origin.
   * The sides run tangent from the tip to the head, so the outline is one smooth teardrop.
   */
  function pinOutline(THREE, heightM, radiusM, segments = 40) {
    const centreY = heightM - radiusM;
    const phi = Math.acos(Math.min(1, radiusM / centreY)); // Tangent points either side of straight down.
    const start = -Math.PI / 2 + phi;
    const sweep = 2 * Math.PI - 2 * phi;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    for (let i = 0; i <= segments; i++) {
      const a = start + (sweep * i) / segments;
      shape.lineTo(Math.cos(a) * radiusM, centreY + Math.sin(a) * radiusM);
    }
    shape.closePath();
    return shape;
  }

  function ensureDestinationMarker(THREE, scene, destPoint, floorY) {
    if (!destPoint) return null;
    if (destinationGroup && scene.getObjectByName(DESTINATION_GROUP_NAME)) {
      destinationGroup.position.set(destPoint.x, floorY, destPoint.z);
      destinationGroup.visible = true;
      return destinationGroup;
    }
    if (parkedDestination) {
      destinationGroup = parkedDestination;
      parkedDestination = null;
      scene.add(destinationGroup);
      destinationGroup.position.set(destPoint.x, floorY, destPoint.z);
      destinationGroup.visible = true;
      return destinationGroup;
    }

    destinationGroup = new THREE.Group();
    destinationGroup.name = DESTINATION_GROUP_NAME;
    const pc = destinationPinConfig();
    const unlit = (color, extra) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.97, depthTest: true, ...extra });

    // Big red location pin standing on the destination, spinning in updateVisuals.
    const pin = new THREE.Group();
    pin.name = "ar_navigation_destination_pin";
    const bodyGeom = new THREE.ExtrudeGeometry(pinOutline(THREE, pc.heightM, pc.headRadiusM), {
      depth: pc.depthM, bevelEnabled: false, steps: 1, curveSegments: 1,
    });
    const body = new THREE.Mesh(bodyGeom, [unlit(pc.color), unlit(pc.edgeColor)]);
    body.position.z = -pc.depthM / 2; // Centre the thickness on the spin axis.
    body.renderOrder = 620;
    const dotGeom = new THREE.CylinderGeometry(pc.headRadiusM * 0.42, pc.headRadiusM * 0.42, pc.depthM + 0.01, 32);
    const dot = new THREE.Mesh(dotGeom, unlit(pc.dotColor, { opacity: 1 }));
    dot.rotation.x = Math.PI / 2; // Face out of both sides of the head.
    dot.position.y = pc.heightM - pc.headRadiusM;
    dot.renderOrder = 621;
    pin.add(body, dot);
    pin.position.y = pc.hoverM;

    // Pulsing red ring on the floor under the pin.
    const ringGeom = new THREE.RingGeometry(0.4, 0.5, 40);
    const ring = new THREE.Mesh(ringGeom, unlit(pc.color, { opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    ring.renderOrder = 617;

    destinationGroup.add(ring, pin);
    destinationGroup.userData.pin = pin;
    destinationGroup.userData.ring = ring;
    destinationGroup.position.set(destPoint.x, floorY, destPoint.z);
    destinationGroup.userData.isDestination = true;
    destinationGroup.visible = true;
    scene.add(destinationGroup);

    window.FplacesArDebug?.log?.("IncrementalPath", "Destination marker placed", {
      x: round2(destPoint.x),
      z: round2(destPoint.z),
    });

    return destinationGroup;
  }

  function hideDestinationMarker() {
    if (!destinationGroup) return;
    destinationGroup.visible = false;
  }

  function readArrowDirection(mesh) {
    // Read the body's final world transform, including any parent rotation.
    const body = mesh.children[0];
    body.localToWorld(directionOrigin.set(0, 0, 0));
    body.localToWorld(directionTip.set(0, 0, -1));
    const x = directionTip.x - directionOrigin.x;
    const z = directionTip.z - directionOrigin.z;
    const length = Math.hypot(x, z);
    return { x: x / length, z: z / length };
  }

  function validateArrowDirection(mesh) {
    const expected = mesh.userData.routeDirection;
    let forward = readArrowDirection(mesh);
    let dot = forward.x * expected?.x + forward.z * expected?.z;
    if (!(dot > 1e-6) && expected && [expected.x, expected.z].every(Number.isFinite)) {
      const previousYaw = mesh.rotation.y;
      // Repair from independent route evidence, not the heading converter that
      // may have produced the reversal. True U-turns keep their own segment.
      const delta = Math.atan2(forward.z * expected.x - forward.x * expected.z, dot);
      mesh.rotation.y = Number.isFinite(delta) && Number.isFinite(previousYaw)
        ? previousYaw + delta
        : Math.atan2(-expected.x, -expected.z);
      forward = readArrowDirection(mesh);
      dot = forward.x * expected.x + forward.z * expected.z;
      if (window.FplacesTrailDiagnostics?.enabled && (dot > 1e-6 || mesh.userData.directionValid !== false)) {
        window.FplacesTrailDiagnostics.record('direction-guard', {
          id: mesh.userData.trailInstanceId, segmentIndex: mesh.userData.segmentIndex,
          alongM: mesh.userData.alongM, previousYaw, yaw: mesh.rotation.y,
          routeDirection: expected, directionDot: Number.isFinite(dot) ? dot : null,
          result: dot > 1e-6 ? 'corrected' : 'hidden',
        });
      }
    }
    mesh.userData.directionDot = Number.isFinite(dot) ? dot : null;
    mesh.userData.directionValid = dot > 1e-6;
    return mesh.userData.directionValid;
  }

  function cameraProximity(mesh) {
    if (!cameraRef || !cameraPoint) return 1;
    let nearestDepth = Infinity;
    // An anchor can be in front while a wing or tip crosses the near plane.
    // Bound the whole transformed mesh, including its scale and thickness.
    mesh.traverse((body) => {
      if (!body.isMesh) return;
      if (!body.geometry.boundingBox) body.geometry.computeBoundingBox();
      const { min, max } = body.geometry.boundingBox;
      for (let corner = 0; corner < 8; corner++) {
        cameraPoint.set(corner & 1 ? max.x : min.x, corner & 2 ? max.y : min.y, corner & 4 ? max.z : min.z);
        body.localToWorld(cameraPoint);
        cameraRef.worldToLocal(cameraPoint);
        const depth = -cameraPoint.z;
        nearestDepth = Number.isFinite(depth) ? Math.min(nearestDepth, depth) : -Infinity;
      }
    });
    mesh.userData.nearestCameraDepthM = Number.isFinite(nearestDepth) ? nearestDepth : null;
    if (!Number.isFinite(nearestDepth)) return 0;
    const minDepth = Math.max(cfg().trailMinCameraDepthM ?? 0.8, cameraRef.near ?? 0);
    const fadeM = Math.max(0.001, cfg().trailCameraFadeM ?? 0.6);
    return Math.max(0, Math.min(1, (nearestDepth - minDepth) / fadeM));
  }

  /**
   * Anti-flattening: a flat chevron far away is seen almost edge-on. Tilt it toward
   * the camera in proportion to distance (0° at the camera, maxTiltDeg at
   * tiltFullM), about its centre line, and lift it so no corner sinks below the
   * floor. Chevrons seen side-on also stand up on edge (up to sideTiltDeg). Only the
   * body child tilts; the anchor's position and yaw do not change.
   */
  function applyTilt(mesh) {
    const body = mesh.children[0];
    const cam = cameraRef?.position;
    if (!body || !cam || ![cam.x, cam.z].every(Number.isFinite)) return;
    const tp = spawnApi().trailPathConfig(cfg());
    const dx = cam.x - mesh.position.x;
    const dz = cam.z - mesh.position.z;
    const dist = Math.hypot(dx, dz);
    if (!(dist > 1e-6)) {
      body.rotation.x = 0; body.rotation.y = 0; body.rotation.z = 0; body.position.y = 0; body.userData.tiltRad = 0;
      return;
    }
    // Direction to the camera in the chevron's own (yawed) frame.
    const yaw = mesh.rotation.y || 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const lx = (cos * dx - sin * dz) / dist;
    const lz = (sin * dx + cos * dz) / dist;
    const maxTilt = Math.max(0, tp.maxTiltDeg) * Math.PI / 180;
    const tiltFullM = tp.tiltFullM > 0 ? tp.tiltFullM : tp.drawDistanceM;
    const distanceTilt = tiltFullM > 0 ? maxTilt * Math.min(1, dist / tiltFullM) : 0;
    // Past a turn (its route direction turned well away from the user's own), a chevron
    // stands up on its edge like a sign, rolled about its own line toward the camera so it
    // reads as > or <. The whole leg after the turn stands, like the reference; chevrons on
    // a gentle curve or slight turn stay flat on the floor, so they never stack up.
    // Only from sideTiltFromM away: chevrons next to the user stay on the floor.
    const smooth = (t) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
    const rd = mesh.userData.routeDirection, ud = userRouteDirection;
    const turnDeg = rd && ud
      ? Math.acos(Math.max(-1, Math.min(1, rd.x * ud.x + rd.z * ud.z))) * 180 / Math.PI : 0;
    // ...and only while the camera sees it broadside: a sign seen end-on (looking along the
    // new leg, e.g. once the user faces it) is a thin sliver, and oblique ones overlap, so
    // those lie back down flat.
    const sinFrom = Math.sin(tp.sideViewFromDeg * Math.PI / 180);
    const sinFull = Math.sin(tp.sideViewFullDeg * Math.PI / 180);
    const view = smooth((Math.abs(lx) - sinFrom) / Math.max(0.01, sinFull - sinFrom));
    const side = view * smooth((turnDeg - tp.sideOnFromDeg) / Math.max(0.01, tp.sideOnFullDeg - tp.sideOnFromDeg));
    const near = smooth((dist - tp.sideTiltFromM) / Math.max(0.01, tp.sideTiltFullM - tp.sideTiltFromM));
    const sideTilt = Math.max(0, tp.sideTiltDeg) * Math.PI / 180 * side * near;
    const tilt = Math.max(distanceTilt, sideTilt);
    if (!(tilt > 0)) {
      body.rotation.x = 0; body.rotation.y = 0; body.rotation.z = 0; body.position.y = 0; body.userData.tiltRad = 0;
      return;
    }
    // Standing chevrons roll purely about their own line (toward the camera's side);
    // the distance lean tips straight toward the camera.
    const roll = sideTilt >= distanceTilt;
    const tx = roll ? (lx >= 0 ? 1 : -1) : lx;
    const tz = roll ? 0 : lz;
    // Exact rotation of the face normal from straight up toward the camera (lx, lz),
    // about the horizontal axis perpendicular to that direction: a chevron the camera
    // sees from behind pitches up, one seen side-on rolls about its own travel line
    // (standing up like a sign, its point still along the route). Axis-angle → XYZ Euler.
    body.userData.tiltRad = tilt; // read by telemetry and tests
    const ax = tz, az = -tx;
    const c = Math.cos(tilt), s = Math.sin(tilt), C = 1 - c;
    body.rotation.x = Math.atan2(ax * s, c + az * az * C);
    body.rotation.y = Math.asin(Math.max(-1, Math.min(1, ax * az * C)));
    body.rotation.z = Math.atan2(az * s, c + ax * ax * C);
    // Raise the chevron by its deepest corner so nothing sinks below the floor.
    // Height of a body-local point (x, 0, z) after the rotation: az·s·x − ax·s·z.
    if (!body.geometry?.boundingBox) body.geometry?.computeBoundingBox?.();
    const box = body.geometry?.boundingBox;
    const xs = box ? [box.min.x, box.max.x] : [-tp.chevronWidthM / 2, tp.chevronWidthM / 2];
    const zs = box ? [box.min.z, box.max.z] : [-tp.chevronLengthM / 2, tp.chevronLengthM / 2];
    let lowest = 0;
    for (const x of xs) for (const z of zs) lowest = Math.min(lowest, az * s * x - ax * s * z);
    body.position.y = -lowest;
  }

  function applyFadeIn(mesh, now) {
    const spawnAt = mesh.userData.spawnAt ?? now;
    const target = mesh.userData.targetOpacity ?? 1;
    const t = Math.min(1, (now - spawnAt) / FADE_IN_MS);
    const valid = validateArrowDirection(mesh);
    if (valid) applyTilt(mesh);
    const proximity = valid ? cameraProximity(mesh) : 0;
    mesh.visible = proximity > 0;
    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.depthChanged(mesh, now);
    const opacity = target * (0.25 + 0.75 * t) * proximity;
    mesh.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        obj.material.opacity = opacity;
      }
    });
  }

  function updateVisuals(now) {
    if (!trailGroup) return;
    if (now - lastVisualsAt < 2) return;
    lastVisualsAt = now;
    trailGroup.children.forEach((child) => applyFadeIn(child, now));
    window.FplacesSpatialAlignment?.sampleArrowVisibility?.(cameraRef, trailGroup, now);

    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.sample(cameraRef, trailGroup, now);
    if (!destinationGroup?.visible) return;
    const dt = lastPulseAt ? Math.min(0.1, (now - lastPulseAt) / 1000) : 0;
    lastPulseAt = now;
    pulsePhase += dt * 2.4;
    const { pin, ring } = destinationGroup.userData;
    const pc = destinationPinConfig();
    // Spin about its own vertical axis, bobbing gently; the floor ring pulses.
    if (pin) {
      pin.rotation.y = (pin.rotation.y + dt * pc.spinDegPerSec * Math.PI / 180) % (Math.PI * 2);
      pin.position.y = pc.hoverM + Math.sin(pulsePhase * 1.3) * pc.bobM;
    }
    if (ring) ring.scale.setScalar(0.85 + Math.sin(pulsePhase) * 0.15);
  }

  /** Destination marker kept (hidden, out of the scene) across a recycle, for reuse. */
  let parkedDestination = null;

  /**
   * Clear the trail. recycle (re-align, route moved, section change): chevrons go back to
   * the pool and the destination marker is parked, materials intact. Disposing them made
   * iOS recompile the trail shaders on every rebuild (multi-second stalls). Otherwise
   * (leaving AR) everything is disposed.
   */
  function reset(scene, reason = "geometry-change", options = {}) {
    const recycle = options.recycle === true;
    membershipGate.reset();
    pathKeyCache = null;
    cameraRef = null;
    userRouteDirection = null;
    cameraPoint = null;
    directionOrigin = null;
    directionTip = null;
    spawnedKeys = new Set();
    pulsePhase = 0;
    lastPulseAt = 0;
    lastVisualsAt = -Infinity;

    if (scene) {
      const trail = scene.getObjectByName(TRAIL_GROUP_NAME);
      if (trail) {
        [...trail.children].forEach((child) => {
          trail.remove(child);
          if (recycle) releaseTrailChild(child, reason);
          else disposeTrailChild(child, reason);
        });
        scene.remove(trail);
      }
      const dest = scene.getObjectByName(DESTINATION_GROUP_NAME);
      if (dest) {
        scene.remove(dest);
        if (recycle) { dest.visible = false; parkedDestination = dest; }
        else disposeOwnedMeshes(dest);
      }
    }
    if (!recycle) {
      disposePool();
      if (parkedDestination) disposeOwnedMeshes(parkedDestination);
      parkedDestination = null;
    }
    trailGroup = null;
    destinationGroup = null;
  }

  function extend(THREE, scene, points, options) {
    const DBG = window.FplacesArDebug;
    if (!THREE || !scene) return null;
    if (!points?.length || points.length < 2) { reset(scene, "no-route", { recycle: true }); return null; }

    const floorY = options?.floorY ?? 0.04;
    const userX = options?.cameraX;
    const userZ = options?.cameraZ;
    if (userX == null || userZ == null) return null;

    const key = options?.geometryIdentity ?? points;
    if (key !== pathKeyCache) {
      DBG?.log?.("IncrementalPath", "Route changed - reset incremental path", {
        previousKey: pathKeyCache,
        pathKey: key,
      });
      // Keep meshes/materials for reuse: disposing them makes iOS recompile shaders (frame stalls).
      reset(scene, "route-change", { recycle: true });
      pathKeyCache = key;
    }

    cameraRef = options?.camera || null;
    if (cameraRef && !cameraPoint) cameraPoint = new THREE.Vector3();

    const navAlong =
      typeof options?.alongPathM === "number" && Number.isFinite(options.alongPathM)
        ? options.alongPathM
        : null;
    const camAlong =
      window.FplacesFloorArrows?.findAlongPathM?.(points, userX, userZ) ?? null;
    // Caller already reconciled authoritative navigation with visual progress.
    const findAlong = navAlong ?? (Number.isFinite(camAlong) ? camAlong : 0);
    if (window.FplacesTrailDiagnostics?.enabled) window.FplacesTrailDiagnostics.progress({
      cameraAlongM: camAlong, selectedAlongM: findAlong, selectedSource: navAlong != null ? 'navigation' : 'camera',
    });

    const { path, marks: allMarks } = filletedPath(points);
    if (!path || !Number.isFinite(floorY)) { reset(scene, 'invalid-route', { recycle: true }); return null; }
    const totalLen = path.totalU;
    const density = resolveTrailDensity(findAlong, totalLen);
    const remaining = Math.max(0, totalLen - findAlong);
    const destRevealM = cfg().destinationRevealRemainingM ?? 8;
    const group = ensureTrailGroup(THREE, scene);

    if (options?.isFinalSection !== false && remaining <= destRevealM) {
      const dest = points[points.length - 1];
      ensureDestinationMarker(THREE, scene, dest, floorY);
    } else {
      hideDestinationMarker();
    }

    if (density.clearTrail) {
      clearTrailMeshes();
      updateVisuals(performance.now());
      return group;
    }

    // Window on the rounded path, measured from the user's position: start a little
    // ahead (the spawn window's pass/lead gap), end drawDistanceM ahead. A bend shows
    // only once its marks fall inside this window.
    const tp = spawnApi().trailPathConfig(cfg());
    const userS = spawnApi().pathSAtU(path, findAlong);
    const here = spawnApi().pathPointAtS(path, Math.min(userS, path.totalS));
    userRouteDirection = here && Number.isFinite(here.dirX) && Number.isFinite(here.dirZ) ? { x: here.dirX, z: here.dirZ } : null;
    const fromS = userS + Math.max(0, density.spawnFrom - findAlong);
    const toS = Math.min(path.totalS - 0.2, userS + tp.drawDistanceM);
    const raw = [];
    if (density.canSpawn !== false) {
      for (const mark of allMarks) {
        if (mark < fromS - 1e-9) continue;
        if (mark > toS + 1e-9) break;
        raw.push(placementAtS(path, mark, floorY));
      }
    }
    // Arrows on different legs of a tight hairpin must not overlap; neighbours along
    // the path are spaced by construction and are exempt.
    const occupy = window.FplacesIncrementalPathSpawn?.occupyTrailSlots;
    const desired = occupy
      ? occupy(raw, tp.maxChevrons, tp.chevronWidthM, {
          neighbourAlongM: tp.straightSpacingM * 2.5,
          neighbourMinSepM: tp.bendSpacingM * 0.5,
        })
      : raw.slice(0, tp.maxChevrons);

    reconcileTrail(THREE, group, desired);
    styleTrailStart(THREE, group);

    DBG?.logThrottled?.(
      "IncrementalPath",
      "Trail slots reconciled",
      {
        alongM: round2(findAlong),
        fromS: round2(fromS),
        toS: round2(toS),
        visible: group.children.length,
        maxChevrons: tp.maxChevrons,
        remaining: round2(density.remaining),
      },
      800,
      "incremental:reconcile",
    );

    updateVisuals(performance.now());
    return group;
  }

  function dispose(scene, reason = "dispose") {
    reset(scene, reason);
  }

  window.FplacesIncrementalPath = {
    TRAIL_GROUP_NAME,
    DESTINATION_GROUP_NAME,
    extend,
    reset,
    dispose,
    updateVisuals,
    placementsAtMarks,
  };
})();
