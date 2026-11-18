import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { runtime } from '../../test-support/ar-runtime';
import { offset } from '../../test-support/committed-route-fixture';
function env() {
  const { c } = runtime();
  c.location = { origin: 'https://fplaces.test', search: '', hash: '' }; c.parent = { postMessage: vi.fn() };
  c.addEventListener = vi.fn(); c.sessionStorage = { getItem: () => null };
  c.FplacesArDebug = new Proxy({}, { get: () => () => {} });
  for (const name of ['geo-math', 'route-geometry', 'floor-transitions', 'route-services', 'route-navigator', 'route-bridge'])
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${name}.js`, import.meta.url), 'utf8'), c);
  const origin = { latitude: 0, longitude: 0, floorId: 'A' };
  const point = (east: number, north: number, floorId = 'A') => ({ ...offset(origin, { east, north }), floorId });
  const nav = new c.FplacesRouteNavigator(); c.__fplacesNavigator = nav;
  return { c, nav, point };
}
describe('topological direction', () => {
  it.each([
    ['L', [[0,0],[0,10],[40,10]], 8, 0],
    ['after L', [[0,0],[0,10],[40,10]], 12, 90],
    ['hairpin', [[0,0],[0,20],[2,20],[2,0]], 15, 0],
    ['return hairpin', [[0,0],[0,20],[2,20],[2,0]], 25, 180],
    ['loop crossing', [[0,0],[0,20],[20,20],[20,0],[0,0],[0,20]], 85, 0],
    ['dense straight', [[0,0],[0,1],[0,2],[0,3],[10,3]], 1.5, 0],
    ['U-turn', [[0,0],[0,10],[0,0]], 12, 180],
  ])('%s follows route order', (_name, points, along, expected) => {
    const { c, point } = env(); const path = (points as number[][]).map(p => point(p[0], p[1]));
    expect(c.FplacesRouteGeometry.routeDecision(path, along).bearingDegrees).toBeCloseTo(expected as number, 2);
  });
  it('does not invent horizontal direction across floors', () => {
    const { c, point } = env();
    expect(c.FplacesRouteGeometry.routeDecision([point(0,0),point(0,5,'B'),point(10,5,'B')], 0)).toMatchObject({ bearingDegrees: null, next: { kind: 'connection' } });
  });
  it('associates distinct connectors with their own maneuvers', () => {
    const { c, point } = env(); const route = { pathCoordinates: [point(0,0),point(0,5,'B'),point(0,10,'B'),point(0,15,'C')],
      maneuvers: [{ pathIndex: 1, instruction: 'Take elevator to B' }, { pathIndex: 3, instruction: 'Take stairs to C' }] };
    expect(c.FplacesFloorTransitions.detectTransitions(route).map((t: any) => t.kind)).toEqual(['elevator','stairs']);
  });
});
describe('route acceptance', () => {
  it('accepts metadata without resetting progress and rejects an older state', () => {
    const { c, nav, point } = env();
    const route = { routeId: 'r', routeVersion: 1, mapId: 'm', generatedAt: 1, geometryHash: 'same', stateSequence: 1,
      pathCoordinates: [point(0,0), point(0,40)], maneuvers: [], instructions: 'First' };
    expect(c.FplacesRouteBridge.applyRoute(route,'test')).toBeTruthy();
    nav._authoritativeAlongPathM = 12;
    expect(c.FplacesRouteBridge.applyRoute({ ...route, stateSequence: 2, instructions: 'Updated' },'test')).toBeTruthy();
    expect(nav.route.instructions).toBe('Updated'); expect(nav._authoritativeAlongPathM).toBe(12);
    expect(c.FplacesRouteBridge.applyRoute(route,'old')).toBeNull(); expect(nav.route.instructions).toBe('Updated');
    expect(c.FplacesRouteBridge.applyRoute({ ...route, routeVersion: 0 },'old')).toBeNull();
  });
});

it('prefers an explicit junction maneuver and keeps parallel segments on the accepted route order', () => {
  const { c, nav, point } = env();
  const path = [point(0,0),point(0,20),point(1,20),point(1,0),point(2,0),point(2,20)];
  expect(c.FplacesRouteGeometry.routeDecision(path,25).segmentIndex).toBe(2);
  expect(c.FplacesRouteGeometry.routeDecision(path,45).segmentIndex).toBe(4);
  nav.setRoute({routeId:'r',routeVersion:1,pathCoordinates:[point(0,0),point(0,40)],
    maneuvers:[{alongPathMeters:10,instruction:'Turn left at the junction',actionType:'turn-left'}]});
  nav.getDisplayAlongPathMeters = () => 5;
  expect(nav.getRouteInstruction()).toMatchObject({label:'Turn left at the junction',symbol:'turn_left',distanceLabel:'5 m to the maneuver'});
  expect(nav.getTargetBearingDegrees()).toBeCloseTo(0);
});

it('stops only the matching route and session for the retained route_stop protocol', () => {
  const { c, nav, point } = env();
  vm.runInContext(readFileSync(new URL('../../../ar-nav/js/session-lifecycle.js',import.meta.url),'utf8'),c);
  const route = {routeId:'r',routeVersion:1,generatedAt:1,pathCoordinates:[point(0,0),point(0,40)]};
  c.FplacesRouteBridge.applyRoute(route,'test'); c.FplacesArSession.activate('current',route);
  const stop = {type:'route_stop',routeId:'r',routeVersion:1,sessionId:'current'};
  expect(c.FplacesRouteBridge.applyRoute({...stop,sessionId:'old'},'test')).toBeNull();
  expect(c.FplacesRouteBridge.applyRoute({...stop,routeId:'old'},'test')).toBeNull(); expect(nav.route).toBeTruthy();
  expect(c.FplacesRouteBridge.applyRoute(stop,'test')).toBeTruthy();
  expect(nav.route).toBeNull(); expect(c.FplacesArSession.state).toBe('ended'); expect(c.fplacesActiveRoute).toBeNull();
});

it('retains argument-free native stop only for a legacy session', () => {
  const { c, nav, point } = env();
  nav.setRoute({routeId:'legacy',routeVersion:1,pathCoordinates:[point(0,0),point(0,40)]});
  expect(c.onFlutterStop()).toBeTruthy(); expect(nav.route).toBeNull();
  expect(c.onFlutterStop()).toBeNull();
});
