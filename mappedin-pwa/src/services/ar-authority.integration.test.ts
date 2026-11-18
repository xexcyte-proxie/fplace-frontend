import { afterEach, describe, expect, it, vi } from 'vitest';
import { parentArHarness as parentArIntegration } from '../../test-support/parent-ar-integration';
import { buildArNavigationViewModel } from '../ui/ar-navigation-data';
import { buildProductionRoutePayload } from '../routing/build-route-payload';
import { syncNavigationState } from '../position/bridge';
import { navigationStateSynchronizer } from '../routing/navigation-state-synchronizer';
import { legInstructions } from '../utils/route-helpers';
import { offset } from '../../test-support/committed-route-fixture';

// Only external SDK construction is doubled. The parent snapshot, state sync,
// bridge receivers, AR navigation/readiness and mesh producers execute unchanged.
vi.mock('@mappedin/mappedin-js', () => ({}));
vi.mock('@mappedin/blue-dot', () => ({}));
afterEach(() => vi.unstubAllGlobals());

const origin = { latitude: 0, longitude: 0, floorId: 'A' };
const point = (east: number, north: number, floorId = 'A') => ({ ...offset(origin, { east, north }), floorId });
function routeFor(path = [point(0,0), point(0,10), point(40,10)], instructions: any[] = []) {
  return buildProductionRoutePayload({ coordinates: path, instructions, distance: 50 } as any,
    { destinationName: 'Gate A', mapId: 'surveyed-test-map', origin: path[0], destination: path.at(-1) });
}

