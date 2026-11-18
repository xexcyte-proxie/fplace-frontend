import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import '../../../ar-nav/js/spatial-contract.js';
import { qualifiedSpatialFixture } from '../../test-support/qualified-spatial-fixture';
import { runtime, THREE } from '../../test-support/ar-runtime';

const load = (c: any, file: string) => vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
function input() {
  const evidence = qualifiedSpatialFixture(10000);
  evidence.spatial.committed!.segmentIndex = 0;
  return { ...evidence, now:10000, cameraReady:true, trackingReady:true, worldSessionId:1,
    parentLive:true, parentReliable:true, experimentalEnabled:false, calibrated:true };
}
function presentation(i: any) { return (globalThis.FplacesSpatialContract as any).presentation(globalThis.FplacesSpatialContract.evaluate(i), i); }

describe('a single honest render presentation', () => {
  it('distinguishes a running camera from an initialized tracking engine',()=>{
    const i:any=input();i.engineReady=false;
    expect(globalThis.FplacesSpatialContract.evaluate(i)).toMatchObject({reason:'engine-unavailable',canShowWorldGuidance:false,canCalibrate:false});
    expect(presentation(i)).toMatchObject({label:'Camera preview only',trackingLabel:'Camera active',canRender:false});
    i.engineReady=true;expect(presentation(i).canRender).toBe(true);
  });
  it('preserves the stale-observation diagnosis when the parent has already withdrawn acceptance',()=>{
    const i=input();i.spatial.accepted=false;i.spatial.raw!.timestamp=i.now-15001;
    expect(globalThis.FplacesSpatialContract.evaluate(i)).toMatchObject({reason:'position-stale',canCalibrate:false,canShowWorldGuidance:false});
  });
  it('keeps production evidence strict while allowing explicitly registered GPS experiments', () => {
    const i = input(); i.spatial.qualification = null; i.spatial.raw!.source = 'gps';
    expect(presentation(i)).toMatchObject({ canRender:false, mode:'hidden', label:'AR location not verified' });
    i.experimentalEnabled = true;
    expect(presentation(i)).toMatchObject({ canRender:false, requiresAlignment:true, label:'Align GPS-AR test' });
    i.registration = { mode:'experimental-route-facing', worldSessionId:1, mapId:i.route.mapId,
      routeId:i.route.routeId, routeVersion:1, floorId:'A', headingReference:'assumed-route-facing' } as any;
    expect(presentation(i)).toMatchObject({ canRender:true, mode:'experimental', trackingLabel:'Experimental GPS-AR' });
    expect(globalThis.FplacesSpatialContract.evaluate(i)).toMatchObject({canShowWorldGuidance:false, localizationQualified:false});
    i.experimentalEnabled = false; expect(presentation(i).canRender).toBe(false);
  });
  it.each(['position','stale','accuracy','tracking','camera','sync','floor','segment','identity','session'])('blocks experiments on %s failure', reason => {
    const i:any = input(); i.experimentalEnabled = true; i.spatial.qualification = null; i.spatial.raw.source = 'gps';
    i.registration = {mode:'experimental-route-facing',worldSessionId:1,mapId:i.route.mapId,routeId:i.route.routeId,routeVersion:1,floorId:'A'};
    if (reason === 'position') i.spatial.accepted = false;
    if (reason === 'stale') i.now += 15001;
    if (reason === 'accuracy') i.parentReliable = false;
    if (reason === 'tracking') i.trackingReady = false;
    if (reason === 'camera') i.cameraReady = false;
    if (reason === 'sync') i.navigationSyncReason = 'missing-segment';
    if (reason === 'floor') i.spatial.committed.floorId = null;
    if (reason === 'segment') i.spatial.committed.segmentIndex = 9;
    if (reason === 'identity') i.spatial.routeVersion = 2;
    if (reason === 'session') i.sessionError = true;
    expect(presentation(i).canRender).toBe(false);
  });
  it('never treats experimental registration as production evidence or independent arrival', () => {
    const i:any = input(); i.experimentalEnabled = true; i.spatial.raw.source = 'gps'; i.spatial.qualification = null; i.arrived = true;
    expect(presentation(i).canRender).toBe(false);
    expect(globalThis.FplacesSpatialContract.evaluate(i).arrivalPresentation).toBe('route-complete');
  });
});

