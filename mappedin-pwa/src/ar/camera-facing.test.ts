import {readFileSync} from 'node:fs';import vm from 'node:vm';import {describe,expect,it} from 'vitest';
function cameraHeading(){
 class Vector {
  x=0;y=0;z=0;set(x:number,y:number,z:number){Object.assign(this,{x,y,z});return this;}
  applyQuaternion(q:any){const {x,y,z}=this;const ix=q.w*x+q.y*z-q.z*y,iy=q.w*y+q.z*x-q.x*z,iz=q.w*z+q.x*y-q.y*x,iw=-q.x*x-q.y*y-q.z*z;
   this.x=ix*q.w-iw*q.x-iy*q.z+iz*q.y;this.y=iy*q.w-iw*q.y-iz*q.x+ix*q.z;this.z=iz*q.w-iw*q.z-ix*q.y+iy*q.x;return this;}
 }
 let rotation={x:0,y:0,z:0,w:1};const camera={getWorldQuaternion:(q:any)=>Object.assign(q,rotation)};
 const c:any={THREE:{Vector3:Vector,Quaternion:class{}}};c.window=c;vm.createContext(c);
 vm.runInContext(readFileSync(new URL('../../../ar-nav/js/slam-heading.js',import.meta.url),'utf8'),c);
 return {api:c.FplacesSlamHeading,camera,rotate:(q:typeof rotation)=>{rotation=q;}};
}
describe('actual camera forward projection and session reset',()=>{
 it.each([[0,1,0],[-Math.SQRT1_2,Math.SQRT1_2,90],[1,0,180],[Math.SQRT1_2,Math.SQRT1_2,270]])('maps yaw quaternion y=%s,w=%s to %s degrees',(y,w,expected)=>{
  const h=cameraHeading();h.rotate({x:0,y,z:0,w});expect(h.api.getRawYawDegrees(h.camera)).toBeCloseTo(expected,6);
 });
 it('returns unknown when looking vertically instead of substituting a cached calibrated heading',()=>{
  const h=cameraHeading();h.api.attach(h.camera);h.api.calibrate(h.camera,90);
  h.rotate({x:Math.SQRT1_2,y:0,z:0,w:Math.SQRT1_2});expect(h.api.getRawYawDegrees(h.camera)).toBeNull();
 });
 it('discards heading calibration when a camera is attached again',()=>{
  const h=cameraHeading();h.api.attach(h.camera);h.api.calibrate(h.camera,90);
  h.api.attach(h.camera);expect(h.api.isCalibrated()).toBe(false);expect(h.api.getHeadingDegrees()).toBeNull();
 });
 it('waits for a real camera orientation API and finite quaternion data',()=>{
  const h=cameraHeading();expect(h.api.getRawYawDegrees({position:{x:0,y:1.5,z:0}})).toBeNull();
  h.rotate({x:NaN,y:0,z:0,w:1});expect(h.api.getRawYawDegrees(h.camera)).toBeNull();
 });
});
