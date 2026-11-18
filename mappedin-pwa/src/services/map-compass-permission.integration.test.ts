import {afterEach,describe,expect,it,vi} from 'vitest';
import {MapApp} from './map-app';
import {initialAppState} from '../types';
vi.mock('@mappedin/mappedin-js',()=>({}));
vi.mock('@mappedin/blue-dot',()=>({}));
afterEach(()=>vi.unstubAllGlobals());
function harness(navigating=false){
 const state=initialAppState();state.locationPermission='granted';state.routeSimulating=navigating;
 const marker={focusOnUser:vi.fn(),enableHeading:vi.fn().mockResolvedValue(undefined)};
 const app=Object.create(MapApp.prototype) as any;
 Object.assign(app,{store:{get:()=>state,patch:(patch:object)=>Object.assign(state,patch)},mapView:{},blueDotService:marker,
  maybeShowContextualProductTour:()=>false,ensureLocationEnabledForAction:vi.fn().mockResolvedValue(false),showToast:vi.fn()});
 return {app,state,marker};
}
describe('map compass access from an iPhone location-button tap',()=>{
 it.each([false,true])('requests orientation before leaving the tap with navigation=%s',async navigating=>{
  const {app,state,marker}=harness(navigating),before=structuredClone(state);
  const requestPermission=vi.fn().mockResolvedValue('granted');vi.stubGlobal('DeviceOrientationEvent',{requestPermission});
  const pending=app.goToMyLocation();
  expect(requestPermission).toHaveBeenCalledOnce();
  await pending;await vi.waitFor(()=>expect(marker.enableHeading).toHaveBeenCalledWith({forceDuringSimulator:true}));
  expect(state).toEqual(before);
  if(navigating){expect(marker.focusOnUser).toHaveBeenCalledOnce();expect(app.ensureLocationEnabledForAction).not.toHaveBeenCalled();}
 });
 it('keeps navigation usable when orientation permission is denied and explains the missing cone',async()=>{
  const {app,state,marker}=harness(true),before=structuredClone(state);
  vi.stubGlobal('DeviceOrientationEvent',{requestPermission:vi.fn().mockResolvedValue('denied')});
  await app.goToMyLocation();await vi.waitFor(()=>expect(app.showToast).toHaveBeenCalledWith('Allow Motion & Orientation access to show the direction cone.'));
  expect(marker.enableHeading).not.toHaveBeenCalled();expect(marker.focusOnUser).toHaveBeenCalledOnce();expect(state).toEqual(before);
 });
 it('does not enable a retired marker after a delayed permission result',async()=>{
  const {app,marker}=harness(true);let allow!:(value:string)=>void;
  vi.stubGlobal('DeviceOrientationEvent',{requestPermission:vi.fn(()=>new Promise(resolve=>{allow=resolve;}))});
  await app.goToMyLocation();app.blueDotService=null;allow('granted');
  await Promise.resolve();await Promise.resolve();expect(marker.enableHeading).not.toHaveBeenCalled();
 });
});
