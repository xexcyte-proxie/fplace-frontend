import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
function fixture() {
  class Element {
    classes = new Set<string>(); attrs = new Map<string, string>(); dataset: Record<string, string> = {};
    writes = 0; innerHTML = ''; text = ''; hidden = false;
    focus = vi.fn(); events = new Map<string, () => void>();
    get textContent() { return this.text; }
    set textContent(value: string) { this.text = value; this.writes++; }
    getAttribute(name: string) { return this.attrs.get(name) ?? null; }
    setAttribute(name: string, value: string) { this.attrs.set(name, value); this.writes++; }
    addEventListener(name: string, callback: () => void) { this.events.set(name, callback); }
    querySelector() { return null; }
    classList = {
      contains: (name: string) => this.classes.has(name),
      add: (...names: string[]) => names.forEach(n => this.classes.add(n)),
      remove: (...names: string[]) => names.forEach(n => this.classes.delete(n)),
      toggle: (name: string, force?: boolean) => { const on = force ?? !this.classes.has(name); on ? this.classes.add(name) : this.classes.delete(name); return on; },
    };
  }
  const ids = ['live-nav', 'trip-footer', 'status', 'offPath', 'scan-overlay', 'arrival-card', 'arrival-dest', 'arrival-ok-btn',
    'turn-text', 'distance-bar', 'turn-icon', 'fplaces-calibrate-btn', 'lv-chrome', 'lv-back-btn', 'lv-map-btn', 'lv-end-nav-btn', 'lv-sheet-toggle',
    'tracking-mode-badge', 'tracking-mode-label', 'device-coaching', 'lv-announcement', 'floor-banner', 'floor-banner-text'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  elements['arrival-card'].classList.add('hidden'); elements['arrival-card'].setAttribute('aria-hidden', 'true');
  const body = new Element(); let message: (event: unknown) => void;
  let started = true;
  const c: any = { document: { getElementById: (id: string) => elements[id] ?? null, body },
    location: { origin: 'https://fplaces.test' }, parent: { postMessage: vi.fn() },
    FplacesCameraStart: { isStarted: () => started, isAwaiting: () => !started },
    addEventListener: (event: string, cb: any) => { if (event === 'message') message = cb; },
  };
  c.window = c; vm.createContext(c);
  for (const file of ['live-view-hud', 'lv-chrome']) vm.runInContext(readFileSync(new URL(`../../../ar-nav/js/${file}.js`, import.meta.url), 'utf8'), c);
  const nav = { route: { destinationName: 'Gate A', distanceMeters: 30 }, getLiveGuidance: () => ({}),
    getState: () => ({ arrived: false, destinationName: 'Gate A' }) };
  const update = (arrived: boolean, destinationName = 'Gate A') => c.FplacesLiveViewHud.update({ arrived, destinationName, distanceRemainingMeters: arrived ? 0 : 10 }, nav);
  const presentation = (mode: string) => message!({ source: c.parent, origin: c.location.origin, data: { type: 'fplaces_presentation', mode } });
  return { c, body, elements, nav, update, presentation, camera: (value: boolean) => { started = value; } };
}
describe('confirmed arrival presentation', () => {
  it('shows a single full-screen dialog only for the confirmed arrival flag', () => {
    const h = fixture(); h.update(false); expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('true');
    h.update(true); expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('false');
    expect(h.body.classList.contains('lv-arrived')).toBe(true);
    expect(h.elements['arrival-dest'].textContent).toBe('Gate A'); expect(h.elements['arrival-ok-btn'].focus).toHaveBeenCalledOnce();
  });
  it('holds arrival across camera interruptions and ignores status chatter', () => {
    const h = fixture(); h.camera(false); h.update(true);
    h.c.FplacesLiveViewHud.setStatus('Tracking interrupted', true);
    expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('false');
    expect(h.elements['scan-overlay'].classList.contains('hidden')).toBe(true);
  });
  it('does not rebuild, refocus, rewrite destination or retrigger the modal on repeated completed updates', () => {
    const h = fixture(); h.update(true);
    const card = h.elements['arrival-card'], destination = h.elements['arrival-dest'];
    const writes = [card.writes, destination.writes];
    for (let i = 0; i < 100; i++) h.update(true);
    expect([card.writes, destination.writes]).toEqual(writes);
    expect(h.elements['arrival-ok-btn'].focus).toHaveBeenCalledOnce(); expect(card.innerHTML).toBe('');
  });
  it('switches modes without rendering the full-screen card inside minimized AR', () => {
    const h = fixture(); h.update(true); h.presentation('minimized');
    expect(h.body.classList.contains('lv-minimized')).toBe(true);
    expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('true');
    h.update(true); expect(h.elements['arrival-card'].classList.contains('hidden')).toBe(true);
    h.presentation('fullscreen'); expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('false');
    expect(h.elements['arrival-dest'].textContent).toBe('Gate A');
  });
  it('clears arrival on a new route/session and restores ordinary navigation', () => {
    const h = fixture(); h.update(true); h.presentation('minimized'); h.update(false, 'Gate B');
    expect(h.body.classList.contains('lv-arrived')).toBe(false);
    expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('true');
    expect(h.elements['live-nav'].classList.contains('hidden')).toBe(false);
    h.presentation('fullscreen'); expect(h.elements['arrival-card'].classList.contains('hidden')).toBe(true);
    h.c.FplacesLiveViewHud.update(null, null); expect(h.body.classList.contains('lv-arrived')).toBe(false);
  });
  it('keeps the existing Done navigation action and inserts destination text safely', () => {
    const h = fixture(); h.update(true, '<img src=x>');
    expect(h.elements['arrival-dest'].textContent).toBe('<img src=x>'); expect(h.elements['arrival-dest'].innerHTML).toBe('');
    h.elements['arrival-ok-btn'].events.get('click')!();
    expect(h.c.parent.postMessage).toHaveBeenCalledWith({ type: 'fplaces_ar_arrived_done' }, h.c.location.origin);
  });
});

it('requests Align route whenever the visible card is requesting alignment, and clears it afterward', () => {
  const h = fixture();
  const setFindingDirection = vi.fn();
  h.c.FplacesSpatialAlignment = { setFindingDirection };
  h.nav.getLiveGuidance = () => ({ requiresAlignment: true, primary: { label: 'Align the route', symbol: 'explore' } });
  h.update(false); expect(setFindingDirection).toHaveBeenLastCalledWith(true);
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Head straight', symbol: 'straight' } });
  h.update(false); expect(setFindingDirection).toHaveBeenLastCalledWith(false);
  h.update(true); expect(setFindingDirection).toHaveBeenLastCalledWith(false);
  h.camera(false); h.update(false); expect(setFindingDirection).toHaveBeenLastCalledWith(false);
});

it('uses one stable red instruction card for alignment and restores its normal theme', () => {
  const h = fixture();
  const setFindingDirection = vi.fn();
  h.c.FplacesSpatialAlignment = { setFindingDirection, needsControl: true };
  h.c.FplacesArReadiness = {get:()=>({reason:h.c.FplacesSpatialAlignment.needsControl?'registration-required':null,canCalibrate:true,canShowWorldGuidance:!h.c.FplacesSpatialAlignment.needsControl,canGiveNavigationInstruction:!h.c.FplacesSpatialAlignment.needsControl})};
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Head straight', symbol: 'straight' } });
  h.update(false);
  const card = h.elements['live-nav'], title = h.elements['turn-text'], detail = h.elements['distance-bar'];
  expect(title.textContent).toBe('Align the route');
  expect(card.classList.contains('lv-instruction-card--alignment')).toBe(true);
  expect(card.classList.contains('hidden')).toBe(false);
  expect(h.elements['status'].classList.contains('hidden')).toBe(true);
  const writes = [title.writes, detail.writes, h.elements['turn-icon'].innerHTML];
  setFindingDirection.mockClear();
  for (let i = 0; i < 100; i++) h.update(false);
  expect([title.writes, detail.writes, h.elements['turn-icon'].innerHTML]).toEqual(writes);
  expect(setFindingDirection.mock.calls.every(([visible]) => visible === true)).toBe(true);
  h.c.FplacesSpatialAlignment.needsControl = false;
  h.update(false);
  expect(title.textContent).toBe('Head straight');
  expect(card.classList.contains('lv-instruction-card--alignment')).toBe(false);
  expect(setFindingDirection).toHaveBeenLastCalledWith(false);
});

describe('alignment feedback visibility', () => {
  it('keeps blocked and successful click feedback visible through navigation updates', () => {
    const h = fixture(); h.update(false);
    for (const isError of [true, false]) {
      const message = isError ? 'Compass heading unavailable.' : 'Route aligned.';
      h.c.FplacesLiveViewHud.showAlignmentFeedback(message, isError);
      h.update(false); h.update(false);
      expect(h.elements.status.textContent).toBe(message);
      expect(h.elements.status.classList.contains('hidden')).toBe(true);
      expect(h.elements['distance-bar'].textContent).toBe(message);
      expect(h.elements['lv-announcement'].textContent).toContain(message);
    }
    h.update(true);
    expect(h.elements.status.classList.contains('hidden')).toBe(true);
  });
});

describe('alignment request loader guidance', () => {
  it('keeps waiting guidance visible through updates without asking for another tap', () => {
    const h = fixture(); h.update(false);
    h.c.FplacesAlignmentRequest = { pending: true, message: 'Steadying the arrows. Hold your phone still.' };
    h.c.FplacesLiveViewHud.showAlignmentFeedback('Old failure', true);
    h.update(false); h.update(false);
    expect(h.elements.status.classList.contains('hidden')).toBe(true);
    expect(h.elements['lv-announcement'].textContent).toContain(h.c.FplacesAlignmentRequest.message);
    expect(h.elements['distance-bar'].textContent).toBe(h.c.FplacesAlignmentRequest.message);
    h.c.FplacesAlignmentRequest.pending = false;
    h.c.FplacesLiveViewHud.showAlignmentFeedback('Route aligned.', false); h.update(false);
    expect(h.elements.status.textContent).toBe('Route aligned.');
  });
});

it('shows acquisition and arrow placement before declaring AR active', () => {
  const h = fixture();
  h.nav.getLiveGuidance = () => ({ acquiring: true, uncertain: true,
    primary: { label: 'Finding your location', symbol: 'explore' } });
  h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Finding your location');
  expect(h.elements['tracking-mode-label'].textContent).toBe('Finding location…');
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Head straight', symbol: 'straight' } });
  h.c.FplacesSpatialAlignment = { isVisualTrackingStable: () => false };
  h.update(false); expect(h.elements['tracking-mode-label'].textContent).toBe('Starting AR…');
  h.c.FplacesSpatialAlignment.isVisualTrackingStable = () => true;
  h.c.FplacesAnchorEngine = { isCalibrated: false };
  h.update(false); expect(h.elements['tracking-mode-label'].textContent).toBe('Placing arrows…');
  h.c.FplacesAnchorEngine.isCalibrated = true;
  h.update(false); expect(h.elements['tracking-mode-label'].textContent).toBe('Camera active');
});

it('shows route readiness at launch while the first position updates', () => {
  const h = fixture();
  h.nav.getLiveGuidance = () => ({ initializing: true, routeReady: true, acquiring: true, uncertain: true,
    primary: { label: 'Route ready', symbol: 'explore' }, distanceLabel: 'Updating your location…' });
  h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Route ready');
  expect(h.elements['distance-bar'].textContent).toBe('Updating your location…');
  expect(h.elements['tracking-mode-label'].textContent).toBe('Camera active');
});


it('keeps device coaching secondary and announces maneuver changes once', () => {
  const h = fixture();
  h.c.FplacesArReadiness = { get: () => ({ canShowWorldGuidance: true, canCalibrate: true, reason: null }) };
  let distance = 8, prompt = 'Point your phone left toward the path';
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Continue straight', symbol: 'straight' },
    distanceLabel: `Continue for ${distance} m`, alignmentPrompt: prompt });
  h.update(false);
  expect(h.elements['device-coaching'].textContent).toBe(prompt);
  const writes = h.elements['lv-announcement'].writes;
  distance = 7; prompt = 'Point your phone right toward the path'; h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Continue straight');
  expect(h.elements['distance-bar'].textContent).toBe('Continue for 7 m');
  expect(h.elements['device-coaching'].textContent).toBe(prompt);
  expect(h.elements['lv-announcement'].writes).toBe(writes);
  h.elements['lv-end-nav-btn'].events.get('click')!();
  expect(h.c.parent.postMessage).toHaveBeenLastCalledWith({ type: 'fplaces_ar_end' }, h.c.location.origin);
});

