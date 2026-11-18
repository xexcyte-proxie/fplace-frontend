import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {authorityRoute,parentArHarness} from '../../test-support/parent-ar-integration';
vi.mock('@mappedin/mappedin-js',()=>({}));vi.mock('@mappedin/blue-dot',()=>({}));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
const load=(c:any,file:string)=>vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`,import.meta.url),'utf8'),c);
const material=(group:any)=>group.children[0].children[0].material;

describe('real parent snapshot through final AR draw',()=>{
  it('never draws old geometry after a route delivered between XR update callbacks',async()=>{
    const h=await parentArHarness();h.position(4);h.send();const old=h.render();
    await h.replace(authorityRoute([[0,0],[0,10],[-40,10]]));h.qualify();
    // No regular WorldRoute.update/render call between delivery and draw.
    h.scene.onBeforeRender();
    const current=h.scene.getObjectByName(h.c.FplacesIncrementalPath.TRAIL_GROUP_NAME);
    expect(current).not.toBe(old);expect(h.c.FplacesWorldRoute.getDiagnosticIdentity().routeId).toBe(h.nav.route.routeId);
    expect(h.state.routeTraveledMeters).toBe(0);expect(h.nav.arrived).toBe(false);
  });
  it.each(['stale','unavailable','accuracy','floor','heading-axis','tracking','registration','sync'])('hides visible production geometry on %s and restores it after recovery',async reason=>{
    const h=await parentArHarness(); h.position(4);h.send();const group=h.render();
    h.scene.onBeforeRender();expect(material(group).visible).not.toBe(false);
    const before=structuredClone(h.state), spatial=structuredClone(h.nav.spatial);
    const registration=h.c.FplacesAnchorEngine.instance.registration;
    const original=h.c.FplacesOrientationCompass.getHeadingObservation;
    if(reason==='stale')h.nav.spatial.raw.timestamp-=15001;
    if(reason==='unavailable')h.nav.spatial.accepted=false;
    if(reason==='accuracy')h.nav.spatial.raw.accuracy=100;
    if(reason==='floor')h.nav.spatial.floor.provenance='route';
    if(reason==='heading-axis') {h.c.FplacesAnchorEngine.instance.registration=null;h.c.FplacesOrientationCompass.getHeadingObservation=()=>({...original(),referenceAxis:'device-orientation'});}
    if(reason==='tracking')h.c.FplacesSpatialAlignment.isVisualTrackingStable=()=>false;
    if(reason==='registration')h.c.FplacesAnchorEngine.instance.registration=null;
    if(reason==='sync')h.nav._navigationSyncReason='missing-segment';
    h.scene.onBeforeRender();expect(material(group).visible).toBe(false);
    h.nav.spatial=spatial;h.c.FplacesAnchorEngine.instance.registration=registration;
    h.c.FplacesOrientationCompass.getHeadingObservation=original;h.c.FplacesSpatialAlignment.isVisualTrackingStable=()=>true;h.nav._navigationSyncReason=null;
    h.scene.onBeforeRender();expect(material(group).visible).toBe(true);
    expect(h.state).toEqual(before);expect(h.nav.getDisplayAlongPathMeters()).toBe(4);
  });
  it('explicit GPS experiments use committed position, require a tap, and never qualify heading or production guidance',async()=>{
    const h=await parentArHarness();h.position(4,{display:h.state.route!.pathCoordinates[1]});
    h.app.lastSpatialRaw.source='gps';h.app.lastSpatialRaw.localizationQualification=null;h.send();
    h.c.FplacesAnchorEngine.reset();h.c.FPLACES_AR_CONFIG.experimentalGpsAr=true;
    const headingCalibrate=vi.fn();
    h.c.FplacesSlamHeading={getRawYawDegrees:()=>45,calibrate:headingCalibrate};
    h.c.FplacesOrientationCompass.getHeadingObservation=()=>null;
    h.c.FplacesSpatialAlignment.observe('NORMAL');load(h.c,'xr-nav-scene');
    const before=structuredClone(h.state);
    expect(h.c.executeDemoCalibrationFlow()).toBe(false);
    expect(h.c.executeDemoCalibrationFlow({manual:true})).toBe(true);
    const anchor=h.c.FplacesAnchorEngine.instance;
    expect(anchor.origin).toMatchObject({latitude:h.nav.spatial.committed.latitude,longitude:h.nav.spatial.committed.longitude});
    expect(anchor.registration).toMatchObject({mode:'experimental-route-facing',headingReference:'assumed-route-facing'});
    expect(h.c.FplacesArReadiness.get()).toMatchObject({localizationQualified:false,canShowWorldGuidance:false,canGiveNavigationInstruction:false});
    expect(h.c.FplacesArReadiness.presentation()).toMatchObject({canRender:true,mode:'experimental'});
    load(h.c,'trail-diagnostics');h.c.FplacesTrailDiagnostics.setEnabled(true);
    h.c.FplacesTrailDiagnostics.navigation(h.snapshot());
    const replay=h.c.FplacesTrailDiagnostics.replay(h.c.FplacesTrailDiagnostics.export());
    expect(replay[0].readiness.canShowWorldGuidance).toBe(false);
    expect(replay[0].presentation).toMatchObject({mode:'experimental',canRender:true});
    const group=h.render();h.scene.onBeforeRender();expect(material(group).visible).not.toBe(false);
    const revision=anchor.revision, ground=anchor.ground;
    const transforms=group.children.map((child:any)=>({position:{...child.position},rotation:{...child.rotation},scale:{...child.scale}}));
    for(const [x,y,z] of [[1,3,1],[-1,.7,-2],[0,1.5,0]]) {
      h.camera.position.set(x,y,z);h.scene.onBeforeRender();
      expect(anchor.ground).toBe(ground);expect(anchor.revision).toBe(revision);
      expect(group.children.map((child:any)=>({position:{...child.position},rotation:{...child.rotation},scale:{...child.scale}}))).toEqual(transforms);
    }
    expect(headingCalibrate).not.toHaveBeenCalled();expect(h.state).toEqual(before);
    h.c.FPLACES_AR_CONFIG.experimentalGpsAr=false;h.scene.onBeforeRender();expect(material(group).visible).toBe(false);
  });
  it('forwards the explicit experiment flag from the parent without changing route or navigation data',async()=>{
    const {buildArUrl}=await import('../position/bridge');const h=await parentArHarness();
    h.parent.location.search='?experimentalGpsAr=1';const before=structuredClone(h.state);
    const experimental=buildArUrl(h.state.route!,0,h.state.routeInstructions,null,[],h.snapshot());
    expect(new URL(experimental).searchParams.get('experimentalGpsAr')).toBe('1');
    h.parent.location.search='';
    const production=buildArUrl(h.state.route!,0,h.state.routeInstructions,null,[],h.snapshot());
    expect(new URL(production).searchParams.has('experimentalGpsAr')).toBe(false);
    expect(h.state).toEqual(before);
  });
  it('retains fixed world transforms through camera rotation, translation and stationary corrections',async()=>{
    const h=await parentArHarness();h.position(4);h.send();const group=h.render();
    const initial=group.children.map((child:any)=>({id:child.userData.trailInstanceId,position:{...child.position},scale:{...child.scale},rotation:{...child.rotation}}));
    const revision=h.c.FplacesAnchorEngine.instance.revision;
    for(const [x,y,z,yaw,pitch] of [[0,1.5,0,1,0],[0,3,0,0,.6],[2,1,-1,Math.PI,0],[-1,1.5,2,0,-.4],[0,1.5,0,0,0]]) {
      h.camera.position.set(x,y,z);Object.assign(h.camera.rotation,{y:yaw,x:pitch});h.render();h.scene.onBeforeRender();
      expect(group.children.map((child:any)=>({id:child.userData.trailInstanceId,position:{...child.position},scale:{...child.scale},rotation:{...child.rotation}}))).toEqual(initial);
    }
    h.position(4,{correction:0,display:h.state.route!.pathCoordinates[2]});h.send();h.render();h.scene.onBeforeRender();
    expect(h.c.FplacesAnchorEngine.instance.revision).toBe(revision);expect(h.nav.arrived).toBe(false);expect(h.state.routeTraveledMeters).toBe(4);
  });
});
