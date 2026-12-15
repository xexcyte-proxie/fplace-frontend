/**
 * Person and obstacle occlusion (experimental, off by default).
 *
 * A worker finds people and common obstacles (chairs, tables, sofas, plants,
 * screens, bikes, cars, pets) in a small copy of the camera frame. The mask is
 * drawn as an invisible full-screen layer that writes the nearest depth, so trail
 * and turn arrows (depthTest on) are not drawn where a person is.
 *
 * Why a 2D mask is enough here: arrows lie flat on the floor. A floor point
 * nearer than a standing person projects below that person's feet on screen,
 * so the mask only covers arrows that really are behind the person.
 *
 * Turn on: FPLACES_AR_CONFIG.personOcclusion = 'on' | 'debug' (config.js reads
 * ?occlusion=1|debug|0 and localStorage). 'debug' tints the mask magenta and
 * shows timing so it can be checked on a phone.
 */
(function () {
  const OCCLUDER_NAME = 'fplaces-person-occluder';
  const WORKER_URL = './js/person-occlusion-worker.mjs?v=20261208-model-cache-v1';
  /** Stop errors from a broken device repeating forever. */
  const MAX_FRAME_ERRORS = 3;

  const stats = {
    status: 'off', // off | loading | running | failed
    delegate: null,
    error: null,
    inferMs: 0,
    roundTripMs: 0,
    masksPerSecond: 0,
    coverage: 0,
    classes: [],
    seen: [],
    ignored: false,
  };

  let worker = null;
  let workerReady = false;
  let busy = false;
  let lastSentAt = 0;
  let sentAt = 0;
  let lastMaskAt = 0;
  let maskTimes = [];
  let frameErrors = 0;
  let occluder = null;
  let maskTexture = null;
  let maskSize = { width: 0, height: 0 };
  let renderer = null;
  let THREE_ = null;
  let label = null;

  function cfg() {
    return window.FPLACES_AR_CONFIG || {};
  }

  function mode() {
    const value = cfg().personOcclusion;
    if (value === 'debug') return 'debug';
    return value === 'on' || value === true ? 'on' : 'off';
  }

  function supported() {
    return typeof Worker !== 'undefined' && typeof ImageData !== 'undefined';
  }

  function enabled() {
    return mode() !== 'off' && supported() && stats.status !== 'failed';
  }

  function log(message, data) {
    window.FplacesArDebug?.log?.('Occlusion', message, data);
  }

  function now() {
    return performance.now();
  }

  /**
   * Fraction of the mask that is visible on screen in each axis. The camera
   * feed fills the screen like CSS object-fit: cover, so the longer side of the
   * camera frame is cropped.
   */
  function coverScale(viewWidth, viewHeight, maskWidth, maskHeight) {
    if (!viewWidth || !viewHeight || !maskWidth || !maskHeight) return { x: 1, y: 1 };
    const view = viewWidth / viewHeight;
    const mask = maskWidth / maskHeight;
    return mask > view ? { x: view / mask, y: 1 } : { x: 1, y: mask / view };
  }

  function fail(message) {
    stats.status = 'failed';
    stats.error = message;
    window.FplacesArDebug?.warn?.('Occlusion', 'Person occlusion turned off', { message });
    try { worker?.terminate(); } catch { /* already gone */ }
    worker = null;
    workerReady = false;
    if (occluder) occluder.visible = false;
    renderLabel();
  }

  function startWorker() {
    if (worker || !enabled()) return;
    stats.status = 'loading';
    renderLabel();
    try {
      worker = new Worker(new URL(WORKER_URL, document.baseURI), { type: 'module' });
    } catch (error) {
      fail(String(error?.message || error));
      return;
    }
    worker.onerror = (event) => fail(event?.message || 'Worker failed to load');
    worker.onmessage = (event) => onWorkerMessage(event.data || {});
    worker.postMessage({
      type: 'init',
      dilatePx: cfg().personOcclusionDilatePx ?? 2,
      erodePx: cfg().personOcclusionErodePx ?? 0,
      minAreaPx: cfg().personOcclusionMinAreaPx ?? 60,
      classes: cfg().personOcclusionClasses ?? ['person'],
    });
  }

  function onWorkerMessage(message) {
    if (message.type === 'ready') {
      workerReady = true;
      stats.status = 'running';
      stats.delegate = message.delegate;
      stats.classes = message.classes || [];
      // warn level: milestone must survive the telemetry log budget.
      window.FplacesArDebug?.warn?.('Occlusion', 'Obstacle segmenter ready', { delegate: message.delegate, classes: stats.classes });
      renderLabel();
      return;
    }
    if (message.type === 'error') {
      busy = false;
      if (!workerReady || ++frameErrors >= MAX_FRAME_ERRORS) fail(message.message);
      return;
    }
    if (message.type === 'mask') {
      busy = false;
      frameErrors = 0;
      const at = now();
      stats.inferMs = message.inferMs;
      stats.roundTripMs = at - sentAt;
      stats.coverage = message.coverage;
      stats.seen = message.classes || [];
      maskTimes = maskTimes.filter(t => at - t < 1000);
      maskTimes.push(at);
      stats.masksPerSecond = maskTimes.length;
      lastMaskAt = at;
      // A mask covering most of the view is almost always a misreading (a plain
      // wall labelled as an object). Losing every arrow is worse than drawing
      // arrows over something, so ignore it.
      stats.ignored = message.coverage > (cfg().personOcclusionMaxCoverage ?? 0.6);
      applyMask(stats.ignored ? new Uint8Array(message.width * message.height) : new Uint8Array(message.mask), message.width, message.height);
      renderLabel();
    }
  }

  /** Called from the XR pipeline with the latest small camera frame. */
  function offerFrame(pixelArray) {
    if (!enabled()) return;
    startWorker();
    if (!workerReady || busy || document.hidden) return;
    const t = now();
    if (t - lastSentAt < (cfg().personOcclusionIntervalMs ?? 120)) return;
    const { rows, cols, rowBytes, pixels } = pixelArray || {};
    if (!pixels || !rows || !cols || rowBytes !== cols * 4) return;
    // Copy: the engine owns its buffer.
    const copy = new Uint8Array(pixels.subarray(0, rows * rowBytes));
    busy = true;
    lastSentAt = t;
    sentAt = t;
    worker.postMessage({ type: 'frame', width: cols, height: rows, pixels: copy.buffer }, [copy.buffer]);
  }

  function ensureTexture(width, height) {
    if (maskTexture && maskSize.width === width && maskSize.height === height) return maskTexture;
    maskTexture?.dispose?.();
    const T = THREE_;
    const webgl2 = renderer?.capabilities?.isWebGL2 !== false;
    maskTexture = new T.DataTexture(new Uint8Array(width * height), width, height, webgl2 ? T.RedFormat : T.LuminanceFormat, T.UnsignedByteType);
    maskTexture.unpackAlignment = 1;
    maskTexture.minFilter = T.LinearFilter;
    maskTexture.magFilter = T.LinearFilter;
    maskTexture.generateMipmaps = false;
    maskSize = { width, height };
    if (occluder) occluder.material.uniforms.uMask.value = maskTexture;
    return maskTexture;
  }

  function applyMask(mask, width, height) {
    if (!occluder || !THREE_) return;
    const texture = ensureTexture(width, height);
    texture.image.data.set(mask);
    texture.needsUpdate = true;
    const canvas = renderer?.domElement;
    const scale = coverScale(canvas?.width, canvas?.height, width, height);
    occluder.material.uniforms.uScale.value.set(scale.x, scale.y);
    occluder.material.uniforms.uActive.value = 1;
  }

  const MASK_VERTEX = `
    varying vec2 vUv;
    void main() {
      vUv = position.xy * 0.5 + 0.5;
      // Clip space directly: a full-screen layer at the near plane.
      gl_Position = vec4(position.xy, -1.0, 1.0);
    }`;

  function maskFragment(color) {
    return `
      uniform sampler2D uMask;
      uniform vec2 uScale;
      uniform float uActive;
      varying vec2 vUv;
      void main() {
        if (uActive < 0.5) discard;
        // Mask rows run top to bottom; screen v runs bottom to top.
        vec2 uv = vec2(0.5 + (vUv.x - 0.5) * uScale.x, 0.5 - (vUv.y - 0.5) * uScale.y);
        if (texture2D(uMask, uv).r < 0.5) discard;
        gl_FragColor = ${color};
      }`;
  }

  /**
   * Invisible layer that writes the nearest depth over every mask pixel, so
   * arrows (depth-tested) are not drawn there. In debug mode a separate
   * see-through purple tint shows where the mask is; it never decides what
   * is hidden (an earlier checkerboard debug view hid only half the pixels).
   */
  function createOccluder(T, debug) {
    const uniforms = {
      uMask: { value: null },
      uScale: { value: new T.Vector2(1, 1) },
      uActive: { value: 0 },
    };
    const material = new T.ShaderMaterial({
      uniforms,
      vertexShader: MASK_VERTEX,
      fragmentShader: maskFragment('vec4(0.0)'),
      transparent: false,
      depthTest: true,
      depthWrite: true,
      depthFunc: T.AlwaysDepth,
      colorWrite: false,
    });
    const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
    mesh.name = OCCLUDER_NAME;
    mesh.frustumCulled = false;
    // Opaque pass, before every (transparent) arrow.
    mesh.renderOrder = -1000;

    if (debug) {
      const tint = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
        uniforms,
        vertexShader: MASK_VERTEX,
        fragmentShader: maskFragment('vec4(1.0, 0.0, 1.0, 0.3)'),
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }));
      tint.name = `${OCCLUDER_NAME}-debug-tint`;
      tint.frustumCulled = false;
      tint.renderOrder = -999;
      mesh.add(tint);
    }
    return mesh;
  }

  /** Add the occluder to the AR scene. Safe to call again for a new scene. */
  function attach({ THREE, scene, renderer: r } = {}) {
    if (!enabled() || !THREE || !scene) return false;
    THREE_ = THREE;
    renderer = r || renderer;
    const existing = scene.getObjectByName?.(OCCLUDER_NAME);
    if (existing) {
      occluder = existing;
      return true;
    }
    occluder = createOccluder(THREE, mode() === 'debug');
    if (maskTexture) occluder.material.uniforms.uMask.value = maskTexture;
    scene.add(occluder);
    log('Occluder attached', { mode: mode() });
    startWorker();
    return true;
  }

  /** Hide a mask that is too old to match the camera any more. */
  function tick() {
    if (!occluder) return;
    const stale = now() - lastMaskAt > (cfg().personOcclusionStaleMs ?? 600);
    occluder.material.uniforms.uActive.value = stale || !occluder.material.uniforms.uMask.value ? 0 : 1;
  }

  function saveGlState(gl) {
    if (!gl?.getParameter) return null;
    try {
      return { framebuffer: gl.getParameter(gl.FRAMEBUFFER_BINDING), viewport: gl.getParameter(gl.VIEWPORT) };
    } catch { return null; }
  }

  function restoreGlState(gl, state) {
    if (!gl || !state) return;
    try {
      if (gl.getParameter(gl.FRAMEBUFFER_BINDING) !== state.framebuffer) gl.bindFramebuffer(gl.FRAMEBUFFER, state.framebuffer);
      const v = state.viewport;
      if (v) gl.viewport(v[0], v[1], v[2], v[3]);
    } catch { /* context lost: the engine recovers it */ }
  }

  /** XR pipeline modules: the engine's pixel reader, then ours. Empty when off (no cost). */
  function pipelineModules(XR8) {
    if (!enabled() || !XR8?.CameraPixelArray?.pipelineModule) return [];
    // The engine's pixel reader leaves its own small framebuffer bound (it binds it to read
    // pixels and never unbinds). Where the compute and display contexts are the same GL
    // context (Android Chrome), the camera feed and arrows then draw into the wrong target:
    // a small box in the corner, the rest black. Save the GL state before it runs and put
    // it back after. On iPhone (separate compute context) this restores nothing.
    let glCtx = null;
    let saved = null;
    return [
      {
        name: 'fplaces-gl-state-save',
        onAttach({ computeCtx } = {}) { glCtx = computeCtx || null; },
        onDetach() { glCtx = null; saved = null; },
        onProcessGpu() { saved = saveGlState(glCtx); },
      },
      XR8.CameraPixelArray.pipelineModule({ luminance: false, maxDimension: cfg().personOcclusionMaxDimension ?? 256 }),
      {
        name: 'fplaces-gl-state-restore',
        onProcessGpu() { restoreGlState(glCtx, saved); saved = null; },
      },
      {
        name: 'fplaces-person-occlusion',
        onProcessCpu({ processGpuResult } = {}) {
          offerFrame(processGpuResult?.camerapixelarray);
        },
        onUpdate() {
          tick();
        },
      },
    ];
  }

  function renderLabel() {
    if (mode() !== 'debug' || typeof document === 'undefined' || !document.body) return;
    if (!label) {
      label = document.createElement('div');
      label.id = 'fplaces-occlusion-debug';
      label.setAttribute('aria-hidden', 'true');
      label.style.cssText = 'position:fixed;left:8px;top:calc(env(safe-area-inset-top,0px) + 8px);z-index:99999;'
        + 'padding:4px 8px;border-radius:6px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.3 system-ui,sans-serif;pointer-events:none';
      document.body.appendChild(label);
    }
    label.textContent = stats.status === 'running'
      ? `Obstacle mask: ${stats.delegate} · ${Math.round(stats.inferMs)} ms · ${stats.masksPerSecond}/s · ${Math.round(stats.coverage * 100)}%`
        + (stats.seen.length ? ` · ${stats.seen.join(', ')}` : '')
        + (stats.ignored ? ' · ignored (too much of the view)' : '')
      : `Obstacle mask: ${stats.status}${stats.error ? ` (${stats.error})` : ''}`;
  }

  /**
   * Load the segmenter as soon as the AR page loads, not when the camera starts. The
   * app preloads this page in the background, so by the time Live View opens the model
   * is downloaded and its GPU shaders compiled (that took ~9 s after camera start on an
   * iPhone, during which nothing was masked). Waits for the page's own load and an idle
   * moment so it does not delay the XR scripts. personOcclusionPrewarm: false turns it off.
   */
  function prewarm() {
    if (!enabled() || cfg().personOcclusionPrewarm === false) return;
    const start = () => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => startWorker(), { timeout: 1500 });
      else if (typeof setTimeout === 'function') setTimeout(startWorker, 0);
      else startWorker();
    };
    if (document?.readyState === 'complete' || typeof window.addEventListener !== 'function') start();
    else window.addEventListener('load', start, { once: true });
  }

  window.__fplacesPersonOcclusionStats = stats;
  window.FplacesPersonOcclusion = {
    mode,
    enabled,
    attach,
    pipelineModules,
    stats: () => ({ ...stats }),
    _coverScale: coverScale,
    _offerFrame: offerFrame,
    _onWorkerMessage: onWorkerMessage,
    _tick: tick,
  };
  prewarm();
})();
