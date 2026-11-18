import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(process.argv[2] || process.cwd());
const out = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'fplaces-ar-audit-20261114'));
mkdirSync(out, { recursive: true });
const runtimePath = path.join(root, 'mappedin-pwa/test-support/ar-runtime.ts');
const require = createRequire(path.join(root, 'mappedin-pwa/package.json'));
const ts = require('typescript');
const compiled = ts.transpileModule(readFileSync(runtimePath, 'utf8').replaceAll(
  'import.meta.url', JSON.stringify(pathToFileURL(runtimePath).href)), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
writeFileSync(path.join(out, 'runtime.mjs'), compiled);
const { runtime, THREE } = await import(pathToFileURL(path.join(out, 'runtime.mjs')).href);

function setup(files) {
  const h = runtime();
  const c = h.c;
  const listeners = new Map();
  const posts = [];
  c.location = { origin: 'https://fplaces.test', hash: '', search: '' };
  c.parent = { postMessage: (data) => posts.push(data) };
  c.navigator = { geolocation: { watchPosition() {}, clearWatch() {} } };
  c.sessionStorage = { getItem: () => null };
  c.setTimeout = () => 1; c.clearTimeout = () => {};
  c.requestAnimationFrame = () => 1; c.cancelAnimationFrame = () => {};
  c.addEventListener = (type, fn) => {
    const list = listeners.get(type) || [];
    list.push(fn); listeners.set(type, list);
  };
  c.FplacesArDebug = new Proxy({}, { get: () => () => {} });
  for (const name of files) load(c, name);
  return { ...h, listeners, posts };
}
function load(c, name) {
  vm.runInContext(readFileSync(path.join(root, `ar-nav/js/${name}.js`), 'utf8'), c, { filename: name });
}
const origin = { latitude: 0, longitude: 0, floorId: 'A' };
const end = { latitude: 0, longitude: 50 / 111195, floorId: 'A' };
const results = {};

// F03: exercise the real calibration entry point with settled tracking.
{
  const { c, tick } = setup(['geo-math', 'route-geometry', 'anchorEngine', 'spatial-alignment', 'xr-nav-scene']);
  c.FplacesCameraStart = { isStarted: () => true };
  c.__fplacesXrScaleMode = 'absolute';
  c.__fplacesXrScene = {};
  c.__fplacesXrCamera = { position: { x: 0, y: 1.5, z: 0 } };
  c.FplacesSlamHeading = { getRawYawDegrees: () => 0, calibrate() {} };
  c.FplacesOrientationCompass = { getRawCompassHeading: () => null };
  c.__fplacesNavigator = {
    route: { pathCoordinates: [origin, end] }, _trackedFloorId: 'A',
    getTargetBearingDegrees: () => 90,
    getDisplaySnap: () => ({ ...origin, distanceAlongPathMeters: 0 }),
  };
  c.FplacesSpatialAlignment.observe('NORMAL'); tick(); tick();
  const manualBlock = c.FplacesSpatialAlignment.calibrationBlockReason(true);
  const automaticAllowed = c.executeDemoCalibrationFlow();
  results.F03 = { manualBlock, automaticAllowed, yawOffsetDeg: c.FplacesAnchorEngine.instance.yawOffsetDeg };
  assert.match(manualBlock, /Compass heading unavailable/);
  assert.equal(automaticAllowed, true);
  assert.equal(results.F03.yawOffsetDeg, -90);
  c.FplacesOrientationCompass.getRawCompassHeading = () => 90;
  c.FplacesSpatialAlignment.syncButton();
  results.F03.manualAllowedWithoutFacingDwell = c.FplacesSpatialAlignment.canCalibrate(true);
  assert.equal(results.F03.manualAllowedWithoutFacingDwell, true);
}

// F04: preserve actual event.absolute=false in a controlled event.
{
  const { c, tick, listeners } = setup(['orientation-compass']);
  tick(); tick(); // outside the absolute-event preference window
  c.FplacesOrientationCompass.bindHeading();
  for (const fn of listeners.get('deviceorientation')) fn({ alpha: 270, absolute: false });
  results.F04 = {
    relativeEventRawHeading: c.FplacesOrientationCompass.getRawCompassHeading(1500),
    accuracy: c.FplacesOrientationCompass.getCompassAccuracy(),
  };
  assert.equal(results.F04.relativeEventRawHeading, 90);
  assert.equal(results.F04.accuracy, null);
}

function navigation() {
  const h = setup(['live-guidance', 'geo-math', 'route-geometry', 'anchorEngine', 'visual-route-state', 'floor-transitions', 'spatial-alignment', 'indoor-position', 'slam-pose-bridge', 'route-navigator', 'route-bridge']);
  h.c.FPLACES_AR_CONFIG.useGpsProgress = false;
  h.c.__fplacesNavigator = new h.c.FplacesRouteNavigator();
  h.c.__fplacesNavigator.setRoute({ routeId: 'audit-route', routeVersion: 3, origin, pathCoordinates: [origin, end], maneuvers: [] });
  return h;
}
function progress(extra = {}) {
  return {
    alongPathMeters: 46, routeTraveledMeters: 46, routeRemainingMeters: 4,
    latitude: 0, longitude: 46 / 111195, floorId: 'A',
    routeSimulating: true, routeSimulationComplete: false,
    routeId: 'audit-route', routeVersion: 3, navigationSequence: 1,
    navigationAuthority: 'parent-live', positionReliable: false, positionAccuracy: 7, positionTimestamp: Date.now(), source: 'pwa', ...extra,
  };
}

// F05/F06: current parent-live path preserves 7 m accuracy and parent-only arrival; visual reliability remains separate.
{
  const { c } = navigation();
  const nav = c.__fplacesNavigator;
  c.FplacesRouteBridge.applyNavigationSync(progress(), 'audit');
  const before = nav.arrived;
  results.F05 = { childAccuracy: nav.lastPosition.accuracy, guidance: nav.getLiveGuidance(90).primary.label };
  assert.equal(results.F05.childAccuracy, 7);
  assert.equal(results.F05.guidance, 'Position uncertain');
  c.FplacesAnchorEngine.calibrate(origin, { groundY: 0 });
  c.FplacesSpatialAlignment = { isVisualTrackingStable: () => true };
  load(c, 'trail-stability');
  const scene = new THREE.Group();
  const group = new THREE.Group(); group.name = 'ar_navigation_incremental_path';
  const material = new THREE.MeshBasicMaterial({ visible: true });
  group.add(new THREE.Mesh(new THREE.CylinderGeometry(), material)); scene.add(group);
  c.FplacesTrailStability.update(scene);
  results.F05.trailVisibleWhilePositionUncertain = material.visible;
  assert.equal(material.visible, true);
  c.FplacesRouteBridge.applyNavigationSync(progress({ navigationSequence: 2, routeSimulationComplete: true, routeRemainingMeters: 0 }), 'audit');
  results.F06 = { arrivedWithoutParentConfirmation: before, arrivedWithParentConfirmation: nav.arrived };
  assert.equal(before, false); assert.equal(nav.arrived, true);
}

// Current observation timestamp guard: repeated old measurements stay uncertain.
{
  const { c, tick } = navigation();
  const nav = c.__fplacesNavigator;
  const packet = progress({ positionReliable: true, positionTimestamp: Date.now() - 20000 });
  c.FplacesRouteBridge.applyNavigationSync(packet, 'audit');
  for (let i = 0; i < 22; i++) tick();
  const before = nav.getLiveGuidance(90).primary.label;
  c.FplacesRouteBridge.applyNavigationSync({ ...packet, navigationSequence: 2 }, 'audit');
  const after = nav.getLiveGuidance(90).primary.label;
  results.F05.oldMeasurementPacket = { beforeRepeat: before, afterRepeat: after };
  assert.equal(before, 'Position uncertain'); assert.equal(after, 'Position uncertain');
}

// F07: the first facing sample yields a forward command before turn dwell.
{
  const { c } = setup(['live-guidance']);
  const tracker = c.FplacesLiveGuidance.createGuidanceTracker();
  const input = { alignmentDeltaDeg: 180, positionReliable: true, distanceToTargetMeters: 15 };
  results.F07 = { initial: tracker.update(input, 2000).primary.label, afterDwell: tracker.update(input, 2351).primary.label };
  assert.equal(results.F07.initial, 'Head straight'); assert.equal(results.F07.afterDwell, 'Turn around');
}

// F11: the active End button emits exactly the same event as Back.
{
  const { c, posts } = setup([]);
  const handlers = {};
  c.document = {
    body: { classList: { toggle() {} } },
    getElementById: (id) => ['lv-back-btn', 'lv-end-nav-btn', 'lv-map-btn', 'arrival-ok-btn'].includes(id)
      ? { addEventListener: (event, fn) => { handlers[id] = fn; } } : null,
  };
  load(c, 'lv-chrome');
  handlers['lv-back-btn'](); const back = posts.at(-1).type;
  handlers['lv-end-nav-btn'](); const endAction = posts.at(-1).type;
  handlers['arrival-ok-btn'](); const done = posts.at(-1).type;
  results.F11 = { back, endAction, arrivalDone: done };
  assert.equal(endAction, back); assert.equal(done, 'fplaces_ar_arrived_done');
}

// F16: execute the actual parent receiver function with an unrelated sender.
{
  const source = readFileSync(path.join(root, 'mappedin-pwa/src/position/bridge.ts'), 'utf8');
  const ast = ts.createSourceFile('bridge.ts', source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'installArMessageBridge');
  assert.ok(fn);
  const compiled = ts.transpileModule(fn.getFullText(ast), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  let receiver; let ended = 0;
  const exports = {};
  const context = vm.createContext({ exports, appLog() {}, window: {
    location: { origin: 'https://fplaces.test' },
    addEventListener: (type, callback) => { if (type === 'message') receiver = callback; },
  } });
  vm.runInContext(compiled, context);
  exports.installArMessageBridge({ endArNavigation() { ended++; } });
  receiver({ origin: 'https://fplaces.test', source: { unrelatedWindow: true },
    data: { type: 'fplaces_ar_arrived_done', routeId: 'retired-route', routeVersion: -1 } });
  results.F16 = { unrelatedSameOriginWindowEndedNavigation: ended === 1 };
  assert.equal(ended, 1);
}

// F09: two different connectors both bind to the first matching maneuver.
{
  const { c } = setup(['geo-math', 'route-geometry', 'floor-transitions']);
  const transitions = c.FplacesFloorTransitions.detectTransitions({
    pathCoordinates: [origin, { ...end, floorId: 'B' }, { ...end, longitude: end.longitude * 2, floorId: 'C' }],
    maneuvers: [{ actionType: 'stairs', instruction: 'Take stairs to B' }, { actionType: 'elevator', instruction: 'Take lift to C' }],
  });
  results.F09 = transitions.map(({ fromFloorId, toFloorId, kind, instruction }) => ({ fromFloorId, toFloorId, kind, instruction }));
  assert.equal(results.F09[1].kind, 'stairs');
}


// Actual route geometry helpers and chevron orientation on existing repository fixtures.
{
  const h = navigation(); const { c } = h; const nav = c.__fplacesNavigator;
  const R = 6371000;
  const geo = (x, z) => ({ latitude: -z/R*180/Math.PI, longitude: x/R*180/Math.PI, floorId: 'A' });
  const fixtureInputs = [
    { name: 'L route from live-map-progress.test.ts:19', xy: [[0,0],[0,-10],[40,-10]], userAlongM: 8 },
    { name: 'Hairpin from trail-stability.test.ts:84', xy: [[0,0],[0,-20],[.5,-20],[.5,0]], userAlongM: 15 },
  ];
  results.routeDiagnostics = fixtureInputs.map(f => {
    const path = f.xy.map(([x,z]) => geo(x,z));
    nav.setRoute({ routeId: 'geometry-fixture', routeVersion: 1, origin:path[0], pathCoordinates:path, maneuvers:[] });
    nav.applyNavigationSync({ ...progress(), routeId:'geometry-fixture', routeVersion:1,
      alongPathMeters:f.userAlongM, routeRemainingMeters:c.FplacesRouteGeometry.totalPathLengthMeters(path)-f.userAlongM,
      latitude:undefined, longitude:undefined, navigationSequence:1, positionReliable:true });
    const user = nav.getDisplaySnap();
    const target = c.FplacesRouteGeometry.pointAtDistanceAlongPath(path,user,14);
    const targetBearingDeg = nav.getTargetBearingDegrees();
    c.FplacesAnchorEngine.calibrate(path[0], { yawOffsetDeg:35, slamX:3, slamZ:-2, groundY:.15 });
    const points = path.map(p=>({...c.FplacesAnchorEngine.convertToSLAMSpace(p),y:.17}));
    const marks=c.FplacesIncrementalPathSpawn.resolveTrailMarks(f.userAlongM,c.FplacesRouteGeometry.totalPathLengthMeters(path),c.FPLACES_AR_CONFIG).marks;
    const arrows=c.FplacesIncrementalPath.placementsAtMarks(points,marks,.17);
    return { ...f, geographicPath:path, user, target, targetBearingDeg,
      worldYawOffsetDeg:35, worldOrigin:{x:3,z:-2}, worldPoints:points, arrows:arrows.map(a=>({...a,
        forward:{x:-Math.sin(a.rotationY),z:-Math.cos(a.rotationY)}})) };
  });
  assert.ok(results.routeDiagnostics[1].targetBearingDeg > 160);
  assert.ok(results.routeDiagnostics[0].targetBearingDeg > 75);
  let minimumDot = 1;
  for (const yaw of [0,45,90,180,270]) for (const [east,north] of [[1,0],[0,1],[-1,0],[0,-1]]) {
    c.FplacesAnchorEngine.calibrate(geo(0,0), {yawOffsetDeg:yaw});
    const delta=c.FplacesAnchorEngine.convertToSLAMSpace(geo(east,-north));
    const angle=c.FplacesQuaternionAlignment.pathHeadingYawRad(delta.x,delta.z);
    const dot=(-Math.sin(angle)*delta.x-Math.cos(angle)*delta.z)/Math.hypot(delta.x,delta.z);
    minimumDot=Math.min(minimumDot,dot);
  }
  results.cardinalTransformCheck={cases:20,minimumArrowTangentDot:minimumDot};
  assert.ok(minimumDot > .999999);
}
// Duplicate route and same-version leg metadata really are rejected before bridge deduplication.
{
  const { c, posts } = setup(['geo-math','route-geometry','floor-transitions','route-services','route-bridge']);
  const payload={routeId:'transport-audit',routeVersion:1,generatedAt:Date.now(),geometryHash:'fixed-hash',
    pathCoordinates:[origin,end],currentLegIndex:0};
  const first=c.FplacesRouteBridge.applyRoute(payload,'audit');
  const second=c.FplacesRouteBridge.applyRoute({...payload,currentLegIndex:1,partialUpdate:true,syncReason:'leg_change'},'audit');
  results.routeStateTransport={firstAccepted:!!first,legUpdateAccepted:!!second,
    storedLegIndex:c.fplacesActiveRoute.currentLegIndex,lastAck:posts.at(-1)};
  assert.equal(!!second,false); assert.equal(c.fplacesActiveRoute.currentLegIndex,0);
}
// Execute the actual parent progress method with repeated displaced, unchanged fixes.
{
  const modules=new Map();
  function loadTs(relative) {
    const filename=path.join(root,'mappedin-pwa/src',relative);
    if(modules.has(filename))return modules.get(filename).exports;
    const module={exports:{}};modules.set(filename,module);
    const code=ts.transpileModule(readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    vm.runInThisContext(`(function(require,module,exports){${code}\n})`,{filename})(
      spec=>loadTs(path.relative(path.join(root,'mappedin-pwa/src'),path.resolve(path.dirname(filename),spec+'.ts'))),module,module.exports);
    return module.exports;
  }
  const api=loadTs('routing/route-progress.ts');
  const source=readFileSync(path.join(root,'mappedin-pwa/src/services/map-app.ts'),'utf8');
  const ast=ts.createSourceFile('map-app.ts',source,ts.ScriptTarget.Latest,true);
  const klass=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.members.some(m=>m.name?.getText(ast)==='syncLiveRouteProgress'));
  const method=klass.members.find(m=>m.name?.getText(ast)==='syncLiveRouteProgress');
  const callable=method.getText(ast).replace(/^private\s+syncLiveRouteProgress/,'export function syncLiveRouteProgress');
  let now=1000;
  const context=vm.createContext({exports:{},...api,performance:{now:()=>now},DEFAULT_MAX_ALONG_DELTA_METERS:12,isArrivalLocked:()=>false});
  vm.runInContext(ts.transpileModule(callable,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,context);
  const state={route:{distanceMeters:50},routeTraveledMeters:0,routeRemainingMeters:50,routeSimulating:true,routeSimulationComplete:false};
  const owner={store:{get:()=>state,patch:p=>Object.assign(state,p)},liveRouteTracking:true,
    alongPathStabilizer:new api.LiveAlongPathStabilizer(),lastAlongPublishAt:0,routePlanner:{updateDestinationProximity(){}},maybeRevealArrivalDialog(){}};
  const samples=[];
  for(let i=0;i<6;i++){now=1000+i*1000;const along=context.exports.syncLiveRouteProgress.call(owner,6,{accuracyMeters:6,offRouteMeters:0});samples.push({elapsedSeconds:i,unchangedRawAlongMeters:6,publishedAlongMeters:along});}
  results.parentContinuousCatchUp={samples,finalPublishedMeters:state.routeTraveledMeters,arrival:state.routeSimulationComplete};
  assert.ok(state.routeTraveledMeters>=5.9);
}
console.log(JSON.stringify(results,null,2));
writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2)+'\n');