describe('final draw gate', () => {
  it('does not resurrect the alternate camera arrow under an experimental world-route permission',()=>{
    const {c}=runtime();load(c,'trail-stability');const scene=new THREE.Group();
    c.FplacesAnchorEngine={instance:{isCalibrated:true}};c.FplacesSpatialAlignment={isVisualTrackingStable:()=>true};
    c.FplacesArReadiness={presentation:()=>({mode:'experimental',canRender:true})};
    const materials=['ar_navigation_camera_arrow','ar_navigation_incremental_path'].map(name=>{
      const group=new THREE.Group();group.name=name;const m=new THREE.MeshBasicMaterial({visible:true});
      group.add(new THREE.Mesh(new THREE.CylinderGeometry(),m));scene.add(group);return m;
    });
    c.FplacesTrailStability.update(scene);
    expect(materials[0].visible).toBe(false);expect(materials[1].visible).toBe(true);
  });
  it('gates a camera-owned arrow even when the camera is outside the scene graph',()=>{
    const {c}=runtime();load(c,'trail-stability');const scene=new THREE.Group(),camera=new THREE.Group();
    const group=new THREE.Group();group.name='ar_navigation_camera_arrow';
    const material=new THREE.MeshBasicMaterial({visible:true});group.add(new THREE.Mesh(new THREE.CylinderGeometry(),material));camera.add(group);
    c.FplacesAnchorEngine={instance:{isCalibrated:true}};c.FplacesSpatialAlignment={isVisualTrackingStable:()=>true};
    c.FplacesArReadiness={presentation:()=>({mode:'hidden',canRender:false})};
    c.FplacesTrailStability.attach(scene);scene.onBeforeRender(null,scene,camera);
    expect(material.visible).toBe(false);
    c.FplacesTrailStability.detach(scene);expect(scene.onBeforeRender).toBeUndefined();
  });
  it('checks late geometry and camera children after earlier callbacks, then restores retained materials', () => {
    const {c} = runtime(); load(c,'trail-stability'); const scene = new THREE.Group();
    c.__fplacesNavigator = {arrived:false}; c.FplacesAnchorEngine = {instance:{isCalibrated:true}};
    c.FplacesSpatialAlignment = {isVisualTrackingStable:()=>true};
    let ready = false;
    c.FplacesArReadiness = { get:()=>({canShowWorldGuidance:ready}), presentation:()=>({canRender:ready,mode:ready?'qualified':'hidden'}) };
    const material = new THREE.MeshBasicMaterial({visible:true});
    scene.onBeforeRender = () => {
      let group = scene.getObjectByName('ar_navigation_camera_arrow');
      if (!group) { const camera = new THREE.Group(); group = new THREE.Group(); group.name = 'ar_navigation_camera_arrow'; group.add(new THREE.Mesh(new THREE.CylinderGeometry(),material));camera.add(group);scene.add(camera); }
      material.visible = true;
    };
    c.FplacesTrailStability.attach(scene); c.FplacesTrailStability.attach(scene);
    scene.onBeforeRender(); expect(material.visible).toBe(false);
    ready = true; scene.onBeforeRender(); expect(material.visible).toBe(true);
    ready = false; scene.onBeforeRender(); expect(material.visible).toBe(false);
    c.FplacesTrailStability.detach(scene); expect(scene.onBeforeRender).toBeDefined();
  });
});

describe('central ground reference', () => {
  it('uses registered ground for incremental and legacy producers when no plane is explicitly passed',()=>{
    const {c}=runtime();c.FplacesAnchorEngine={instance:{getGroundY:()=>-1.48}};
    const scene=new THREE.Group(),points=[{x:0,y:0,z:0},{x:0,y:0,z:-30}];
    const incremental=c.FplacesIncrementalPath.extend(THREE,scene,points,{alongPathM:0,cameraX:0,cameraZ:0});
    expect(incremental.children[0].position.y).toBe(-1.48);
    const legacy=c.FplacesFloorArrows.walkPathPlacements(points,{startAlongM:0,cameraX:0,cameraZ:0});
    expect(legacy[0].y).toBe(-1.48);
  });
  it('estimates once at 1.5 m and preserves the plane when the phone moves', () => {
    const {c}=runtime(); load(c,'geo-math');load(c,'anchorEngine');
    const resolve = c.FplacesGroundReference.resolve;
    const camera = {position:{x:0,y:2,z:0}};
    const ground = resolve({camera, floorId:'A', worldSessionId:1});
    expect(ground).toMatchObject({y:.5,kind:'configured-height-estimate',physicallyVerified:false});
    camera.position.y = 4;
    expect(resolve({camera,floorId:'A',worldSessionId:1,existing:ground})).toBe(ground);
    expect(resolve({camera,floorId:'B',worldSessionId:1,existing:ground}).y).toBe(2.5);
  });
  it('prefers only fresh metric engine ground from the current world frame', () => {
    const {c}=runtime();load(c,'geo-math');load(c,'anchorEngine');
    const args:any = {camera:{position:{y:1.5}},floorId:'A',worldSessionId:2,now:10000,
      measured:{y:-.2,normal:{x:0,y:1,z:0},units:'meters',worldSessionId:2,observedAt:10000,trackingState:'normal',source:'engine-floor'}};
    expect(c.FplacesGroundReference.resolve(args)).toMatchObject({y:-.2,kind:'engine-measured',physicallyVerified:false,surfaceMeasured:true});
    for (const mutation of [{y:NaN},{units:'relative'},{worldSessionId:1},{normal:{x:1,y:0,z:0}},{observedAt:0},{trackingState:'limited'}]) {
      expect(c.FplacesGroundReference.resolve({...args,measured:{...args.measured,...mutation}})).toMatchObject({y:0,kind:'configured-height-estimate',physicallyVerified:false});
    }
    c.FPLACES_AR_CONFIG.estimatedCameraHeightM = NaN;
    expect(c.FplacesGroundReference.resolve({...args,measured:null})).toBeNull();
  });
  it('removes all manual height controls and uses four chrome columns', () => {
    const source = readFileSync(new URL('../../../ar-nav/js/xr-nav-scene.js',import.meta.url),'utf8');
    const css = readFileSync(new URL('../../../ar-nav/css/ar.css',import.meta.url),'utf8');
    expect(source).not.toMatch(/floor-height|floor-phone-height|phoneHeightM/);
    expect(css).not.toContain('floor-height');
    expect(css).toContain('grid-template-columns: 44px minmax(0, 1fr) 44px 44px');
  });
  it('uses explicit prerequisite and experimental glyphs instead of a forward-arrow fallback',()=>{
    const {c}=runtime();c.document={readyState:'loading',addEventListener(){}};load(c,'ui-icons');
    for(const name of ['explore','science']) expect(c.FplacesUiIcons.svg(name)).not.toBe(c.FplacesUiIcons.svg('arrow_upward'));
  });
});
