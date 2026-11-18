/** Session-owned cancellation and explicit lifecycle. Loaded before runtime producers. */
(function () {
  const states = ['inactive','permission-required','initializing-camera','initializing-tracking','acquiring-position',
    'awaiting-registration','ready','navigating','degraded','recovering','arrived','ended','error'];
  const edges = {
    inactive: ['permission-required','initializing-camera'], 'permission-required': ['initializing-camera'],
    'initializing-camera': ['permission-required','initializing-tracking'],
    'initializing-tracking': ['acquiring-position','awaiting-registration','ready','degraded','recovering'],
    'acquiring-position': ['awaiting-registration','ready','degraded','recovering'],
    'awaiting-registration': ['ready','acquiring-position','degraded','recovering'],
    ready: ['navigating','degraded','recovering','arrived'], navigating: ['degraded','recovering','arrived'],
    degraded: ['recovering','acquiring-position','awaiting-registration','ready','arrived'],
    recovering: ['permission-required','initializing-camera','initializing-tracking','acquiring-position','awaiting-registration','ready','degraded'],
    arrived: [], ended: [], error: [],
  };
  let generation = 0, state = 'inactive', sessionId = null, routeId = null, routeVersion = null;
  const timers = new Set(), retired = new Set();
  function cancel() { generation++; for (const timer of timers) clearTimeout(timer); timers.clear(); }
  function transition(next, reason = '') {
    if (!states.includes(next) || (next !== state && !['inactive','ended','error'].includes(next) &&
        !(next === 'arrived' && !['inactive','ended','error'].includes(state)) && !edges[state].includes(next))) return false;
    if (next === state) return true;
    const previous = state; state = next;
    window.FplacesTrailDiagnostics?.record?.('session-transition', { previous, state, reason, sessionId, routeId, routeVersion });
    return true;
  }
  function token() { const captured = generation; return () => captured === generation; }
  function schedule(callback, delay) {
    const valid = token();
    const timer = setTimeout(() => { timers.delete(timer); if (valid()) callback(); }, delay);
    timers.add(timer); return timer;
  }
  window.FplacesArSession = {
    states, token, schedule, transition,
    get state() { return state; }, get sessionId() { return sessionId; },
    activate(id, route) {
      if (!id || retired.has(id)) return false;
      if (id !== sessionId) {
        if (sessionId) retired.add(sessionId);
        cancel(); sessionId = id; state = 'inactive';
      }
      routeId = route?.routeId ?? routeId; routeVersion = route?.routeVersion ?? routeVersion;
      if (state === 'inactive') transition('permission-required');
      return true;
    },
    envelope() { return { protocolVersion: 2, sessionId, routeId, routeVersion }; },
    accepts(data) { return !sessionId || (data?.sessionId === sessionId &&
      (!data.routeId || data.routeId === routeId) && (data.routeVersion == null || data.routeVersion === routeVersion)); },
    park() { cancel(); if (state !== 'ended') transition('inactive', 'park'); },
    end() { cancel(); if (sessionId) retired.add(sessionId); transition('ended', 'end'); sessionId = null; },
    fail(reason) { cancel(); transition('error', reason); },
    update(readiness) {
      if (['inactive','ended','error','arrived'].includes(state)) return;
      if (readiness.arrivalPresentation) { transition('arrived', 'parent-complete'); return; }
      if (['permission-required','initializing-camera'].includes(state)) return;
      const next = readiness.arrivalPresentation ? 'arrived' : readiness.canShowWorldGuidance ? (state === 'ready' || state === 'navigating' ? 'navigating' : 'ready')
        : readiness.reason === 'tracking-unavailable' ? 'degraded' : !readiness.localizationQualified ? 'acquiring-position' : 'awaiting-registration';
      transition(next, readiness.reason || 'qualified');
    },
    snapshot() { return { generation, state, sessionId, routeId, routeVersion, pendingTimers: timers.size }; },
  };
})();
