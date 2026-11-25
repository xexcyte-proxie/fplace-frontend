import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
function fixture() {
  class Element {
    classes = new Set<string>(); attrs = new Map<string, string>(); dataset: Record<string, string> = {};
    writes = 0; innerHTML = ''; text = ''; hidden = false; inert = false;
    focus = vi.fn(); events = new Map<string, (event?: any) => unknown>();
    get textContent() { return this.text; }
    set textContent(value: string) { this.text = value; this.writes++; }
    getAttribute(name: string) { return this.attrs.get(name) ?? null; }
    setAttribute(name: string, value: string) { this.attrs.set(name, value); this.writes++; }
    addEventListener(name: string, callback: (event?: any) => unknown) { this.events.set(name, callback); }
    querySelector(_selector: string): Element | null { return null; }
    classList = {
      contains: (name: string) => this.classes.has(name),
      add: (...names: string[]) => names.forEach(n => this.classes.add(n)),
      remove: (...names: string[]) => names.forEach(n => this.classes.delete(n)),
      toggle: (name: string, force?: boolean) => { const on = force ?? !this.classes.has(name); on ? this.classes.add(name) : this.classes.delete(name); return on; },
    };
  }
  const ids = ['live-nav', 'trip-footer', 'status', 'offPath', 'scan-overlay', 'arrival-card', 'arrival-dest', 'arrival-ok-btn',
    'turn-text', 'distance-bar', 'turn-icon', 'fplaces-calibrate-btn', 'lv-chrome', 'lv-back-btn', 'lv-map-btn', 'lv-end-nav-btn', 'lv-sheet-toggle',
    'lv-sheet-chevron', 'lv-sheet-body', 'lv-bottom-sheet', 'lv-dest-row'];
  const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
  const html = readFileSync(new URL('../../../ar-nav/index.html', import.meta.url), 'utf8');
  elements['trip-footer'].classList.add(...html.match(/id="trip-footer" class="([^"]+)"/)![1].split(' '));
  elements['trip-footer'].querySelector = selector => elements[selector.slice(1)] ?? null;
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
  const nav = { route: { destinationName: 'Gate A', distanceMeters: 30 }, getLiveGuidance: () => ({}) };
  const update = (arrived: boolean, destinationName = 'Gate A') => c.FplacesLiveViewHud.update({ arrived, destinationName, distanceRemainingMeters: arrived ? 0 : 10 }, nav);
  const presentation = (mode: string) => message!({ origin: c.location.origin, data: { type: 'fplaces_presentation', mode } });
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

describe('AR bottom sheet controls', () => {
  const tap = (h: ReturnType<typeof fixture>, id: string) => {
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    h.elements[id].events.get('click')!(event);
    return event;
  };
  const expectCollapsed = (h: ReturnType<typeof fixture>, collapsed: boolean) => {
    expect(h.elements['trip-footer'].classList.contains('lv-bottom--collapsed')).toBe(collapsed);
    for (const id of ['lv-sheet-toggle', 'lv-sheet-chevron']) {
      expect(h.elements[id].getAttribute('aria-expanded')).toBe(String(!collapsed));
      expect(h.elements[id].getAttribute('aria-label')).toBe(collapsed ? 'Expand trip details' : 'Collapse trip details');
    }
    expect(h.elements['lv-sheet-body'].inert).toBe(collapsed);
    expect(h.elements['lv-sheet-body'].getAttribute('aria-hidden')).toBe(String(collapsed));
  };

  it('starts collapsed and expands and collapses from the chevron without bubbling into a second toggle', () => {
    const h = fixture(); h.update(false); expectCollapsed(h, true);
    const event = tap(h, 'lv-sheet-chevron'); expectCollapsed(h, false);
    expect(event.preventDefault).toHaveBeenCalledOnce(); expect(event.stopPropagation).toHaveBeenCalledOnce();
    tap(h, 'lv-sheet-chevron'); expectCollapsed(h, true);
    const html = readFileSync(new URL('../../../ar-nav/index.html', import.meta.url), 'utf8');
    expect(html).toMatch(/<button\b[^>]*id="lv-sheet-chevron"[^>]*aria-controls="lv-sheet-body"/);
  });

  it('keeps the grabber and chevron in sync across repeated taps and HUD updates', () => {
    const h = fixture();
    for (let i = 0; i < 12; i++) {
      tap(h, i % 2 ? 'lv-sheet-chevron' : 'lv-sheet-toggle');
      for (let j = 0; j < 10; j++) h.update(false);
      expectCollapsed(h, i % 2 === 1);
    }
  });

  it('retains swipe gestures and lets the destination row reopen the sheet', () => {
    const h = fixture(), sheet = h.elements['lv-bottom-sheet'];
    sheet.events.get('touchstart')!({ touches: [{ clientY: 100 }] });
    sheet.events.get('touchend')!({ changedTouches: [{ clientY: 180 }] });
    expectCollapsed(h, true);
    tap(h, 'lv-dest-row'); expectCollapsed(h, false);
    tap(h, 'lv-sheet-chevron'); expectCollapsed(h, true);
    sheet.events.get('touchstart')!({ touches: [{ clientY: 180 }] });
    sheet.events.get('touchend')!({ changedTouches: [{ clientY: 100 }] });
    expectCollapsed(h, false);
  });
});

it('shows the alignment card whenever the route needs aligning, and the step once aligned', () => {
  const h = fixture();
  h.c.FplacesSpatialAlignment = { needsControl: false, diagnosticSnapshot: () => ({}) };
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Align the route', symbol: 'explore' }, requiresAlignment: true,
    distanceLabel: 'Point your phone the way you will walk, then tap Align route' });
  h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Align the route');
  expect(h.elements['distance-bar'].textContent).toBe('Point your phone the way you will walk, then tap Align route');
  expect(h.elements['live-nav'].classList.contains('lv-instruction-card--alignment')).toBe(true);
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Turn left', symbol: 'turn_left' }, distanceLabel: 'In 11 m' });
  h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Turn left');
  expect(h.elements['distance-bar'].textContent).toBe('In 11 m');
  expect(h.elements['live-nav'].classList.contains('lv-instruction-card--alignment')).toBe(false);
});