describe('Enforced parent authority through the actual PWA → AR bridge', () => {
  it.each([false,true])('hands off the selected route and metadata with crossOrigin=%s', async crossOrigin => {
    const h = await parentArIntegration({crossOrigin});
    expect(h.nav.route.routeId).toBe(h.state.route!.routeId);
    expect(h.nav.route.routeVersion).toBe(h.state.route!.routeVersion);
    expect(h.nav.route.pathCoordinates).toEqual(h.state.route!.pathCoordinates);
    expect(h.nav.route.maneuvers).toEqual(h.state.route!.maneuvers);
    expect(h.nav.route.instructions).toBe(h.state.routeInstructions);
    expect(h.nav.isParentLiveAuthority()).toBe(true);
  });
  it.each([0, 8, 12, 25, 48])('consumes exactly the accepted %s metres and remaining distance across the L-turn', async meters => {
    const h = await parentArIntegration(); h.position(meters); const before = structuredClone(h.state);
    const packet = h.send();
    expect(h.nav.getDisplayAlongPathMeters()).toBe(meters);
    expect(h.nav.getState().distanceRemainingMeters).toBe(h.state.routeRemainingMeters);
    expect(h.nav.getDisplaySnap().latitude).toBeCloseTo(packet.spatial.committed.latitude, 10);
    expect(h.nav.getDisplaySnap().longitude).toBeCloseTo(packet.spatial.committed.longitude, 10);
    expect(h.state).toEqual(before);
  });
  it('uses the committed point rather than display smoothing or a later projected segment', async () => {
    const h = await parentArIntegration(); h.position(8, { display: point(8,10), projectedSegment: 1 });
    const packet = h.send();
    expect(packet.spatial.display.longitude).not.toBe(packet.spatial.committed.longitude);
    expect(packet.spatial.projected.segmentIndex).toBe(1);
    expect(h.nav.getDisplaySnap().longitude).toBeCloseTo(packet.spatial.committed.longitude, 10);
    expect(h.nav.activePathIndex()).toBe(packet.spatial.committed.segmentIndex);
    expect(h.nav.getTargetBearingDegrees()).toBeCloseTo(0);
  });
  it('applies parent forward and backward corrections without inventing physical movement', async () => {
    const h = await parentArIntegration();
    for (const [meters, correction] of [[12, 2.4], [6, -6]]) {
      h.position(meters, { correction }); const packet = h.send();
      expect(packet.spatial.decision).toMatchObject({ kind: 'position-correction', physicalMovementVerified: false, committedDeltaMeters: correction });
      expect(h.nav.getDisplayAlongPathMeters()).toBe(meters);
      expect(h.nav.getState().distanceRemainingMeters).toBe(h.state.routeRemainingMeters);
    }
  });
  it('cannot move the parent or child clock from camera translation, raw GPS, heading, elapsed time or rendering', async () => {
    const h = await parentArIntegration(); h.position(12); h.send(); const before = structuredClone(h.state);
    h.c.FplacesSlamPose.activate(h.camera);
    h.c.FplacesSlamPose.calibrate(h.camera, h.nav, h.nav.getDisplaySnap(), 12);
    expect(h.c.FplacesSlamPose.shouldUseFusion(h.nav)).toBe(false);
    for (let i = 0; i < 8; i++) {
      h.camera.position.x += 2; h.c.FplacesSlamPose.update(h.camera);
      h.tick(); h.render(); h.nav.advanceAlongPath(); h.nav.getLiveGuidance(i * 45);
      h.c.FplacesRouteBridge.applyPosition({ ...point(39,10), source: 'gps', alongPathMeters: 49 }, 'competing');
      h.nav.applySimulatorPosition({ ...point(39,10), alongPathMeters: 49 });
    }
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12); expect(h.state).toEqual(before);
    expect(h.c.navigator.geolocation.watchPosition).not.toHaveBeenCalled();
  });
  it('rejects queued old progress after newer progress or a new selected route', async () => {
    const h = await parentArIntegration(); h.position(8); const old = h.send(); h.position(25); h.send();
    const oldMessage = { type: 'fplaces_navigation_sync', ...h.identity(), progress: { ...old, ...h.identity() } };
    h.c.postMessage(oldMessage); h.flush(); expect(h.nav.getDisplayAlongPathMeters()).toBe(25);
    const replacement = routeFor([point(0,0),point(0,20),point(-30,20)]);
    await h.replace(replacement); h.c.postMessage(oldMessage); h.flush();
    expect(h.nav.route.routeId).toBe(replacement.routeId); expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
  });
  it('updates geometry and parent leg metadata without reopening the frame', async () => {
    const h = await parentArIntegration(); h.position(12); h.send();
    const replacement = routeFor([point(0,0),point(0,20),point(-30,20)]);
    await h.replace(replacement);
    expect(h.nav.route.pathCoordinates).toEqual(replacement.pathCoordinates);
    h.state.routeInstructions = 'Use the west corridor';
    syncNavigationState({ route: replacement, currentLegIndex: 0, instructions: h.state.routeInstructions,
      navigationProgress: h.snapshot(), reason: 'leg_change' }); h.flush();
    expect(h.nav.route.instructions).toBe('Use the west corridor'); expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
  });
  it('does not confirm arrival from endpoint proximity; only consumes the parent completion flag', async () => {
    const h = await parentArIntegration(); h.position(49); h.send();
    h.nav.applyArrivalLatch(0, { forceComplete: true }); h.render(); expect(h.nav.arrived).toBe(false);
    const before = structuredClone(h.state); h.app.lockNavigationArrival(); expect(h.state).toEqual(before);
    h.state.routeSimulationComplete = true; h.state.routeRemainingMeters = 0; h.state.routeSimulating = false;
    const complete = structuredClone(h.state); h.send(); h.render();
    expect(h.nav.arrived).toBe(true); expect(h.nav.getState().distanceRemainingMeters).toBe(0); expect(h.state).toEqual(complete);
  });
  it('reconstructs stable world-space meshes from the parent geometry; calibration and motion never write navigation state', async () => {
    const h = await parentArIntegration(); h.position(12); h.send(); const before = structuredClone(h.state);
    const trail = h.render(); expect(trail.children.length).toBeGreaterThan(0);
    const arrow = trail.children[0], fixed = { x: arrow.position.x, z: arrow.position.z };
    h.camera.position.x += 5; h.render();
    expect({ x: arrow.position.x, z: arrow.position.z }).toEqual(fixed);
    expect(h.state).toEqual(before); expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
    expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(true);
  });
  it('suppresses spatial materials and commands on degraded evidence without changing parent progress', async () => {
    const h = await parentArIntegration(); h.position(12); h.send(); const trail = h.render();
    const anchor = h.c.FplacesAnchorEngine.instance.revision;
    h.app.lastSpatialRaw.localizationQualification = null;
    const before = structuredClone(h.state); h.send(); h.render();
    expect(h.nav.getLiveGuidance(0).uncertain).toBe(true);
    expect(trail.children.every((a: any) => a.children[0].material.visible === false)).toBe(true);
    expect(h.c.FplacesAnchorEngine.instance.revision).toBe(anchor); expect(h.state).toEqual(before);
  });
  it('propagates a normal floor change from the parent committed point after passing the connector', async () => {
    const route = routeFor([point(0,0),point(0,10),point(0,10,'B'),point(30,10,'B')]);
    const h = await parentArIntegration({route}); h.position(12,{floorId:'B'}); h.send();
    expect(h.nav.lastPosition.floorId).toBe('B'); expect(h.nav.route.floorTransitions).toEqual(route.floorTransitions);
    expect(h.state.currentFloorId).toBe('B');
  });
  it('metadata-only route replay preserves the current clock and sequence guard', async () => {
    const h = await parentArIntegration(); h.position(8); const old = h.snapshot();
    h.position(25); h.send();
    const payload = { ...h.payload(), ...h.identity(), navigationProgress:old, stateSequence:999 };
    // An explicit setRoute invoked by the real bootstrap callback on a changed
    // geometry/version is tested separately from metadata-only delivery below.
    const same = h.c.FplacesRouteBridge.applyRoute(payload,'resend'); h.flush();
    expect(same).toBeTruthy(); expect(h.nav.getDisplayAlongPathMeters()).toBe(25);
  });
});

