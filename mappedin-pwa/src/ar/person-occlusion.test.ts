import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { applyArPersonOcclusionParam, AR_PERSON_OCCLUSION_KEY } from './person-occlusion-flag';

const arFile = (name: string) => readFileSync(new URL(`../../../ar-nav/${name}`, import.meta.url), 'utf8');

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}

function loadConfig(search = '', stored: Record<string, string> = {}) {
  const localStorage = memoryStorage(stored);
  const window: any = { location: { search }, localStorage, isSecureContext: true };
  vm.runInNewContext(arFile('config.js'), { window, URLSearchParams });
  return { config: window.FPLACES_AR_CONFIG, localStorage };
}

// Minimal Three.js doubles: only what person-occlusion.js touches.
class Vector2 { constructor(public x = 0, public y = 0) {} set(x: number, y: number) { this.x = x; this.y = y; return this; } }
class ShaderMaterial { uniforms: any; colorWrite = true; constructor(o: any) { Object.assign(this, o); } }
class DataTexture { image: { data: Uint8Array; width: number; height: number }; needsUpdate = false; format: unknown;
  constructor(data: Uint8Array, width: number, height: number, format: unknown) { this.image = { data, width, height }; this.format = format; }
  dispose() {} }
class Mesh { name = ''; visible = true; renderOrder = 0; frustumCulled = true; children: Mesh[] = [];
  constructor(public geometry: unknown, public material: any) {}
  add(child: Mesh) { this.children.push(child); } }
const THREE = { Vector2, ShaderMaterial, DataTexture, Mesh, PlaneGeometry: class {}, AlwaysDepth: 'always', RedFormat: 'red',
  LuminanceFormat: 'lum', UnsignedByteType: 'u8', LinearFilter: 'linear' };

class FakeWorker {
  static last: FakeWorker | null = null;
  posted: any[] = [];
  onmessage: ((event: { data: any }) => void) | null = null;
  onerror: unknown = null;
  constructor(public url: URL, public options: unknown) { FakeWorker.last = this; }
  postMessage(message: any) { this.posted.push(message); }
  terminate() {}
}

function loadOcclusion(personOcclusion: string) {
  let clock = 1000;
  FakeWorker.last = null;
  const window: any = { FPLACES_AR_CONFIG: { personOcclusion } };
  const document = { baseURI: 'https://fplaces.test/ar/', hidden: false, body: null };
  vm.runInNewContext(arFile('js/person-occlusion.js'), {
    window, document, URL, Worker: FakeWorker, ImageData: class {}, performance: { now: () => clock },
  });
  return { api: window.FplacesPersonOcclusion, advance: (ms: number) => { clock += ms; } };
}