it('marks the live facing instruction distinctly from route steps', () => {
  const h = fixture();
  h.c.FplacesSpatialAlignment = { needsControl: false, diagnosticSnapshot: () => ({}) };
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Turn to your left', symbol: 'turn_left' }, distanceLabel: 'to face the route', facing: 'left' });
  h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Turn to your left');
  expect(h.elements['live-nav'].classList.contains('lv-instruction-card--facing')).toBe(true);
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Turn left', symbol: 'turn_left' }, distanceLabel: 'In 11 m' });
  h.update(false);
  expect(h.elements['live-nav'].classList.contains('lv-instruction-card--facing')).toBe(false);
});

it('uses one stable red instruction card for alignment, explains why, and restores its normal theme', () => {
  const h = fixture();
  const gate: any = { needsControl: true, lastInvalidReason: 'Tracking limited.', diagnosticSnapshot: () => ({ arrowsMissing: false }) };
  h.c.FplacesSpatialAlignment = gate;
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Head straight', symbol: 'straight' } });
  h.update(false);
  const card = h.elements['live-nav'], title = h.elements['turn-text'], detail = h.elements['distance-bar'];
  expect(title.textContent).toBe('Align the route');
  expect(detail.textContent).toContain('AR tracking was interrupted');
  expect(card.classList.contains('lv-instruction-card--alignment')).toBe(true);
  expect(card.classList.contains('hidden')).toBe(false);
  expect(h.elements['status'].classList.contains('hidden')).toBe(true);
  const writes = [title.writes, detail.writes, h.elements['turn-icon'].innerHTML];
  for (let i = 0; i < 100; i++) h.update(false);
  expect([title.writes, detail.writes, h.elements['turn-icon'].innerHTML]).toEqual(writes);
  gate.lastInvalidReason = null; gate.diagnosticSnapshot = () => ({ arrowsMissing: true });
  h.update(false); expect(detail.textContent).toContain('Arrows not in view');
  gate.needsControl = false;
  h.update(false);
  expect(title.textContent).toBe('Head straight');
  expect(card.classList.contains('lv-instruction-card--alignment')).toBe(false);
});

it('shows "Recovering AR tracking" (no Align prompt) while the alignment is suspended', () => {
  const h = fixture();
  h.c.FplacesSpatialAlignment = { suspended: true, needsControl: false, diagnosticSnapshot: () => ({}) };
  h.nav.getLiveGuidance = () => ({ primary: { label: 'Turn left', symbol: 'turn_left' }, distanceLabel: 'in 6 m' });
  h.update(false);
  expect(h.elements['turn-text'].textContent).toBe('Recovering AR tracking');
  expect(h.elements['distance-bar'].textContent).toBe('Move your phone slowly. The arrows will come back.');
  expect(h.elements['live-nav'].classList.contains('lv-instruction-card--alignment')).toBe(false);
});
