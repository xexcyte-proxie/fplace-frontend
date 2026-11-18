import {afterEach,describe,expect,it,vi} from 'vitest';
import {parentArHarness} from '../../test-support/parent-ar-integration';
vi.mock('@mappedin/mappedin-js',()=>({}));vi.mock('@mappedin/blue-dot',()=>({}));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
describe('AR evidence and parent navigation authority',()=>{
 it('keeps a valid 11-second parent observation usable instead of applying a second 10-second cutoff',async()=>{
  const h=await parentArHarness();h.position(4);h.send();const before=structuredClone(h.state);
  for(let i=0;i<22;i++)h.tick();
  expect(h.c.FplacesArReadiness.get().canGiveNavigationInstruction).toBe(true);
  expect(h.nav.getLiveGuidance(0).uncertain).not.toBe(true);expect(h.state).toEqual(before);
 });
 it('uses the parent committed segment at an exact vertex, then changes direction only with the next parent segment',async()=>{
  const h=await parentArHarness();h.position(10);const packet=h.send();
  expect(packet.spatial.committed.segmentIndex).toBe(0);
  expect(h.nav.getTargetBearingDegrees()).toBeCloseTo(0);
  h.position(10.1);h.send();expect(h.nav.getTargetBearingDegrees()).toBeCloseTo(90);
 });
 it('never uses a numeric caller heading as facing evidence when heading metadata is missing',async()=>{
  const h=await parentArHarness();h.position(4);h.send();h.c.FplacesOrientationCompass.getHeadingObservation=()=>null;
  h.nav.getLiveGuidance(180);h.tick();const cue=h.nav.getLiveGuidance(180);
  expect(cue.alignmentDelta).toBeNull();expect(cue.alignmentPrompt).toContain('unavailable');
  expect(cue.primary.label).not.toBe('Position uncertain');
 });
 it('uses the qualified true heading rather than a contradictory caller heading',async()=>{
  const h=await parentArHarness();h.position(4);h.send();h.nav.getLiveGuidance(180);h.tick();
  expect(h.nav.getLiveGuidance(180).alignmentPrompt).toBeNull();
 });
 it('does not demand route-facing for independent absolute-heading calibration',async()=>{
  const h=await parentArHarness();h.position(12);h.send();h.c.FplacesSpatialAlignment.observe('NORMAL');
  h.c.FplacesOrientationCompass.getRawCompassHeading=()=>0;
  expect(h.c.FplacesArReadiness.get().canCalibrate).toBe(true);
  expect(h.c.FplacesSpatialAlignment.calibrationWaitMessage()).not.toMatch(/face/i);
 });
 it.each(['missing','stale','inaccurate','north-reference'])('identifies %s heading without blaming position or directing the user to face the route',async kind=>{
  const h=await parentArHarness();h.position(4);h.send();h.c.FplacesAnchorEngine.reset();
  const original=h.c.FplacesOrientationCompass.getHeadingObservation;
  h.c.FplacesOrientationCompass.getHeadingObservation=()=>{
   const heading=original();if(kind==='missing')return null;if(kind==='stale')heading.observedAt-=2000;
   if(kind==='inaccurate')heading.accuracyDegrees=80;if(kind==='north-reference')heading.northReference='magnetic';return heading;
  };
  const cue=h.nav.getLiveGuidance(0);
  expect(cue.primary.label).toMatch(/direction|heading|north/i);expect(cue.primary.label).not.toBe('Position uncertain');
  expect(cue.alignmentPrompt).toBeNull();expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(false);
 });
 it('labels a contradictory nested timestamp as synchronization failure, not physical position uncertainty',async()=>{
  const h=await parentArHarness();h.position(4);const packet=h.snapshot();packet.spatial.raw.timestamp-=1000;h.send(packet);
  expect(h.nav.getLiveGuidance(0).primary.label).toMatch(/sync/i);
  expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(false);
 });
 it('keeps valid 2D GPS distance while explicitly identifying missing AR localization qualification',async()=>{
  const h=await parentArHarness();h.position(4);h.app.lastSpatialRaw.source='gps';h.app.lastSpatialRaw.localizationQualification=null;
  const before=structuredClone(h.state);h.send();
  expect(h.nav.getLiveGuidance(0).primary.label).toBe('AR location not verified');
  expect(h.nav.getDisplayAlongPathMeters()).toBe(4);expect(h.state).toEqual(before);
 });
});

