import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { expect, it, vi } from 'vitest';
import { runtime, THREE } from '../../test-support/ar-runtime';
it('does no automatic health snapshot or console work in production and deduplicates debug checks', () => {
  const log = vi.fn(), warn = vi.fn();
  const c: any = vm.createContext({ window: { FPLACES_AR_CONFIG: {}, location: { search:'' } }, URLSearchParams, console:{log,warn} });
  vm.runInContext(readFileSync(new URL('../../../ar-nav/js/slam-diagnostics.js',import.meta.url),'utf8'),c);
  for (let i=0;i<10000;i++) c.window.FplacesSlamDiagnostics.logCheck('frame',true,'healthy');
  expect(log).not.toHaveBeenCalled(); expect(warn).not.toHaveBeenCalled();
  c.window.FPLACES_AR_CONFIG.arDebug = true;
  for (let i=0;i<10000;i++) c.window.FplacesSlamDiagnostics.logCheck('frame',true,'healthy');
  c.window.FplacesSlamDiagnostics.logCheck('frame',false,'failed');
  expect(log).toHaveBeenCalledTimes(1); expect(warn).toHaveBeenCalledTimes(1);
});
it('checks the actual transported geometry and retains explicit legacy protocol validation', () => {
  const c: any = vm.createContext({window:{}});
  vm.runInContext(readFileSync(new URL('../../../ar-nav/js/route-services.js',import.meta.url),'utf8'),c);
  const s = c.window.FplacesRouteServices;
  const route: any = {routeId:'r',routeVersion:1,generatedAt:1,protocolVersion:2,sessionId:'s',
    pathCoordinates:[{latitude:0,longitude:0,floorId:'A'},{latitude:.001,longitude:0,floorId:'A'}]};
  route.payloadGeometryHash = s.computeGeometryHash(route);
  expect(s.validateRoute(route).valid).toBe(true);
  route.pathCoordinates[1].longitude = .001;
  expect(s.validateRoute(route)).toMatchObject({valid:false,errors:['Payload geometry mismatch']});
  expect(s.validateRoute({...route,protocolVersion:3}).valid).toBe(false);
  const legacy = {...route,protocolVersion:undefined,sessionId:undefined,payloadGeometryHash:undefined};
  expect(s.validateRoute(legacy).valid).toBe(true);
});

it('disposes session-owned camera arrow geometry and materials exactly once', () => {
  const { c } = runtime();
  vm.runInContext(readFileSync(new URL('../../../ar-nav/js/live-view-arrows-3d.js',import.meta.url),'utf8'),c);
  const camera = new THREE.Group();
  const T = {...THREE, Quaternion: class {}, HemisphereLight: class extends THREE.Group {},
    MeshStandardMaterial: THREE.MeshBasicMaterial, CircleGeometry: THREE.CylinderGeometry,
    ExtrudeGeometry: class extends THREE.ExtrudeGeometry { computeVertexNormals() {} }};
  expect(c.FplacesPathArrows3d.attach({THREE:T,camera})).toBe(true);
  const disposals: any[] = [];
  camera.traverse((o: any) => { if (o.geometry) disposals.push(vi.spyOn(o.geometry,'dispose')); if (o.material) disposals.push(vi.spyOn(o.material,'dispose')); });
  c.FplacesPathArrows3d.detach(); c.FplacesPathArrows3d.detach();
  expect(camera.children).toHaveLength(0); expect(disposals.length).toBeGreaterThan(0);
  expect(disposals.every(spy => spy.mock.calls.length === 1)).toBe(true);
});
