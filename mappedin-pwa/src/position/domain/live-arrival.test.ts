import { describe,expect,it } from 'vitest';
import { LiveArrivalPolicy } from './live-arrival';
import { qualifiedSpatialFixture } from '../../../test-support/qualified-spatial-fixture';
import type { RoutePayload } from '../../types';
function context(){
 const {route,spatial}=qualifiedSpatialFixture(10000);
 const destination=route.pathCoordinates.at(-1)!;
 const payload={...route,destination,distanceMeters:44} as RoutePayload;
 const raw={...spatial.raw!,...destination,localizationQualification:spatial.qualification!};
 return {policy:new LiveArrivalPolicy(),payload,raw};
}
describe('arrival requires position evidence separate from the odometer',()=>{
 it('never automatically arrives on GPS alone, even with repeated precise endpoint fixes',()=>{
  const {policy,payload,raw}=context();raw.source='gps';
  for(let i=0;i<20;i++)expect(policy.observe(payload,{...raw,timestamp:10000+i*1000},44,0,10000+i*1000).status).not.toBe('qualified');
 });
 it('qualifies only scoped independent location and consistent fresh observations',()=>{
  const {policy,payload,raw}=context();
  expect(policy.observe(payload,raw,44,0,10000).status).toBe('unavailable');
  expect(policy.observe(payload,{...raw,timestamp:11000},44,0,11000).status).toBe('unavailable');
  expect(policy.observe(payload,{...raw,timestamp:12000},44,0,12000)).toMatchObject({status:'qualified',basis:'qualified-location'});
 });
 it('does not count repeated timestamps as independent arrival observations',()=>{
  const {policy,payload,raw}=context();
  for(let i=0;i<10;i++)expect(policy.observe(payload,raw,44,0,10000+i*100).status).toBe('unavailable');
 });
 it.each(['stale','floor','accuracy','coverage','expired','offroute'])('blocks automatic arrival on %s evidence',kind=>{
  const {policy,payload,raw}=context();
  if(kind==='stale')raw.timestamp=-10000;
  if(kind==='floor')raw.floorEvidence={floorId:'B',provenance:'provider',confidence:.99};
  if(kind==='accuracy')raw.accuracy=12;
  if(kind==='coverage')raw.localizationQualification!.coverage='unknown';
  if(kind==='expired')raw.localizationQualification!.validUntil=9000;
  let result=policy.observe(payload,raw,44,kind==='offroute'?10:0,10000);
  for(let i=1;i<5;i++)result=policy.observe(payload,{...raw,timestamp:kind==='stale'?-10000:10000+i*1000},44,kind==='offroute'?10:0,10000+i*1000);
  expect(result.status).not.toBe('qualified');
 });
});

it.each(['gps','physical-gps-transformed','simulator'])('does not let %s inherit automatic arrival from a declared qualification',source=>{
 const {policy,payload,raw}=context();
 for(let i=0;i<4;i++)expect(policy.observe(payload,{...raw,source:source as any,timestamp:10000+i*1000},44,0,10000+i*1000).status).not.toBe('qualified');
});
it('does not treat a user declared localization method as independently qualified arrival',()=>{
 const {policy,payload,raw}=context();raw.localizationQualification!.method='user-confirmed';
 for(let i=0;i<4;i++)expect(policy.observe(payload,{...raw,timestamp:10000+i*1000},44,0,10000+i*1000).status).not.toBe('qualified');
});
it('starts a fresh arrival evidence window on a route revision',()=>{
 const {policy,payload,raw}=context();
 for(let i=0;i<3;i++)policy.observe(payload,{...raw,timestamp:10000+i*1000},44,0,10000+i*1000);
 expect(policy.observe({...payload,routeVersion:2},{...raw,timestamp:13000},44,0,13000)).toMatchObject({status:'unavailable',consecutiveObservations:1,routeVersion:2});
});
it('does not count earlier unqualified destination fixes toward an automatic arrival window',()=>{
 const {policy,payload,raw}=context();
 for(let i=0;i<4;i++)policy.observe(payload,{...raw,timestamp:10000+i*1000,localizationQualification:{...raw.localizationQualification!,coverage:'unknown'}},44,0,10000+i*1000);
 expect(policy.observe(payload,{...raw,timestamp:14000},44,0,14000)).toMatchObject({status:'unavailable',consecutiveObservations:1});
 expect(policy.observe(payload,{...raw,timestamp:15000},44,0,15000).status).toBe('unavailable');
 expect(policy.observe(payload,{...raw,timestamp:16000},44,0,16000).status).toBe('qualified');
});