it('propagates cross-origin parent route metadata along with the accepted position',async()=>{
 const {syncNavigationState}=await import('../position/bridge');const h=await parentArHarness({crossOrigin:true});
 h.position(12);h.state.routeInstructions='Continue through the east corridor';
 syncNavigationState({route:h.state.route!,currentLegIndex:0,instructions:h.state.routeInstructions,navigationProgress:h.snapshot(),reason:'leg_change'});h.flush();
 expect(h.nav.route.instructions).toBe(h.state.routeInstructions);expect(h.nav.getDisplayAlongPathMeters()).toBe(12);
});
it('adopts a parent reroute identity before delivering its geometry in the active session',async()=>{
 const {buildProductionRoutePayload}=await import('../routing/build-route-payload');
 const {navigationStateSynchronizer}=await import('../routing/navigation-state-synchronizer');
 const h=await parentArHarness(),previous=h.state.route!;
 const path=[previous.pathCoordinates[0],previous.pathCoordinates[1],{...previous.pathCoordinates[2],longitude:-previous.pathCoordinates[2].longitude}];
 const next=buildProductionRoutePayload({coordinates:path,instructions:[],distance:50} as any,{destinationName:'Gate B',mapId:previous.mapId!,origin:path[0],destination:path.at(-1),existingRouteId:previous.routeId});
 h.state.route=next;h.position(0);
 navigationStateSynchronizer.sync({route:next,currentLegIndex:0,instructions:'Go west',navigationProgress:h.snapshot(),reason:'reroute'});h.flush();
 expect(h.nav.route.routeVersion).toBe(next.routeVersion);expect(h.nav.route.pathCoordinates).toEqual(next.pathCoordinates);
 expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
});
it('applies the accepted parent floor atomically without a competing child floor command',async()=>{
 const {authorityRoute}=await import('../../test-support/parent-ar-integration');
 const h=await parentArHarness({route:authorityRoute([[0,0],[0,10],[0,10,'B' as any],[30,10,'B' as any]])});
 h.position(12,{floorId:'B'});const start=h.traffic.length;h.send();
 expect(h.nav._trackedFloorId).toBe('B');
 expect(h.traffic.slice(start).some(message=>message.data.type==='fplaces_floor_change')).toBe(false);
 expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(false);
});

