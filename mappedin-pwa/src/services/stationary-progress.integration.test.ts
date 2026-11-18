import { afterEach, describe, expect, it, vi } from 'vitest';
import { gpsNavigation } from '../../test-support/gps-navigation';
vi.mock('@mappedin/mappedin-js',()=>({})); vi.mock('@mappedin/blue-dot',()=>({}));
vi.mock('./ar-service',()=>({isArFrameVisible:()=>false,syncNavigationToAr:vi.fn()}));
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe('stationary fixes cannot manufacture progress or arrival',()=>{
  it('holds a displaced fix repeated with fresh timestamps',()=>{
    const h=gpsNavigation(); const progress=[];
    for(let i=0;i<15;i++) progress.push(h.feed(6).progress);
    h.provider.stop(); expect(progress).toEqual(Array(15).fill(0));
  });
  it('does not arrive from an identical fix near the destination',()=>{
    const h=gpsNavigation(10);
    for(let i=0;i<20;i++) h.feed(9.8,{accuracy:3});
    h.provider.stop(); expect(h.state.routeSimulationComplete).toBe(false); expect(h.state.routeTraveledMeters).toBe(0);
  });
  it('holds jitter and changing accuracy around a stationary point',()=>{
    const h=gpsNavigation(); h.feed(0);
    for(let i=0;i<120;i++) h.feed(2.5*Math.sin(i*1.7),{east:2*Math.cos(i*.7),accuracy:5+(i%5)});
    h.provider.stop(); expect(h.state.routeTraveledMeters).toBe(0); expect(h.state.routeSimulationComplete).toBe(false);
  });
  it('does not integrate sub-uncertainty slow drift into travelled distance',()=>{
    const h=gpsNavigation();
    for(let i=0;i<180;i++) h.feed(i*.1,{accuracy:6});
    h.provider.stop(); expect(h.state.routeTraveledMeters).toBe(0); expect(h.state.routeSimulationComplete).toBe(false);
  });
});

