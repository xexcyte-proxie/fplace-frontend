import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { expect, it } from 'vitest';
import { runtime } from '../../test-support/ar-runtime';
import { qualifiedSpatialFixture } from '../../test-support/qualified-spatial-fixture';
it('captures geometry once and replays hairpin direction and alignment evidence deterministically', () => {
  const { c } = runtime(); c.Date = { now: () => 10000 };
  for (const name of ['geo-math','route-geometry','spatial-contract','trail-diagnostics'])
    vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${name}.js`,import.meta.url),'utf8'),c);
  const evidence = qualifiedSpatialFixture(10000);
  const audit = JSON.parse(readFileSync(new URL('../../../docs/ar-investigation-2026-11-14/reproduction-results.json',import.meta.url),'utf8'));
  const hairpin = audit.routeDiagnostics.find((r: any) => r.name.startsWith('Hairpin'));
  evidence.route.pathCoordinates = hairpin.geographicPath;
  evidence.spatial.committed!.alongPathMeters = 15;
  c.__fplacesNavigator = { route: evidence.route, spatial: evidence.spatial };
  c.FplacesOrientationCompass = { getHeadingObservation: () => evidence.heading };
  c.FplacesCameraStart = { isStarted: () => true }; c.__fplacesXrCamera = {}; c.__fplacesXrScene = {};
  c.FplacesSpatialAlignment = { isVisualTrackingStable: () => true };
  c.FplacesArReadiness = { worldSessionId: 1 };
  c.FplacesAnchorEngine = { instance: { registration: evidence.registration } };
  c.FplacesTrailDiagnostics.setEnabled(true);
  c.FplacesTrailDiagnostics.navigation({alongPathMeters:15});
  evidence.heading.reference = 'relative-device'; c.FplacesAnchorEngine.instance.registration = null;
  c.FplacesTrailDiagnostics.navigation({alongPathMeters:15});
  const capture = c.FplacesTrailDiagnostics.export(); const data = JSON.parse(capture);
  expect(Object.keys(data.routes)).toHaveLength(1);
  expect(data.records.filter((r: any) => r.type === 'route-revision')).toHaveLength(1);
  const replay = c.FplacesTrailDiagnostics.replay(capture);
  expect(replay[0].decision.bearingDegrees).toBeCloseTo(0);
  expect(replay[0].readiness.canShowWorldGuidance).toBe(true);
  expect(replay[1].readiness).toMatchObject({ canCalibrate:false, canShowWorldGuidance:false, reason:'heading-reference' });
  expect(c.FplacesTrailDiagnostics.replay(capture)).toEqual(replay);
  const temporary = mkdtempSync(join(tmpdir(), 'fplaces-ar-replay-'));
  try {
    const path = join(temporary, 'capture.json'); writeFileSync(path, capture);
    const cli = fileURLToPath(new URL('../../../ar-nav/tools/replay-diagnostics.mjs', import.meta.url));
    expect(JSON.parse(execFileSync(process.execPath, [cli, path], { encoding: 'utf8' }))).toEqual(replay);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  c.FplacesTrailDiagnostics.setEnabled(false); c.FplacesTrailDiagnostics.navigation({alongPathMeters:20});
  expect(JSON.parse(c.FplacesTrailDiagnostics.export()).records).toHaveLength(0);
});
it('retains synchronization rejection reasons when replaying diagnostic evidence',()=>{
 const {c}=runtime();c.Date={now:()=>10000};
 for(const name of ['geo-math','route-geometry','spatial-contract','trail-diagnostics'])vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${name}.js`,import.meta.url),'utf8'),c);
 const evidence=qualifiedSpatialFixture(10000);
 c.__fplacesNavigator={route:evidence.route,spatial:evidence.spatial,_navigationSyncReason:'inconsistent-parent-snapshot'};
 c.FplacesTrailDiagnostics.setEnabled(true);c.FplacesTrailDiagnostics.navigation({alongPathMeters:0});
 const replay=c.FplacesTrailDiagnostics.replay(c.FplacesTrailDiagnostics.export());
 expect(replay[0].readiness.reason).toBe('camera-unavailable');
 c.FplacesCameraStart={isStarted:()=>true};c.__fplacesXrCamera={};c.__fplacesXrScene={};
 c.FplacesSpatialAlignment={isVisualTrackingStable:()=>true};c.FplacesTrailDiagnostics.navigation({alongPathMeters:0});
 const next=c.FplacesTrailDiagnostics.replay(c.FplacesTrailDiagnostics.export());expect(next[1].readiness.reason).toBe('navigation-sync');
});