describe('Parent authority contracts and remaining characterized gaps', () => {
  it('AUTH-01: the actual parent instructions are delivered but the AR primary ignores them', async () => {
    const route = routeFor(undefined,[{ action:{type:'Continue',bearing:'Straight'},distance:10 },{action:{type:'Turn',bearing:'Right'},distance:40}]);
    const h = await parentArIntegration({route}); h.position(8); h.send();
    const parent = buildArNavigationViewModel(h.state), child = h.nav.getLiveGuidance(0);
    expect(h.nav.route.instructions).toBe(h.state.routeInstructions);
    expect(parent.guidancePrimary).toBe('Continue Straight in 10 m');
    expect(child.primary.label).toBe('Turn Right in 40 m');
    expect(child.primary.label).not.toBe(parent.guidancePrimary);
  });
  it('AUTH-02: AR invents a turn from geometry when the parent instruction is continue', async () => {
    const h = await parentArIntegration({route:routeFor()}); h.position(8); h.send();
    h.state.routeInstructions = 'Continue straight';
    syncNavigationState({route:h.state.route!, currentLegIndex:0,instructions:h.state.routeInstructions,navigationProgress:h.snapshot(),reason:'leg_change'}); h.flush();
    expect(buildArNavigationViewModel(h.state).guidancePrimary).toBe('Continue straight');
    expect(h.nav.getLiveGuidance(0).primary.label).toBe('Turn right in 2 m');
  });
  it('AUTH-03: selecting the next parent leg updates metadata but not the child maneuver or visual section', async () => {
    const route = routeFor([point(0,0),point(0,10),point(0,20),point(0,30),point(0,40)]);
    route.legs = [0,1].map(i=>({legId:`walk-${i}`,index:i,floorId:'A',startIndex:i*2,endIndex:(i+1)*2,steps:[{instruction:i?'Turn left at the desk':'Continue north'}],distanceMeters:20,durationSeconds:null,transitionType:null,transitionMetadata:null}));
    const h = await parentArIntegration({route}); h.position(5); h.send();
    h.app.applyLegIndex(1); h.flush(); h.render();
    expect(h.state.currentLegIndex).toBe(1); expect(h.nav.route.currentLegIndex).toBe(1);
    expect(h.nav.route.instructions).toBe(legInstructions(route.legs[1]));
    expect(h.nav.getRouteInstruction().label).toBe('Continue straight');
    expect(h.c.FplacesWorldRoute.getDiagnosticIdentity().sectionId).toBe(0);
  });
  it('AUTH-04: authoritative connector metadata is retained but reclassified independently by AR', async () => {
    const route = routeFor([point(0,0),point(0,10),point(0,10,'B'),point(30,10,'B')],
      [{action:{type:'Continue'},distance:10},{action:{type:'Ramp'},distance:0},{action:{type:'Continue'},distance:30}]);
    const h = await parentArIntegration({route});
    expect(route.floorTransitions![0].kind).toBe('ramp');
    expect(h.nav.route.floorTransitions[0].kind).toBe('ramp');
    expect(h.c.FplacesFloorTransitions.detectTransitions(h.nav.route)[0].kind).toBe('unknown');
  });
  it('AUTH-05: the observed parent floor can change at a zero-distance connector while the child remains on the old route floor', async () => {
    const route = routeFor([point(0,0),point(0,10),point(0,10,'B'),point(30,10,'B')]);
    const h = await parentArIntegration({route});
    const boundary = h.coordinates.totalPathLengthMeters(route.pathCoordinates.slice(0,2));
    h.position(boundary,{floorId:'B'}); const packet = h.send();
    expect(h.state.currentFloorId).toBe('B'); expect(packet.floorId).toBe('B'); expect(packet.spatial.floor.floorId).toBe('B');
    expect(packet.spatial.committed.floorId).toBe('A'); expect(h.nav.lastPosition.floorId).toBe('A');
    expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(false);
  });
  it('AUTH-06: snapshot has no committed maneuver/leg decision; AR reconstructs it', async () => {
    const h = await parentArIntegration(); const packet = h.snapshot();
    expect(packet).not.toHaveProperty('maneuverIndex'); expect(packet).not.toHaveProperty('currentLegIndex');
    expect(packet).not.toHaveProperty('instruction'); expect(packet.spatial.committed).toHaveProperty('segmentIndex');
    expect(h.nav).toHaveProperty('maneuverIndex'); expect(h.nav.getState()).toHaveProperty('pathSegmentIndex');
  });
  it('AUTH-07 repaired: cross-origin state sync preserves route metadata and progress', async () => {
    const h = await parentArIntegration({crossOrigin:true});
    h.state.routeInstructions = 'Turn left at Gate 4'; h.position(12);
    const start = h.traffic.length;
    syncNavigationState({route:h.state.route!, currentLegIndex:1,instructions:h.state.routeInstructions,navigationProgress:h.snapshot(),reason:'leg_change'}); h.flush();
    expect(h.traffic.slice(start).some(m=>m.data.type==='fplaces_navigation_state')).toBe(true);
    expect(h.nav.getDisplayAlongPathMeters()).toBe(12); expect(h.nav.route.instructions).toBe(h.state.routeInstructions);
  });

});


