import { vi } from 'vitest';
import { MapApp } from '../src/services/map-app';
import { initialAppState } from '../src/types';
import { GpsPositionProvider } from '../src/position/providers/gpsProvider';
import { FloorOrchestrator } from '../src/position/debug/floorOrchestrator';
import { coordinateTransformationService } from '../src/routing/coordinate-transformation-service';
import { buildProductionRoutePayload } from '../src/routing/build-route-payload';
import { offset } from './committed-route-fixture';

/** Browser callback → actual provider → actual MapApp projection/progress.
 * Only SDK/marker/DOM I/O is doubled; geolocation values and clocks are explicit. */
export function gpsNavigation(pathMeters = 100, customPath?: any[]) {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const epoch = Date.parse('2026-11-17T09:00:00Z'); vi.setSystemTime(epoch);
  vi.stubGlobal('performance', { now: () => Date.now() - epoch + 1000 });
  let browserFix!: PositionCallback;
  vi.stubGlobal('navigator', { geolocation: {
    watchPosition: vi.fn((callback: PositionCallback) => { browserFix = callback; return 7; }), clearWatch: vi.fn(),
  } });
  vi.stubGlobal('DeviceOrientationEvent', undefined);
  const origin = { latitude: 0, longitude: 0, floorId: 'A' };
  const point = (east: number, north: number, floorId = 'A') => ({ ...offset(origin, {east,north}), floorId });
  const path = customPath ?? [origin, point(0,pathMeters)];
  const total = coordinateTransformationService.totalPathLengthMeters(path);
  const state = initialAppState();
  state.route = buildProductionRoutePayload({coordinates:path,instructions:[],distance:total} as any,
    {destinationName:'Gate A',mapId:'gps-test-map',origin:path[0],destination:path.at(-1)});
  state.routeSimulating = true; state.routeRemainingMeters = total; state.locationPermission = 'granted'; state.currentFloorId = 'A';
  let displayed: any = null;
  const app = Object.create(MapApp.prototype) as any;
  const provider = new GpsPositionProvider();
  Object.assign(app, {
    store:{get:()=>state,patch:(patch:object)=>Object.assign(state,patch)}, liveRouteTracking:true,
    positionProvider:provider, activePositionSource:'gps', lastArProviderStreamAt:0,
    lastProviderFix:null,
    floorOrchestrator:new FloorOrchestrator(), mapView:null,
    routePlanner:{updateTravelledPath:vi.fn(),updateDestinationProximity:vi.fn()},
    publishUserLocation:vi.fn(), showToast:vi.fn(),
    blueDotService:{applyHeadingOnly:vi.fn(),applySimulatorFrame:vi.fn((frame:any)=>{displayed=frame;}),
      getLastPosition:()=>displayed?{coordinate:displayed,floorId:displayed.floorId,heading:displayed.heading}:null},
  });
  provider.start((frame)=>app.handleProviderFrame(frame),{onStatus:(status)=>app.handleLivePositionStatus(status)});
  function feed(north: number, options: {east?:number;accuracy?:number;seconds?:number;ageMs?:number;speed?:number|null;timestamp?:number} = {}) {
    vi.advanceTimersByTime((options.seconds ?? 1)*1000);
    const fix = point(options.east ?? 0,north);
    browserFix({timestamp:options.timestamp ?? Date.now()-(options.ageMs ?? 0),coords:{...fix,accuracy:options.accuracy ?? 6,
      heading:null,speed:options.speed ?? null,altitude:null,altitudeAccuracy:null,toJSON:()=>({})},toJSON:()=>({})});
    return {progress:state.routeTraveledMeters,remaining:state.routeRemainingMeters,arrived:state.routeSimulationComplete};
  }
  return {app,state,provider,feed,point,path,total,display:()=>displayed};
}