describe('person mask helpers', () => {
  it('marks only person pixels and grows the mask by the dilation radius', async () => {
    const { buildOccluderMask, personCoverage } = await import(new URL('../../../ar-nav/js/person-occlusion-mask.mjs', import.meta.url).href);
    const PERSON = 15;
    // 5x3 frame, one person pixel in the middle.
    const categories = new Uint8Array([0, 0, 0, 0, 0, 0, 0, PERSON, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(buildOccluderMask(categories, 5, 3, PERSON, 0, 0))).toEqual([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(buildOccluderMask(categories, 5, 3, PERSON, 1, 0))).toEqual([0, 255, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255, 255, 255, 0]);
    expect(personCoverage(buildOccluderMask(categories, 5, 3, PERSON, 0, 0))).toBeCloseTo(1 / 15);
  });

  it('blocks every listed class and names the ones in view', async () => {
    const { buildOccluderMask, classesInFrame } = await import(new URL('../../../ar-nav/js/person-occlusion-mask.mjs', import.meta.url).href);
    const PERSON = 15, CHAIR = 9, CAR = 7;
    const categories = new Uint8Array([PERSON, CHAIR, CHAIR, CAR, 0, 0]);
    expect(Array.from(buildOccluderMask(categories, 6, 1, [PERSON, CHAIR], 0, 0))).toEqual([255, 255, 255, 0, 0, 0]);
    const labels = ['background', '', '', '', '', '', '', 'car', '', 'chair', '', '', '', '', '', 'person'];
    expect(classesInFrame(categories, [PERSON, CHAIR], labels)).toEqual(['chair', 'person']);
    expect(classesInFrame(categories, [PERSON, CHAIR], labels, 2)).toEqual(['chair']);
  });

  it('pads a tall frame to a square for the model and cuts the mask back out', async () => {
    const { padToSquare, cropCategories } = await import(new URL('../../../ar-nav/js/person-occlusion-mask.mjs', import.meta.url).href);
    // 2 wide x 4 tall frame; red channel numbers the pixels 1..8.
    const pixels = new Uint8ClampedArray(2 * 4 * 4);
    for (let i = 0; i < 8; i++) pixels[i * 4] = i + 1;
    const square = padToSquare(pixels, 2, 4);
    expect(square).toMatchObject({ side: 4, offsetX: 1, offsetY: 0 });
    const reds = Array.from({ length: 16 }, (_, i) => square.pixels[i * 4]);
    expect(reds).toEqual([0, 1, 2, 0, 0, 3, 4, 0, 0, 5, 6, 0, 0, 7, 8, 0]);
    expect(square.pixels[3]).toBe(255); // padding is opaque black
    expect(Array.from(cropCategories(Uint8Array.from(reds), 4, 1, 0, 2, 4))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('drops small false blobs but keeps a real person-sized blob', async () => {
    const { buildOccluderMask } = await import(new URL('../../../ar-nav/js/person-occlusion-mask.mjs', import.meta.url).href);
    const PERSON = 15, W = 12, H = 10;
    const categories = new Uint8Array(W * H);
    for (let x = 0; x < 3; x++) categories[1 * W + x] = PERSON; // 3 px false blob
    for (let y = 3; y < 9; y++) for (let x = 6; x < 10; x++) categories[y * W + x] = PERSON; // 4x6 "person"
    const mask = buildOccluderMask(categories, W, H, PERSON, 0, 0, 10);
    expect(mask[1 * W + 1]).toBe(0);
    for (let y = 3; y < 9; y++) for (let x = 6; x < 10; x++) expect(mask[y * W + x]).toBe(255);
    expect(mask[5 * W + 2]).toBe(0);
  });
});

describe('AR person occlusion', () => {
  it('is off by default and adds no camera pipeline work', () => {
    const defaults = loadConfig().config;
    expect(defaults.personOcclusion).toBe('off');
    expect(defaults.personOcclusionClasses).toEqual(['person']);
    const { api } = loadOcclusion('off');
    const XR8 = { CameraPixelArray: { pipelineModule: vi.fn() } };
    expect(api.pipelineModules(XR8)).toEqual([]);
    expect(XR8.CameraPixelArray.pipelineModule).not.toHaveBeenCalled();
    expect(api.attach({ THREE, scene: { add: vi.fn(), getObjectByName: () => null } })).toBe(false);
  });

  it('turns on from the URL, remembers it, and turns off again', () => {
    const on = loadConfig('?occlusion=debug');
    expect(on.config.personOcclusion).toBe('debug');
    expect(on.localStorage.data.get(AR_PERSON_OCCLUSION_KEY)).toBe('debug');
    expect(loadConfig('', { [AR_PERSON_OCCLUSION_KEY]: 'on' }).config.personOcclusion).toBe('on');
    const off = loadConfig('?occlusion=0', { [AR_PERSON_OCCLUSION_KEY]: 'on' });
    expect(off.config.personOcclusion).toBe('off');
    expect(off.localStorage.data.has(AR_PERSON_OCCLUSION_KEY)).toBe(false);
  });

  it('lets the app build (VITE_AR_PERSON_OCCLUSION) override the device setting without saving it', () => {
    const built = loadConfig('?occlusionBuild=debug', { [AR_PERSON_OCCLUSION_KEY]: 'on' });
    expect(built.config.personOcclusion).toBe('debug');
    expect(built.localStorage.data.get(AR_PERSON_OCCLUSION_KEY)).toBe('on');
    expect(loadConfig('?occlusionBuild=off', { [AR_PERSON_OCCLUSION_KEY]: 'on' }).config.personOcclusion).toBe('off');
    expect(loadConfig('', {}).config.personOcclusion).toBe('off');
  });

  it('crops the mask like the full-screen camera feed', () => {
    const { api } = loadOcclusion('on');
    // Portrait phone, landscape mask: only the middle of the mask width is on screen.
    expect(api._coverScale(1080, 1920, 256, 144)).toEqual({ x: (1080 / 1920) / (256 / 144), y: 1 });
    expect(api._coverScale(1920, 1080, 144, 256)).toEqual({ x: 1, y: (144 / 256) / (1920 / 1080) });
  });

  it('sends throttled frames to the worker and draws the returned mask in front of the arrows', () => {
    const { api, advance } = loadOcclusion('on');
    const XR8 = { CameraPixelArray: { pipelineModule: vi.fn(() => ({ name: 'camerapixelarray' })) } };
    const pipeline = api.pipelineModules(XR8);
    expect(XR8.CameraPixelArray.pipelineModule).toHaveBeenCalledWith({ luminance: false, maxDimension: 256 });
    // GL state is saved before the engine's pixel reader runs and restored after it.
    expect(pipeline.map((m: any) => m.name)).toEqual([
      'fplaces-gl-state-save', 'camerapixelarray', 'fplaces-gl-state-restore', 'fplaces-person-occlusion',
    ]);
    const occlusion = pipeline.find((m: any) => m.name === 'fplaces-person-occlusion');
    const scene = { children: [] as any[], add(o: any) { this.children.push(o); }, getObjectByName: () => null };
    expect(api.attach({ THREE, scene, renderer: { domElement: { width: 200, height: 100 }, capabilities: { isWebGL2: true } } })).toBe(true);
    const occluder = scene.children[0];
    expect(occluder.renderOrder).toBeLessThan(0);
    expect(occluder.material).toMatchObject({ colorWrite: false, depthWrite: true, depthFunc: 'always', transparent: false });

    const worker = FakeWorker.last!;
    expect(worker.posted[0]).toMatchObject({ type: 'init', classes: ['person'] });
    const frame = { rows: 2, cols: 4, rowBytes: 16, pixels: new Uint8Array(32) };
    occlusion.onProcessCpu({ processGpuResult: { camerapixelarray: frame } });
    expect(worker.posted).toHaveLength(1); // not ready yet

    worker.onmessage!({ data: { type: 'ready', delegate: 'GPU', classes: ['person'] } });
    advance(200);
    occlusion.onProcessCpu({ processGpuResult: { camerapixelarray: frame } });
    expect(worker.posted[1]).toMatchObject({ type: 'frame', width: 4, height: 2 });
    advance(200);
    occlusion.onProcessCpu({ processGpuResult: { camerapixelarray: frame } });
    expect(worker.posted).toHaveLength(2); // waits for the mask before sending another

    const mask = new Uint8Array([255, 0, 0, 0, 0, 0, 0, 0]);
    worker.onmessage!({ data: { type: 'mask', width: 4, height: 2, mask: mask.buffer, inferMs: 40, coverage: 0.125, classes: ['person'] } });
    expect(occluder.material.uniforms.uActive.value).toBe(1);
    expect(occluder.material.uniforms.uMask.value.image.data[0]).toBe(255);
    expect(api.stats()).toMatchObject({ status: 'running', delegate: 'GPU', inferMs: 40, seen: ['person'] });

    // A mask over most of the view is treated as a misreading: nothing is hidden.
    advance(200);
    occlusion.onProcessCpu({ processGpuResult: { camerapixelarray: frame } });
    const full = new Uint8Array(8).fill(255);
    worker.onmessage!({ data: { type: 'mask', width: 4, height: 2, mask: full.buffer, inferMs: 40, coverage: 1, classes: ['sofa'] } });
    expect(Array.from(occluder.material.uniforms.uMask.value.image.data)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(api.stats().ignored).toBe(true);

    advance(700);
    occlusion.onUpdate();
    expect(occluder.material.uniforms.uActive.value).toBe(0); // stale mask is hidden
  });

  it('debug mode tints the mask but the hiding layer still covers every mask pixel', () => {
    const { api } = loadOcclusion('debug');
    const scene = { children: [] as any[], add(o: any) { this.children.push(o); }, getObjectByName: () => null };
    api.attach({ THREE, scene, renderer: { domElement: { width: 1, height: 1 } } });
    const occluder = scene.children[0];
    expect(occluder.material).toMatchObject({ colorWrite: false, depthWrite: true, depthFunc: 'always' });
    expect(occluder.material.fragmentShader).not.toContain('gl_FragCoord'); // no checkerboard holes
    const tint = occluder.children[0];
    expect(tint.material).toMatchObject({ transparent: true, depthWrite: false, depthTest: false });
    expect(tint.material.uniforms).toBe(occluder.material.uniforms);
    expect(loadOcclusion('on').api.attach({ THREE, scene: { children: [] as any[], add(o: any) { this.children.push(o); }, getObjectByName: () => null } })).toBe(true);
  });

  it('turns itself off when the model cannot load, without touching AR', () => {
    const { api } = loadOcclusion('on');
    const scene = { children: [] as any[], add(o: any) { this.children.push(o); }, getObjectByName: () => null };
    api.attach({ THREE, scene, renderer: { domElement: { width: 1, height: 1 } } });
    FakeWorker.last!.onmessage!({ data: { type: 'error', message: 'no wasm' } });
    expect(api.stats()).toMatchObject({ status: 'failed', error: 'no wasm' });
    expect(api.enabled()).toBe(false);
    expect(scene.children[0].visible).toBe(false);
  });
});

describe('VITE_AR_PERSON_OCCLUSION', () => {
  it('is passed to the AR page when set, and left out when unset', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_AR_PERSON_OCCLUSION', 'debug');
    expect((await import('../position/bridge')).buildArUrl()).toContain('occlusionBuild=debug');
    vi.resetModules();
    vi.stubEnv('VITE_AR_PERSON_OCCLUSION', '');
    expect((await import('../position/bridge')).buildArUrl()).not.toContain('occlusionBuild');
    vi.unstubAllEnvs();
  });
});

describe('PWA ?ar-occlusion= switch', () => {
  it('stores the setting for the AR page and removes the parameter from the address', () => {
    const storage = memoryStorage();
    const history = { state: null, replaceState: vi.fn() };
    expect(applyArPersonOcclusionParam('https://fplaces.test/?ar-occlusion=1&x=2#map', storage, history)).toBe('on');
    expect(storage.data.get(AR_PERSON_OCCLUSION_KEY)).toBe('on');
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/?x=2#map');
    expect(applyArPersonOcclusionParam('https://fplaces.test/?ar-occlusion=0', storage, history)).toBe('off');
    expect(storage.data.has(AR_PERSON_OCCLUSION_KEY)).toBe(false);
    expect(applyArPersonOcclusionParam('https://fplaces.test/', storage, history)).toBeNull();
  });
});
