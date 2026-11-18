import {readFileSync} from 'node:fs';import vm from 'node:vm';
import {describe,expect,it} from 'vitest';
import {qualifiedSpatialFixture} from '../../test-support/qualified-spatial-fixture';
function scenario(){
 let now=10000,registered=false,rawYaw:number|null=140;
 const evidence=qualifiedSpatialFixture(now),events=new Map<string,Function>();
 const c:any={Date:{now:()=>now},performance:{now:()=>now},document:{getElementById:()=>null},screen:{orientation:{angle:0}},
  addEventListener:(type:string,fn:Function)=>events.set(type,fn),removeEventListener:()=>{},
  FplacesArReadiness:{get:()=>({canShowWorldGuidance:registered})},
  FplacesSpatialAlignment:{isVisualTrackingStable:()=>true,diagnosticSnapshot:()=>({status:'NORMAL',sampleAgeMs:0,needsManual:false})},
  FplacesAnchorEngine:{instance:{isCalibrated:true,yawOffsetDeg:100,registration:evidence.registration}},
  FplacesSlamHeading:{isActive:()=>registered,isCalibrated:()=>registered,getRawYawDegrees:()=>rawYaw,getHeadingDegrees:()=>140},
  __fplacesNavigator:{route:evidence.route,spatial:evidence.spatial,getTargetBearingDegrees:()=>90},__fplacesXrCamera:{}};
 c.window=c;vm.createContext(c);
 for(const file of ['spatial-contract','route-lane-heading','orientation-compass'])vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`,import.meta.url),'utf8'),c);
 c.FplacesOrientationCompass.bindHeading();
 return {c,evidence,emit:(event:any)=>events.get('deviceorientation')!(event),register:()=>{registered=true;},yaw:(value:number|null)=>{rawYaw=value;},time:(value:number)=>{now=value;}};
}
describe('qualified heading frames and camera registration',()=>{
 it('does not compare magnetic north directly with a true-north route',()=>{
  const h=scenario();h.emit({webkitCompassHeading:90,webkitCompassAccuracy:3});
  expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBeNull();
 });
 it('can consume scoped parent true-north heading metadata before the child sensor starts',()=>{
  const h=scenario();h.evidence.spatial.raw!.headingObservation={...h.evidence.heading,degrees:10,northReference:'magnetic',trueNorthCorrectionDegrees:5};
  expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBe(15);
  h.time(12000);expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBeNull();
 });
 it('does not let a relative child sample displace qualified parent heading',()=>{
  const h=scenario();h.evidence.spatial.raw!.headingObservation={...h.evidence.heading,degrees:30};
  h.emit({alpha:270,absolute:false});expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBe(30);
 });
 it('converts current camera yaw using the actual registered world offset',()=>{
  const h=scenario();h.register();expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBe(40);
  h.yaw(90);expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBe(350);
 });
 it('does not reuse a cached camera heading when its horizontal forward projection is undefined',()=>{
  const h=scenario();h.register();h.yaw(null);expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBeNull();
 });
 it('cannot let travel direction or unqualified external heading overwrite facing during a lane comparison',()=>{
  const h=scenario();h.evidence.spatial.raw!.headingObservation={...h.evidence.heading,degrees:0};
  const state={externalHeadingDegrees:270,lastPosition:{latitude:0,longitude:0}};
  expect(h.c.FplacesOrientationCompass.getAlignmentDelta(state,90)).toBe(90);
  state.lastPosition.longitude=.001;
  expect(h.c.FplacesOrientationCompass.getAlignmentDelta(state,90)).toBe(90);
 });
 it('rejects heading from a mismatched parent route snapshot',()=>{
  const h=scenario();h.evidence.spatial.raw!.headingObservation=h.evidence.heading;h.evidence.spatial.routeVersion=99;
  expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBeNull();
 });
});
it('does not promote a device-axis heading into camera facing merely by correcting north',()=>{
 const h=scenario();h.evidence.spatial.raw!.headingObservation={...h.evidence.heading,referenceAxis:'device-orientation'};
 expect(h.c.FplacesOrientationCompass.getDeviceHeading()).toBeNull();
});