describe('walking and correction lifecycle',()=>{
  it.each([1.2,.2])('eventually advances a %s m/s walk, preserving pauses and resume',speed=>{
    const h=gpsNavigation(200); h.feed(0,{accuracy:2});
    for(let i=1;i<=60;i++) h.feed(i*speed,{accuracy:2});
    const before=h.state.routeTraveledMeters;
    expect(before).toBeGreaterThan(60*speed-5);
    for(let i=0;i<20;i++) expect(h.feed(60*speed,{accuracy:2}).progress).toBe(before);
    for(let i=61;i<=90;i++) h.feed(i*speed,{accuracy:2});
    expect(h.state.routeTraveledMeters).toBeGreaterThan(before+30*speed-5);
    expect(h.state.routeMovement?.physicalMovementVerified).toBe(false);
    h.provider.stop();
  });
  it('does not consume a persistent jump, and counts only later displacement after relocation',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:2});
    for(let i=0;i<20;i++) expect(h.feed(60,{accuracy:2}).progress).toBe(0);
    expect(h.state.routeMovement?.classification).not.toBe('moving');
    for(let i=61;i<=75;i++) h.feed(i,{accuracy:2});
    expect(h.state.routeTraveledMeters).toBeGreaterThan(10);expect(h.state.routeTraveledMeters).toBeLessThan(16);
    expect(h.state.routeSimulationComplete).toBe(false);h.provider.stop();
  });
  it('increases remaining distance for a sustained reversal',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:2});
    for(let i=1;i<=30;i++)h.feed(i,{accuracy:2});const before=h.state.routeRemainingMeters!;
    for(let i=29;i>=10;i--)h.feed(i,{accuracy:2});
    expect(h.state.routeRemainingMeters).toBeGreaterThan(before+12);h.provider.stop();
  });
  it('does not count an outage or stale resume fix as movement',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:2});h.feed(50,{accuracy:2,ageMs:60000});
    h.feed(50,{accuracy:2,seconds:30});
    for(let i=0;i<10;i++)h.feed(50,{accuracy:2});
    expect(h.state.routeTraveledMeters).toBe(0);expect(h.state.routeSimulationComplete).toBe(false);h.provider.stop();
  });
  it('does not change remaining distance from stationary lateral residual correction',()=>{
    const h=gpsNavigation();h.feed(0,{east:7,accuracy:8});const before=h.state.routeRemainingMeters;
    for(let i=0;i<100;i++)h.feed(0,{east:7-i*.05,accuracy:8});
    expect(h.state.routeRemainingMeters).toBe(before);expect(h.state.routeTraveledMeters).toBe(0);h.provider.stop();
  });
  it('does not infer a floor change from a GPS snap',()=>{
    const h=gpsNavigation();const propose=vi.spyOn(h.app.floorOrchestrator,'propose');
    for(let i=0;i<20;i++)h.feed(6);
    expect(propose).not.toHaveBeenCalled();expect(h.state.currentFloorId).toBe('A');h.provider.stop();
  });
  it('requires an explicit fresh user confirmation for GPS-only arrival',()=>{
    const h=gpsNavigation(30);h.feed(0,{accuracy:2});
    for(let i=1;i<=30;i++)h.feed(i,{accuracy:2});for(let i=0;i<4;i++)h.feed(30,{accuracy:2});
    expect(h.state.routeSimulationComplete).toBe(false);expect(h.state.arrivalQualification?.status).toBe('candidate');
    expect(h.app.confirmNavigationArrival()).toBe(true);expect(h.state.routeSimulationComplete).toBe(true);
    expect(h.state.arrivalQualification?.basis).toBe('user-confirmed');
    expect(h.state.routeMovement?.physicalMovementVerified).toBe(false);h.provider.stop();
  });
  it('rejects a stale arrival confirmation',()=>{
    const h=gpsNavigation(30);h.feed(0,{accuracy:2});
    for(let i=1;i<=30;i++)h.feed(i,{accuracy:2});for(let i=0;i<4;i++)h.feed(30,{accuracy:2});
    vi.advanceTimersByTime(16000);
    expect(h.app.confirmNavigationArrival()).toBe(false);expect(h.state.routeSimulationComplete).toBe(false);h.provider.stop();
  });
  it('documents GPS-only ambiguity: coherent drift can resemble walking but still cannot automatically arrive',()=>{
    const h=gpsNavigation(30);h.feed(0,{accuracy:2});
    // These observations are indistinguishable from a 1 m/s walk by software alone.
    for(let i=1;i<=30;i++)h.feed(i,{accuracy:2});for(let i=0;i<10;i++)h.feed(30,{accuracy:2});
    expect(h.state.routeTraveledMeters).toBeGreaterThan(20);expect(h.state.routeSimulationComplete).toBe(false);
    expect(h.state.routeMovement?.physicalMovementVerified).toBe(false);h.provider.stop();
  });
});

