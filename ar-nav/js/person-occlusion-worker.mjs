/**
 * Module worker: finds people in small camera frames with MediaPipe DeepLab v3
 * and posts back a 0/255 person mask. Runs off the main thread so SLAM and
 * rendering never wait on the model.
 *
 * In:  { type: 'init', dilatePx, erodePx, minAreaPx }
 *      { type: 'frame', width, height, pixels: ArrayBuffer (RGBA, top row first) }
 * Out: { type: 'ready', delegate } | { type: 'error', message }
 *      { type: 'mask', width, height, mask: ArrayBuffer, inferMs, coverage }
 */
import { FilesetResolver, ImageSegmenter } from '../vendor/mediapipe-tasks-vision-1.2.3/vision_bundle.mjs';
import { buildPersonMask, personCoverage } from './person-occlusion-mask.mjs';

const WASM_DIR = new URL('../vendor/mediapipe-tasks-vision-1.2.3/wasm', import.meta.url).href;
const MODEL_URL = new URL('../models/deeplab_v3.tflite', import.meta.url).href;
/** DeepLab v3 (PASCAL VOC) label index for "person", used if labels are missing. */
const VOC_PERSON_INDEX = 15;

let segmenter = null;
let personIndex = VOC_PERSON_INDEX;
let dilatePx = 2;
let erodePx = 0;
let minAreaPx = 60;

async function createSegmenter(fileset, delegate) {
  const options = {
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'IMAGE',
    outputCategoryMask: true,
    outputConfidenceMasks: false,
  };
  if (delegate === 'GPU') {
    if (typeof OffscreenCanvas === 'undefined') throw new Error('OffscreenCanvas unavailable');
    options.canvas = new OffscreenCanvas(1, 1);
  }
  return ImageSegmenter.createFromOptions(fileset, options);
}

async function init(message) {
  if (Number.isFinite(message.dilatePx)) dilatePx = message.dilatePx;
  if (Number.isFinite(message.erodePx)) erodePx = message.erodePx;
  if (Number.isFinite(message.minAreaPx)) minAreaPx = message.minAreaPx;
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR, true);
  let lastError = null;
  for (const delegate of ['GPU', 'CPU']) {
    try {
      segmenter = await createSegmenter(fileset, delegate);
      const labels = segmenter.getLabels?.() ?? [];
      const found = labels.findIndex(label => String(label).toLowerCase() === 'person');
      if (found >= 0) personIndex = found;
      // The first run compiles GPU shaders (seconds). Do it now, not on a live frame.
      segmenter.segment(new ImageData(new Uint8ClampedArray(64 * 36 * 4), 64, 36)).close?.();
      self.postMessage({ type: 'ready', delegate });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('Could not create the person segmenter');
}

function segment(message) {
  if (!segmenter) return;
  const { width, height } = message;
  const image = new ImageData(new Uint8ClampedArray(message.pixels), width, height);
  const started = performance.now();
  const result = segmenter.segment(image);
  try {
    const category = result.categoryMask;
    if (!category) return;
    const mask = buildPersonMask(category.getAsUint8Array(), category.width, category.height, personIndex, dilatePx, erodePx, minAreaPx);
    self.postMessage({
      type: 'mask',
      width: category.width,
      height: category.height,
      mask: mask.buffer,
      inferMs: performance.now() - started,
      coverage: personCoverage(mask),
    }, [mask.buffer]);
  } finally {
    result.close?.();
  }
}

self.onmessage = async (event) => {
  const message = event.data || {};
  try {
    if (message.type === 'init') await init(message);
    else if (message.type === 'frame') segment(message);
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  }
};
