import { readFileSync } from 'node:fs';
import vm from 'node:vm';
if (!process.argv[2]) throw new Error('Usage: node ar-nav/tools/replay-diagnostics.mjs capture.json');
const context = vm.createContext({ URLSearchParams, performance, Date, window: {} });
for (const name of ['geo-math','route-geometry','spatial-contract','trail-diagnostics']) {
  vm.runInContext(readFileSync(new URL(`../js/${name}.js`, import.meta.url),'utf8'), context);
  // The pure contract targets globalThis; classic runtime uses window === globalThis.
  if (name === 'spatial-contract') context.window.FplacesSpatialContract = context.FplacesSpatialContract;
}
const capture = readFileSync(process.argv[2], 'utf8');
console.log(JSON.stringify(context.window.FplacesTrailDiagnostics.replay(capture), null, 2));