it.each([0,90,270,359])('coaches only a reliably wrong facing of %s degrees, without changing parent progress',async degrees=>{
 const h=await parentArHarness();h.position(4);h.send();const original=h.c.FplacesOrientationCompass.getHeadingObservation;
 h.c.FplacesOrientationCompass.getHeadingObservation=()=>({...original(),degrees});
 const before=structuredClone(h.state);h.nav.getLiveGuidance();h.tick();const cue=h.nav.getLiveGuidance();
 if(degrees===90)expect(cue.alignmentPrompt).toContain('left');
 else if(degrees===270)expect(cue.alignmentPrompt).toContain('right');
 else expect(cue.alignmentPrompt).toBeNull();
 expect(h.nav.getDisplayAlongPathMeters()).toBe(4);expect(h.state).toEqual(before);
});
it('reports real AR position accuracy failure, then recovers at the same parent distance',async()=>{
 const h=await parentArHarness();h.position(4);h.app.lastSpatialRaw.accuracy=8;h.send();
 expect(h.c.__fplacesNavigationProgress.positionReliable).toBe(true);
 expect(h.nav.getLiveGuidance().primary.label).toBe('Position uncertain');
 expect(h.c.FplacesArReadiness.get().reason).toBe('position-accuracy');
 h.position(4);h.send();expect(h.nav.getLiveGuidance().uncertain).not.toBe(true);expect(h.nav.getDisplayAlongPathMeters()).toBe(4);
});
it('expires the original position timestamp and recovers without awarding progress or requiring a new valid anchor',async()=>{
 const h=await parentArHarness();vi.spyOn(Date,'now').mockImplementation(h.now);h.position(4);h.send();const revision=h.c.FplacesAnchorEngine.instance.revision;
 for(let i=0;i<32;i++)h.tick();
 expect(h.c.FplacesArReadiness.get().reason).toBe('position-stale');
 expect(h.nav.getLiveGuidance().primary.label).toBe('Position uncertain');
 h.position(4);h.send();expect(h.nav.getLiveGuidance().uncertain).not.toBe(true);
 expect(h.nav.getDisplayAlongPathMeters()).toBe(4);expect(h.c.FplacesAnchorEngine.instance.revision).toBe(revision);
});
it('distinguishes camera, tracking, heading and alignment during startup in the order evidence actually arrives',async()=>{
 const h=await parentArHarness();h.position(4);h.send();const before=structuredClone(h.state),head=h.c.FplacesOrientationCompass.getHeadingObservation;
 h.c.FplacesAnchorEngine.reset();h.c.FplacesCameraStart.isStarted=()=>false;
 expect(h.nav.getLiveGuidance().primary.label).toBe('Start the camera');
 h.c.FplacesCameraStart.isStarted=()=>true;h.c.FplacesSpatialAlignment.isVisualTrackingStable=()=>false;
 expect(h.nav.getLiveGuidance().primary.label).toBe('Finding your surroundings');
 h.c.FplacesSpatialAlignment.isVisualTrackingStable=()=>true;h.c.FplacesOrientationCompass.getHeadingObservation=()=>null;
 expect(h.nav.getLiveGuidance().primary.label).toBe('Finding your direction');
 h.c.FplacesOrientationCompass.getHeadingObservation=head;
 expect(h.nav.getLiveGuidance().primary.label).toBe('Align the route');h.qualify();
 expect(h.nav.getLiveGuidance().uncertain).not.toBe(true);expect(h.state).toEqual(before);
});
it('rejects an old-route progress packet instead of relabeling it after a reroute',async()=>{
 const {syncNavigationToAr}=await import('../position/bridge');const h=await parentArHarness();const old=h.snapshot();
 const {authorityRoute}=await import('../../test-support/parent-ar-integration');
 const next=authorityRoute([[0,0],[0,20],[-30,20]]);await h.replace(next);
 const start=h.traffic.length;syncNavigationToAr(old);h.flush();
 expect(h.nav.route.routeId).toBe(next.routeId);expect(h.nav.getDisplayAlongPathMeters()).toBe(0);
 expect(h.traffic.slice(start).some(message=>message.data.type==='fplaces_navigation_sync')).toBe(false);
});
it('compares fresh true-north compass with current registered camera yaw, not a stale mapped-heading cache',async()=>{
 const h=await parentArHarness();h.position(4);h.send();
 const revision=h.c.FplacesAnchorEngine.instance.revision;
 h.c.FplacesSlamHeading={isActive:()=>true,isCalibrated:()=>true,getHeadingDegrees:()=>90,getRawYawDegrees:()=>h.c.FplacesAnchorEngine.instance.yawOffsetDeg};
 for(let i=0;i<5;i++){h.tick();h.c.FplacesSpatialAlignment.observe('NORMAL');}
 expect(h.c.FplacesAnchorEngine.instance.revision).toBe(revision);expect(h.nav.getDisplayAlongPathMeters()).toBe(4);
});
it('treats a missing parent active segment as missing navigation metadata rather than uncertain GPS',async()=>{
 const h=await parentArHarness();h.position(4);const packet=h.snapshot();delete packet.spatial.committed.segmentIndex;h.send(packet);
 expect(h.nav.getLiveGuidance().primary.label).toBe('Synchronizing navigation');
 expect(h.c.FplacesArReadiness.get().canShowWorldGuidance).toBe(false);expect(h.nav.getDisplayAlongPathMeters()).toBe(4);
});
it('does not let a stale GPS arrival candidate hide genuine position staleness',async()=>{
 const h=await parentArHarness();h.position(4);h.app.lastSpatialRaw.localizationQualification=null;
 h.state.arrivalQualification={routeId:h.state.route!.routeId,routeVersion:h.state.route!.routeVersion,status:'candidate'} as any;
 h.send();expect(h.nav.getLiveGuidance().primary.label).toBe('Check arrival on the map');
 for(let i=0;i<32;i++)h.tick();expect(h.nav.getLiveGuidance().primary.label).toBe('Position uncertain');
 expect(h.nav.getDisplayAlongPathMeters()).toBe(4);expect(h.nav.arrived).toBe(false);
});
