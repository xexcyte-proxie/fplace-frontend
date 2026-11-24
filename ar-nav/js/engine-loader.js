/**
 * AR engine loader: the only place that knows which engine we run, where it is
 * served from and its integrity hashes. Everything else talks to window.XR8 /
 * window.XRExtras once loaded (a runtime facade over those follows in a later phase).
 *
 * Self-hosted, pinned, unmodified copies; see ar-nav/vendor.json and
 * mappedin-pwa/scripts/ar-vendor.mjs. Upgrading the engine = bump the npm pin,
 * regenerate vendor.json, and update the versions and hashes below (a test checks they agree).
 *
 * This product includes the XR Engine software developed by Niantic Spatial, Inc.
 * Licence: ./vendor/8thwall-engine-1.0.0/LICENSE (binary-only; must not be modified).
 * XRExtras is MIT-licensed: ./vendor/8thwall-xrextras-1.0.0/LICENSE
 */
(function () {
  const ENGINE = Object.freeze({
    id: '8thwall-engine-binary',
    version: '1.0.0',
    licenseUrl: './vendor/8thwall-engine-1.0.0/LICENSE',
    scripts: Object.freeze([
      Object.freeze({
        key: 'three',
        // Not part of the engine; still on the CDN at an exact version (follow-up: self-host).
        src: 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js',
        crossOrigin: 'anonymous',
      }),
      Object.freeze({
        key: 'xrextras',
        src: './vendor/8thwall-xrextras-1.0.0/xrextras.js',
        integrity: 'sha384-FBP0ovMkbkCCSsc8IUC82onTsdqDZp9bDMSe37690NZnCXlfWk+hlupzHH7AsBVA',
      }),
      Object.freeze({
        key: 'xr8',
        src: './vendor/8thwall-engine-1.0.0/xr.js',
        integrity: 'sha384-sH8AXfEATN+EQxSgGL852nRJGeh567wcA55RkkDGgi0cWoE5Zh0Mi8c2bxsLZuya',
        // The engine fetches xr-slam.js from its own directory; that file is
        // hash-verified at build time against vendor.json.
        preloadChunks: 'slam',
      }),
    ]),
  });

  let injected = false;

  function log(level, message, detail) {
    const dbg = window.FplacesArDebug;
    if (dbg?.[level]) dbg[level]('Engine', message, detail);
    else if (level === 'error') console.error('[Engine]', message, detail || '');
  }

  /** Inject THREE, XRExtras and the engine once. Safe to call repeatedly. */
  function inject(reason) {
    if (injected || document.querySelector('script[data-fplaces-xr="xr8"]')) {
      injected = true;
      return false;
    }
    injected = true;
    window.__fplacesXrScriptsInjected = true;
    for (const spec of ENGINE.scripts) {
      const script = document.createElement('script');
      script.src = spec.src;
      script.async = true;
      script.dataset.fplacesXr = spec.key;
      if (spec.integrity) script.integrity = spec.integrity;
      if (spec.crossOrigin) script.crossOrigin = spec.crossOrigin;
      if (spec.preloadChunks) script.dataset.preloadChunks = spec.preloadChunks;
      script.onload = () => {
        log('log', `${spec.key} loaded`, { src: spec.src, reason });
        window.FplacesSlamDiagnostics?.log?.('scripts', `${spec.key} loaded`, { src: spec.src });
      };
      script.onerror = () => {
        // An integrity mismatch also lands here: the browser refuses the file.
        log('error', `${spec.key} failed to load (network or integrity mismatch)`, { src: spec.src, reason });
        window.FplacesSlamDiagnostics?.log?.('scripts', `${spec.key} failed to load`, { src: spec.src });
      };
      document.head.appendChild(script);
    }
    log('log', 'Injected AR engine scripts', { engine: ENGINE.id, version: ENGINE.version, reason });
    return true;
  }

  window.FplacesEngineLoader = Object.freeze({
    engine: ENGINE,
    inject,
    get injected() { return injected; },
  });

  // Start downloading during HTML parse so SLAM chunks arrive early (previous inline loader behaviour).
  if (!window.__fplacesArDesktopBlocked && window.isSecureContext) inject('early');
})();
