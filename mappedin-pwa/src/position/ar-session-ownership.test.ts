import { afterEach, expect, it, vi } from 'vitest';
import { beginArSession, installArMessageBridge } from './bridge';
afterEach(() => vi.unstubAllGlobals());
it('owns controls by frame, origin, session and route, with distinct actions', () => {
  let receive!: (e: any) => void; const child = {};
  vi.stubGlobal('window', { location: { origin: 'https://fplaces.test', href: 'https://fplaces.test/' },
    addEventListener: (_: string, cb: typeof receive) => { receive = cb; } });
  vi.stubGlobal('document', { querySelector: () => ({ contentWindow: child, src: 'https://ar.fplaces.test/' }) });
  const host = { closeAr: vi.fn(), minimizeAr: vi.fn(), endArNavigation: vi.fn(), lockNavigationArrival: vi.fn() };
  installArMessageBridge(host as any); const identity = beginArSession({ routeId: 'r', routeVersion: 1 });
  const e = { origin: 'https://ar.fplaces.test', source: child, data: { ...identity, type: 'fplaces_ar_end' } };
  for (const invalid of [{ ...e, source: {} }, { ...e, origin: 'https://wrong.test' },
    { ...e, data: { ...e.data, sessionId: 'old' } }, { ...e, data: { ...e.data, routeId: 'old' } }]) receive(invalid);
  expect(host.endArNavigation).not.toHaveBeenCalled();
  receive(e); expect(host.endArNavigation).toHaveBeenCalledTimes(1);
  receive({ ...e, data: { ...e.data, type: 'fplaces_ar_back' } }); expect(host.closeAr).toHaveBeenCalledTimes(1);
  receive({ ...e, data: { ...e.data, type: 'fplaces_ar_minimize' } }); expect(host.minimizeAr).toHaveBeenCalledTimes(1);
  receive({ ...e, data: { ...e.data, type: 'fplaces_ar_arrived_done' } }); expect(host.endArNavigation).toHaveBeenCalledTimes(2);
});
it('treats AR start as a request and discards child supplied progress',()=>{
  let receive!:(event:any)=>void;const child={};
  vi.stubGlobal('window',{location:{origin:'https://fplaces.test'},addEventListener:(_:string,cb:typeof receive)=>{receive=cb;}});
  vi.stubGlobal('document',{querySelector:()=>({contentWindow:child})});
  const startRouteMovement=vi.fn();installArMessageBridge({startRouteMovement} as any);
  const identity=beginArSession({routeId:'r',routeVersion:1});
  receive({source:child,origin:'https://fplaces.test',data:{...identity,type:'fplaces_start_movement',alongPathMeters:999,resetProgress:true}});
  expect(startRouteMovement).toHaveBeenCalledExactlyOnceWith();
});
