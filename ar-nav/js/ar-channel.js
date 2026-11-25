/**
 * AR end of the versioned 2D → AR navigation channel (protocol v1).
 * See mappedin-pwa/src/position/ar-channel.ts for the full contract.
 *
 * 1. Post `fplaces_ar_hello` {protocols:[1]} to the parent (explicit origin; retried
 *    until connected).
 * 2. Accept `fplaces_ar_connect` only from the parent window at that origin; keep the
 *    transferred MessagePort and reply `ready`.
 * 3. For every envelope: check version and session, drop seq <= last seen, and hold
 *    guidance/progress for a route we have not received yet (latest of each kind only).
 *
 * Handlers register with FplacesArChannel.on(kind, fn). Nothing here interprets navigation.
 */
(function () {
  const PROTOCOLS = [1];
  const HELLO_RETRY_MS = 500;
  const HELLO_MAX_ATTEMPTS = 120; // one minute
  const KINDS = ['route', 'guidance', 'progress', 'reset'];

  let port = null;
  let sessionId = null;
  let lastSeq = 0;
  let current = { routeId: null, routeVersion: null };
  let pending = {};
  let helloTimer = null;
  let helloAttempts = 0;
  let refused = null;
  const handlers = new Map(KINDS.map((k) => [k, new Set()]));
  const stats = { received: 0, dropped: { stale: 0, invalid: 0, otherSession: 0, otherRoute: 0 }, held: 0 };

  function log(level, message, detail) {
    window.FplacesArDebug?.[level]?.('Channel', message, detail);
  }

  /** Always reaches the PWA LOG overlay (independent of arDebug). */
  function trace(message, detail) {
    try {
      window.FplacesArTelemetry?.post?.({ type: 'fplaces_ar_channel', message, detail: detail || {} });
    } catch (_) { /* diagnostics only */ }
  }
  const tracedKinds = new Set();
  // Newest message of each kind that arrived before any handler was registered.
  let unhandled = {};

  function parentOrigin() {
    const configured = window.FPLACES_AR_CONFIG?.pwaOrigin;
    if (configured) {
      try { return new URL(configured).origin; } catch (_) { /* fall through */ }
    }
    if (document.referrer) {
      try { return new URL(document.referrer).origin; } catch (_) { /* fall through */ }
    }
    return window.location.origin;
  }

  function sameRoute(envelope) {
    return envelope.routeId === current.routeId && envelope.routeVersion === current.routeVersion;
  }

  function dispatch(kind, payload, envelope) {
    const list = handlers.get(kind) || new Set();
    if (!list.size) {
      // Keep it for the handler that registers later (scripts may still be loading).
      if (kind === 'route' || kind === 'reset') unhandled = {};
      unhandled[kind] = { payload, envelope };
      trace('held until handler', { kind });
      return;
    }
    for (const fn of list) {
      try { fn(payload, envelope); } catch (error) {
        log('error', `${kind} handler threw`, { error: String(error) });
        trace('handler threw', { kind, error: String(error).slice(0, 200) });
      }
    }
  }

  function valid(envelope) {
    return envelope && typeof envelope === 'object' && envelope.v === 1 && KINDS.includes(envelope.kind) &&
      typeof envelope.seq === 'number' && Number.isFinite(envelope.seq);
  }

  function receive(envelope) {
    if (!valid(envelope)) { stats.dropped.invalid++; trace('dropped', { reason: 'invalid' }); return; }
    if (envelope.sessionId !== sessionId) { stats.dropped.otherSession++; trace('dropped', { reason: 'other-session', kind: envelope.kind }); return; }
    if (envelope.seq <= lastSeq) { stats.dropped.stale++; return; }
    lastSeq = envelope.seq;
    stats.received++;
    if (envelope.kind === 'route' || envelope.kind === 'reset' || !tracedKinds.has(envelope.kind)) {
      tracedKinds.add(envelope.kind);
      trace(`${envelope.kind} received`, { kind: envelope.kind, seq: envelope.seq, routeId: envelope.routeId, routeVersion: envelope.routeVersion });
    }

    if (envelope.kind === 'reset') {
      current = { routeId: null, routeVersion: null };
      pending = {};
      dispatch('reset', null, envelope);
      return;
    }
    if (envelope.kind === 'route') {
      current = { routeId: envelope.routeId, routeVersion: envelope.routeVersion };
      dispatch('route', envelope.payload, envelope);
      // Release anything held for this route, in kind order: guidance then progress.
      for (const kind of ['guidance', 'progress']) {
        const held = pending[kind];
        if (held && sameRoute(held)) dispatch(kind, held.payload, held);
      }
      pending = {};
      return;
    }
    if (!sameRoute(envelope)) {
      // Data for a route we have not received yet: keep only the newest of each kind.
      pending[envelope.kind] = envelope;
      stats.held++;
      return;
    }
    dispatch(envelope.kind, envelope.payload, envelope);
  }

  function stopHello() {
    if (helloTimer != null) window.clearInterval(helloTimer);
    helloTimer = null;
  }

  function sayHello() {
    if (window.parent === window) return;
    helloAttempts++;
    try {
      window.parent.postMessage({ type: 'fplaces_ar_hello', protocols: PROTOCOLS }, parentOrigin());
      if (helloAttempts === 1 || helloAttempts % 10 === 0) trace('hello sent', { attempt: helloAttempts, origin: parentOrigin() });
    } catch (error) {
      trace('hello failed', { attempt: helloAttempts, error: String(error).slice(0, 200) });
    }
    if (helloAttempts >= HELLO_MAX_ATTEMPTS) stopHello();
  }

  function onWindowMessage(event) {
    const data = event.data;
    const isChannelMessage = data && typeof data === 'object' &&
      (data.type === 'fplaces_ar_connect' || data.type === 'fplaces_ar_connect_refused');
    if (event.source !== window.parent || event.origin !== parentOrigin()) {
      if (isChannelMessage) trace('connect ignored', { reason: event.source !== window.parent ? 'not-from-parent' : 'origin-mismatch',
        origin: event.origin, expectedOrigin: parentOrigin() });
      return;
    }
    if (!data || typeof data !== 'object') return;
    if (data.type === 'fplaces_ar_connect_refused') {
      refused = data.reason || 'refused';
      trace('connect refused', { reason: refused, protocol: data.protocol });
      stopHello();
      log('error', 'Parent refused the AR channel', { reason: refused, parentProtocol: data.protocol });
      window.FplacesLiveViewHud?.setStatus?.('This AR view is out of date. Close it and reopen AR.', true);
      return;
    }
    if (data.type !== 'fplaces_ar_connect') return;
    if (data.protocol !== 1 || !event.ports?.[0]) {
      trace('connect ignored', { reason: data.protocol !== 1 ? 'protocol' : 'no-port', protocol: data.protocol });
      return;
    }
    try { port?.close(); } catch (_) { /* already closed */ }
    port = event.ports[0];
    sessionId = data.sessionId;
    lastSeq = 0;
    outSeq = 1; lastPoseAt = 0; lastPoseAligned = null;
    current = { routeId: null, routeVersion: null };
    pending = {};
    port.onmessage = (message) => receive(message.data);
    port.start?.();
    stopHello();
    port.postMessage({ v: 1, kind: 'ready', sessionId, seq: 1, sentAt: Date.now(), routeId: null, routeVersion: null,
      payload: { protocols: PROTOCOLS } });
    log('log', 'Connected to parent', { sessionId });
    trace('ready sent', { sessionId, attempt: helloAttempts });
  }

  window.addEventListener('message', onWindowMessage);

  let outSeq = 1; // `ready` used 1
  let lastPoseAt = 0;
  let lastPoseAligned = null;
  /**
   * AR -> parent: the aligned camera heading (same frame as the AR arrows), so the 2D
   * map's heading cone agrees with AR. Sent at most 10/s; an `aligned: false` pose is
   * sent once when alignment is lost so the parent releases the cone immediately.
   */
  function sendPose(pose) {
    if (!port || !sessionId) return false;
    const aligned = !!pose?.aligned && Number.isFinite(pose?.headingDeg);
    const now = Date.now();
    if (aligned ? now - lastPoseAt < 100 : lastPoseAligned === false) return false;
    lastPoseAt = now; lastPoseAligned = aligned;
    try {
      port.postMessage({ v: 1, kind: 'pose', sessionId, seq: ++outSeq, sentAt: now, routeId: current.routeId,
        routeVersion: current.routeVersion, payload: { aligned, headingDeg: aligned ? pose.headingDeg : null } });
      return true;
    } catch (_) {
      return false;
    }
  }

  window.FplacesArChannel = Object.freeze({
    PROTOCOLS,
    sendPose,
    on(kind, fn) {
      if (!handlers.has(kind)) throw new Error(`Unknown channel kind: ${kind}`);
      handlers.get(kind).add(fn);
      const held = unhandled[kind];
      if (held) {
        delete unhandled[kind];
        try { fn(held.payload, held.envelope); } catch (error) { trace('handler threw', { kind, error: String(error).slice(0, 200) }); }
      }
      return () => handlers.get(kind).delete(fn);
    },
    get connected() { return port != null; },
    get sessionId() { return sessionId; },
    get refused() { return refused; },
    get stats() { return JSON.parse(JSON.stringify({ ...stats, lastSeq, helloAttempts, current })); },
    /** Test seam: handle one envelope as if it arrived on the port. */
    _receive: receive,
  });

  function start() {
    if (window.parent === window || helloTimer != null || port) return;
    sayHello();
    helloTimer = window.setInterval(() => { if (!port) sayHello(); else stopHello(); }, HELLO_RETRY_MS);
  }

  // Say hello only after every deferred script (and its handlers) has run. Deferred
  // scripts execute while readyState is already 'interactive', so wait for
  // DOMContentLoaded unless the document has fully loaded ('load' is a backstop).
  if (document.readyState === 'complete') start();
  else {
    document.addEventListener('DOMContentLoaded', start, { once: true });
    window.addEventListener('load', start, { once: true });
  }
})();
