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
    for (const fn of handlers.get(kind) || []) {
      try { fn(payload, envelope); } catch (error) { log('error', `${kind} handler threw`, { error: String(error) }); }
    }
  }

  function valid(envelope) {
    return envelope && typeof envelope === 'object' && envelope.v === 1 && KINDS.includes(envelope.kind) &&
      typeof envelope.seq === 'number' && Number.isFinite(envelope.seq);
  }

  function receive(envelope) {
    if (!valid(envelope)) { stats.dropped.invalid++; return; }
    if (envelope.sessionId !== sessionId) { stats.dropped.otherSession++; return; }
    if (envelope.seq <= lastSeq) { stats.dropped.stale++; return; }
    lastSeq = envelope.seq;
    stats.received++;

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
    } catch (_) { /* parent unavailable */ }
    if (helloAttempts >= HELLO_MAX_ATTEMPTS) stopHello();
  }

  function onWindowMessage(event) {
    if (event.source !== window.parent || event.origin !== parentOrigin()) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'fplaces_ar_connect_refused') {
      refused = data.reason || 'refused';
      stopHello();
      log('error', 'Parent refused the AR channel', { reason: refused, parentProtocol: data.protocol });
      window.FplacesLiveViewHud?.setStatus?.('This AR view is out of date. Close it and reopen AR.', true);
      return;
    }
    if (data.type !== 'fplaces_ar_connect' || data.protocol !== 1 || !event.ports?.[0]) return;
    try { port?.close(); } catch (_) { /* already closed */ }
    port = event.ports[0];
    sessionId = data.sessionId;
    lastSeq = 0;
    current = { routeId: null, routeVersion: null };
    pending = {};
    port.onmessage = (message) => receive(message.data);
    port.start?.();
    stopHello();
    port.postMessage({ v: 1, kind: 'ready', sessionId, seq: 1, sentAt: Date.now(), routeId: null, routeVersion: null,
      payload: { protocols: PROTOCOLS } });
    log('log', 'Connected to parent', { sessionId });
  }

  window.addEventListener('message', onWindowMessage);

  window.FplacesArChannel = Object.freeze({
    PROTOCOLS,
    on(kind, fn) {
      if (!handlers.has(kind)) throw new Error(`Unknown channel kind: ${kind}`);
      handlers.get(kind).add(fn);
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

  // Say hello only after every deferred script (and its handlers) has run, so the
  // snapshot sent on `ready` always has someone to receive it.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