describe('geometry, uncertainty and restart regressions',()=>{
  it('advances a slow 0.2 m/s walk once displacement clears 6 m accuracy at both endpoints',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:6});
    for(let i=1;i<=180;i++)h.feed(i*.2,{accuracy:6});
    expect(h.state.routeTraveledMeters).toBeGreaterThan(24);
    expect(h.state.routeTraveledMeters).toBeLessThanOrEqual(36);
    expect(h.state.routeMovement?.physicalMovementVerified).toBe(false);h.provider.stop();
  });
  it('does not promote a fix into movement when only its accuracy fluctuates',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:12});
    for(let i=0;i<100;i++)expect(h.feed(6,{accuracy:i%2?2:12}).progress).toBe(0);
    h.provider.stop();
  });
  it('rejects isolated inaccurate outliers without poisoning a subsequent real walk',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:2});
    expect(h.feed(80,{accuracy:80}).progress).toBe(0);
    for(let i=1;i<=20;i++)h.feed(i,{accuracy:2});
    expect(h.state.routeTraveledMeters).toBeGreaterThan(15);h.provider.stop();
  });
  it('does not count duplicate fixes or a stationary frame timer as displacement',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:2});const timestamp=Date.now();
    for(let i=0;i<5;i++)h.feed(6,{accuracy:2,timestamp});
    const before=h.state.routeTraveledMeters;vi.advanceTimersByTime(120000);
    expect(h.state.routeTraveledMeters).toBe(before);expect(h.state.routeSimulationComplete).toBe(false);h.provider.stop();
  });
  it('keeps corner and parallel-corridor stationary jitter from jumping to a future route section',()=>{
    const seed=gpsNavigation();const path=[seed.point(0,0),seed.point(0,25),seed.point(3,25),seed.point(3,0)];seed.provider.stop();
    const h=gpsNavigation(0,path);h.feed(0,{accuracy:6});
    for(let i=0;i<100;i++)expect(h.feed((i%3)-1,{east:1.5+(i%2?1:-1),accuracy:6}).progress).toBe(0);
    expect(h.app.lastSpatialProjected.segmentIndex).toBe(0);h.provider.stop();
  });
  it('walks around an L-turn without skipping or freezing the second corridor',()=>{
    const seed=gpsNavigation();const path=[seed.point(0,0),seed.point(0,20),seed.point(20,20)];seed.provider.stop();
    const h=gpsNavigation(0,path);h.feed(0,{accuracy:2});
    for(let north=1;north<=20;north++)h.feed(north,{accuracy:2});
    const atCorner=h.state.routeTraveledMeters;
    for(let east=1;east<=20;east++)h.feed(20,{east,accuracy:2});
    expect(atCorner).toBeGreaterThan(15);expect(h.state.routeTraveledMeters).toBeGreaterThan(35);
    expect(h.app.lastSpatialProjected.segmentIndex).toBe(1);expect(h.state.routeSimulationComplete).toBe(false);h.provider.stop();
  });
  it('walks a narrow hairpin in order instead of snapping to the return corridor',()=>{
    const seed=gpsNavigation();const path=[seed.point(0,0),seed.point(0,25),seed.point(3,25),seed.point(3,0)];seed.provider.stop();
    const h=gpsNavigation(0,path);h.feed(0,{accuracy:1});
    for(let north=1;north<=25;north++){h.feed(north,{accuracy:1});expect(h.state.routeTraveledMeters).toBeLessThanOrEqual(north+.1);}
    for(let east=1;east<=3;east++)h.feed(25,{east,accuracy:1});
    for(let north=24;north>=0;north--)h.feed(north,{east:3,accuracy:1});
    expect(h.state.routeTraveledMeters).toBeGreaterThan(48);expect(h.state.routeTraveledMeters).toBeLessThanOrEqual(h.total);
    expect(h.app.lastSpatialProjected.segmentIndex).toBe(2);h.provider.stop();
  });
  it('starts a replacement route with a new evidence baseline and no inherited walking credit',()=>{
    const h=gpsNavigation();h.feed(0,{accuracy:2});for(let i=1;i<=20;i++)h.feed(i,{accuracy:2});
    h.state.route={...h.state.route!,routeVersion:2,pathCoordinates:[h.point(0,20),h.point(0,70)],origin:h.point(0,20),destination:h.point(0,70),distanceMeters:50};
    h.state.routeTraveledMeters=0;h.state.routeRemainingMeters=50;h.app.resetLiveNavigationEvidence(0);
    for(let i=0;i<10;i++)expect(h.feed(20,{accuracy:2}).progress).toBe(0);
    for(let i=21;i<=35;i++)h.feed(i,{accuracy:2});expect(h.state.routeTraveledMeters).toBeGreaterThan(10);
    expect(h.state.arrivalQualification?.routeVersion).toBe(2);h.provider.stop();
  });
});