it('hides unmeasured floor claims and parks from an owned close message', () => {
  const h = fixture(); h.c.FplacesArReadiness = {get:()=>({localizationQualified:false,canShowWorldGuidance:false})};
  h.c.FplacesLiveViewHud.update({arrived:false,floorChangeMessage:'Now on B',floorLabel:'Floor B',venuePositionActive:true},h.nav);
  expect(h.elements['floor-banner'].classList.contains('hidden')).toBe(true);
  h.c.__fplacesParkLiveView = vi.fn(); h.presentation('closed');
  expect(h.c.__fplacesParkLiveView).toHaveBeenCalledOnce();
});

it('puts alignment feedback into the existing instruction card without a competing overlay', () => {
  const h = fixture(); h.nav.getState = () => ({arrived:false,destinationName:'Gate A'});
  h.c.__fplacesNavigator = h.nav; h.update(false);
  h.c.FplacesLiveViewHud.showAlignmentFeedback('Alignment estimated',false);
  expect(h.elements['status'].classList.contains('hidden')).toBe(true);
  expect(h.elements['distance-bar'].textContent).toBe('Alignment estimated');
  expect(h.elements['lv-announcement'].textContent).toContain('Alignment estimated');
});

it.each([
 ['heading-reference','Finding your direction','Heading needed'],
 ['heading-stale','Heading uncertain','Heading needed'],
 ['heading-north-reference','Heading reference unavailable','Heading needed'],
 ['position-accuracy','Position uncertain','Location needed'],
 ['position-unavailable','Position uncertain','Location needed'],
 ['position-stale','Position uncertain','Location needed'],
 ['heading-axis','Camera heading unavailable','Heading needed'],
 ['heading-accuracy','Heading uncertain','Heading needed'],
 ['floor-unqualified','Verify your floor','Map guidance available'],
 ['position-contract','Synchronizing navigation','Map guidance available'],
 ['camera-unavailable','Start the camera','Camera needed'],
 ['engine-unavailable','Camera preview only','Camera active'],
 ['route-unavailable','Synchronizing navigation','Map guidance available'],
 ['session-error','Live View unavailable','Live View unavailable'],
 ['off-route','Check the route on the map','Map guidance available'],
 ['tracking-unavailable','Finding your surroundings','Finding surroundings…'],
 ['registration-required','Align the route','Alignment needed'],
 ['navigation-sync','Synchronizing navigation','Map guidance available'],
 ['localization-unqualified','AR location not verified','Map guidance available'],
])('renders the actual %s prerequisite rather than a legacy face-route banner', (reason,label,badge)=>{
 const h=fixture();vm.runInContext(readFileSync(new URL('../../../ar-nav/js/spatial-contract.js',import.meta.url),'utf8'),h.c);
 h.c.FplacesArReadiness={get:()=>({reason,message:'Evidence-specific detail',canCalibrate:reason==='registration-required',canShowWorldGuidance:false,canGiveNavigationInstruction:false})};
 h.nav.getLiveGuidance=()=>({primary:{label:'Face the route',symbol:'explore'},distanceLabel:'Face this way',uncertain:true});
 h.update(false);
 expect(h.elements['turn-text'].textContent).toBe(label);expect(h.elements['tracking-mode-label'].textContent).toBe(badge);
 expect(h.elements['live-nav'].classList.contains('lv-instruction-card--alignment')).toBe(reason==='registration-required');
 expect(h.elements['distance-bar'].textContent).not.toBe('Face this way');
});
it('labels experimental rendering persistently and rejects stale startup callbacks claiming AR active',()=>{
 const h=fixture();
 const readiness={reason:'localization-unqualified',canShowWorldGuidance:false,canGiveNavigationInstruction:false};
 const presentation={mode:'experimental',canRender:true,group:'experimental',readiness,trackingLabel:'Experimental GPS-AR',label:'Experimental GPS-AR',message:'GPS, floor and facing alignment are unverified. Follow the map.'};
 h.c.FplacesArReadiness={get:()=>readiness,presentation:()=>presentation};
 h.nav.getLiveGuidance=()=>({primary:{label:'Position uncertain',symbol:'explore'},uncertain:true});
 h.update(false);h.c.FplacesLiveViewHud.setTrackingMode('slam','AR active');
 expect(h.elements['tracking-mode-label'].textContent).toBe('Experimental GPS-AR');
 expect(h.elements['tracking-mode-badge'].className).toContain('loading');
 expect(h.elements['turn-text'].textContent).toBe('Experimental GPS-AR');
 expect(h.elements['distance-bar'].textContent).toContain('unverified');
});
it('uses the final draw presentation for the badge and banner even if another caller has stale state',()=>{
 const h=fixture();vm.runInContext(readFileSync(new URL('../../../ar-nav/js/spatial-contract.js',import.meta.url),'utf8'),h.c);
 h.c.FplacesArReadiness={get:()=>({canShowWorldGuidance:true,canGiveNavigationInstruction:true})};
 const readiness={reason:'position-stale',message:'Location is out of date.',canShowWorldGuidance:false,canGiveNavigationInstruction:false};
 const presentation={...h.c.FplacesSpatialContract.guidanceState(readiness),readiness,mode:'hidden',canRender:false};
 h.c.FplacesLiveViewHud.update({arrived:false},h.nav,presentation);
 expect(h.elements['turn-text'].textContent).toBe('Position uncertain');
 expect(h.elements['tracking-mode-label'].textContent).toBe('Location needed');
});
it('preserves the parent GPS arrival-confirmation question while spatial localization remains unqualified',()=>{
 const h=fixture();vm.runInContext(readFileSync(new URL('../../../ar-nav/js/spatial-contract.js',import.meta.url),'utf8'),h.c);
 h.c.FplacesArReadiness={get:()=>({reason:'localization-unqualified',canGiveNavigationInstruction:false,canShowWorldGuidance:false,canCalibrate:false})};
 h.nav.getLiveGuidance=()=>({primary:{label:'Check arrival on the map',symbol:'flag'},arrivalCandidate:true,uncertain:true,distanceLabel:'Confirm on the map if you are at the destination.'});
 h.update(false);expect(h.elements['turn-text'].textContent).toBe('Check arrival on the map');
 expect(h.elements['arrival-card'].getAttribute('aria-hidden')).toBe('true');
});