it('AUTH-08 repaired: parent accepted floor updates rendering and requires new registration', async () => {
  const route = routeFor([point(0,0),point(0,10),point(0,10,'B'),point(30,10,'B')]);
  const h = await parentArIntegration({route}); h.position(12,{floorId:'B'}); h.send();
  expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(false); h.qualify(); h.render();
  expect(h.nav.lastPosition.floorId).toBe('B'); expect(h.state.currentFloorId).toBe('B');
  expect(h.nav._trackedFloorId).toBe('B');
  expect(h.c.FplacesWorldRoute.getDiagnosticIdentity().sectionId).toBe(1);
  expect(h.c.FplacesVisualRouteState.prepare(h.nav.route).sections[1].floorId).toBe('B');
});

it('phone rotation changes secondary coaching, not the route decision or parent state', async () => {
  const h = await parentArIntegration(); h.position(8); h.send(); const before = structuredClone(h.state);
  const labels = [0,45,90,180,270].map(heading => h.nav.getLiveGuidance(heading).primary.label);
  expect(new Set(labels).size).toBe(1); expect(h.state).toEqual(before);
});


it('AUTH-09 repaired: active-session reroute preserves the new route identity and geometry', async () => {
  const h = await parentArIntegration(); const previous = h.state.route!;
  const path = [point(0,0),point(0,20),point(-30,20)];
  const next = buildProductionRoutePayload({coordinates:path,instructions:[],distance:50} as any,
    {destinationName:'Gate B',mapId:previous.mapId!,origin:path[0],destination:path.at(-1),existingRouteId:previous.routeId});
  h.state.route = next; h.state.routeInstructions = legInstructions(next.legs[0]); h.position(0);
  const before = structuredClone(h.state), start = h.traffic.length;
  navigationStateSynchronizer.sync({route:next,currentLegIndex:0,instructions:h.state.routeInstructions,
    navigationProgress:h.snapshot(),reason:'reroute'}); h.flush();
  expect(next.routeVersion).toBeGreaterThan(previous.routeVersion);
  expect(h.nav.route.routeVersion).toBe(next.routeVersion);
  expect(h.nav.route.pathCoordinates).toEqual(next.pathCoordinates);
  expect(h.traffic.slice(start).some(m=>m.data.type==='fplaces_route_ack' && m.data.accepted===false)).toBe(false);
  expect(h.state).toEqual(before);

});

it('consumes qualified parent arrival only after consistent destination observations', async () => {
  const h = await parentArIntegration(); h.position(48);
  const clock=vi.spyOn(Date,'now').mockImplementation(h.now);
  h.app.resetLiveNavigationEvidence(48);
  h.app.syncLiveRouteProgress(48,{offRouteMeters:0}); h.send();
  expect(h.state.routeSimulationComplete).toBe(false); expect(h.nav.arrived).toBe(false);
  const total = h.state.route!.distanceMeters!;
  for(let i=0;i<3;i++) {
    h.tick(); h.tick(); h.position(total);
    h.app.liveMovement.reset(total);
    h.app.syncLiveRouteProgress(total,{offRouteMeters:0}); h.send();
    expect(h.state.routeSimulationComplete).toBe(i===2);
    expect(h.nav.arrived).toBe(i===2);
  }
  clock.mockRestore();
});

it('presents the same primary instruction as the parent on an agreed straight-route state', async () => {
  const route = routeFor([point(0,0),point(0,40)]);
  route.legs[0].steps = [{instruction:'Continue straight'}]; route.maneuvers = [{instruction:'Continue straight'}];
  const h = await parentArIntegration({route}); h.position(12); h.send();
  expect(h.nav.getLiveGuidance(0).primary.label).toBe(buildArNavigationViewModel(h.state).guidancePrimary);
});