it('eventually accepts slow walking at 0.2 m/s with 6 m accuracy, without a fixed minimum walking speed',()=>{
  const h=gpsNavigation();h.feed(0,{accuracy:6});
  for(let i=1;i<=180;i++)h.feed(i*.2,{accuracy:6});
  expect(h.state.routeTraveledMeters).toBeGreaterThan(24);
  expect(h.state.routeTraveledMeters).toBeLessThanOrEqual(36);
  expect(h.state.routeSimulationComplete).toBe(false);h.provider.stop();
});
it('does not release speed-contradicted displacement when speed becomes unavailable',()=>{
  const h=gpsNavigation();h.feed(0,{accuracy:2});
  for(let i=1;i<=20;i++)h.feed(i,{accuracy:2,speed:0});
  for(let i=0;i<10;i++)expect(h.feed(20,{accuracy:2,speed:null}).progress).toBe(0);
  for(let i=21;i<=30;i++)h.feed(i,{accuracy:2,speed:null});
  expect(h.state.routeTraveledMeters).toBeGreaterThan(5);expect(h.state.routeTraveledMeters).toBeLessThan(11);h.provider.stop();
});
it('starts from accepted progress even when a caller offers a projected correction as its seed',async()=>{
  const h=gpsNavigation();h.state.routeSimulating=false;h.app.liveRouteTracking=false;
  h.app.lastProjectedAlongMeters=80;h.app.blockNavigationOutsideVenue=vi.fn(async()=>false);
  h.app.ensureLocationEnabledForAction=vi.fn(async()=>true);h.app.resolveNavigationSource=()=> 'gps';
  h.app.blueDotService.follow=vi.fn();h.app.blueDotService.enableHeading=vi.fn(async()=>{});
  await h.app.startRouteMovement({alongPathMeters:80});
  expect(h.state.routeTraveledMeters).toBe(0);expect(h.state.routeRemainingMeters).toBeCloseTo(h.total);
  expect(h.app.liveMovement.checkpoint().along).toBe(0);h.provider.stop();
});

it('allows explicit destination confirmation after relocation without relabeling the correction as walking',()=>{
 const h=gpsNavigation(80);h.feed(0,{accuracy:2});
 for(let i=0;i<6;i++)h.feed(80,{accuracy:2});
 expect(h.state.routeTraveledMeters).toBe(0);expect(h.state.routeSimulationComplete).toBe(false);
 expect(h.state.arrivalQualification?.status).toBe('candidate');
 expect(h.app.confirmNavigationArrival()).toBe(true);
 expect(h.state.routeMovement).toMatchObject({reason:'user-confirmed-arrival',correctionMeters:h.total,estimatedRouteDisplacementMeters:0,physicalMovementVerified:false});
 expect(h.state.routeSimulationComplete).toBe(true);h.provider.stop();
});

it('keeps the travelled route stroke at accepted progress while the marker follows a visual correction',()=>{
 const h=gpsNavigation();for(let i=0;i<10;i++)h.feed(6,{accuracy:6});
 expect(h.display().alongPathMeters).toBeCloseTo(6);
 expect(h.state.routeTraveledMeters).toBe(0);
 expect(h.app.routePlanner.updateTravelledPath).toHaveBeenLastCalledWith(h.path[0]);h.provider.stop();
});
it('keeps parent arrival locked when a start request is repeated after completion',async()=>{
 const h=gpsNavigation();h.state.routeTraveledMeters=h.total;h.state.routeRemainingMeters=0;
 h.state.routeSimulationComplete=true;h.state.routeSimulating=false;
 h.app.liveRouteTracking=false;h.app.blockNavigationOutsideVenue=vi.fn(async()=>false);
 const before=structuredClone(h.state);
 await h.app.startRouteMovement({alongPathMeters:0});
 expect(h.state).toEqual(before);h.provider.stop();
});
