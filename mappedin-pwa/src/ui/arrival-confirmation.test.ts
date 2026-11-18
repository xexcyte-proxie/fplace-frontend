import {expect,it} from 'vitest';
import {initialAppState} from '../types';
import {canConfirmArrival,renderArrivalConfirmation} from './arrival-confirmation';
it('shows a question instead of declaring arrival, and preserves an explicit accessible action',()=>{
 const state=initialAppState();state.route={routeId:'r',routeVersion:1,destinationName:'<Gate A>'} as any;
 expect(canConfirmArrival(state)).toBe(false);
 state.arrivalQualification={status:'candidate',basis:'gps-estimate',routeId:'r',routeVersion:1,positionTimestamp:1,consecutiveObservations:3,distanceToDestinationMeters:1,reason:'confirm'};
 expect(canConfirmArrival(state)).toBe(true);
 const html=renderArrivalConfirmation(state);
 expect(html).toContain('confirm-route-arrival-btn');expect(html).toContain('&lt;Gate A&gt;');expect(html).not.toContain("You've arrived");
 state.routeSimulationComplete=true;expect(canConfirmArrival(state)).toBe(false);
});
it('hides a candidate from a superseded route revision',()=>{
 const state=initialAppState();state.route={routeId:'r',routeVersion:2} as any;
 state.arrivalQualification={status:'candidate',routeId:'r',routeVersion:1} as any;
 expect(canConfirmArrival(state)).toBe(false);
});
