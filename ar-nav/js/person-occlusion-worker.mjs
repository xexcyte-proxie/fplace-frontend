/**
 * Module worker: finds people and common obstacles (chairs, tables, plants...)
 * in small camera frames with MediaPipe DeepLab v3 and posts back a 0/255 mask. Runs off the main thread so SLAM and
 * rendering never wait on the model.
 *
 * In:  { type: 'init', classes: string[], dilatePx, erodePx, minAreaPx }
 *      { type: 'frame', width, height, pixels: ArrayBuffer (RGBA, top row first) }
 * Out: { type: 'ready', delegate } | { type: 'error', message }
 *      { type: 'mask', width, height, mask: ArrayBuffer, inferMs, coverage, classes: string[] }
 */
import { FilesetResolver, ImageSegmenter } from '../vendor/mediapipe-tasks-vision-1.2.3/vision_bundle.mjs';
import { buildOccluderMask, classesInFrame, cropCategories, padToSquare, personCoverage } from './person-occlusion-mask.mjs';

const WASM_DIR = new URL('../vendor/mediapipe-tasks-vision-1.2.3/wasm', import.meta.url).href;
// ?v= is part of the cache key (the app caches the model for a year): bump it when
// the model file changes, together with AR_MODEL_FILE in mappedin-pwa/src/position/bridge.ts.
const MODEL_URL = new URL('../models/deeplab_v3.tflite?v=1', import.meta.url).href;
/** DeepLab v3 (PASCAL VOC) labels, used if the model does not report its own. */
const VOC_LABELS = ['background', 'aeroplane', 'bicycle', 'bird', 'boat', 'bottle', 'bus', 'car', 'cat', 'chair', 'cow',
  'dining table', 'dog', 'horse', 'motorbike', 'person', 'potted plant', 'sheep', 'sofa', 'train', 'tv'];
const DEFAULT_CLASSES = ['person'];

let segmenter = null;
let labels = VOC_LABELS;
let classIndexes = [VOC_LABELS.indexOf('person')];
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
  const wanted = Array.isArray(message.classes) && message.classes.length ? message.classes : DEFAULT_CLASSES;
  const fileset = await FilesetResolver.forVisionTasks(WASM_DIR, true);
  let lastError = null;
  for (const delegate of ['GPU', 'CPU']) {
    try {
      segmenter = await createSegmenter(fileset, delegate);
      const modelLabels = segmenter.getLabels?.() ?? [];
      if (modelLabels.length) labels = modelLabels.map(label => String(label).toLowerCase());
      classIndexes = wanted.map(name => labels.indexOf(String(name).toLowerCase())).filter(index => index >= 0);
      // The first run compiles GPU shaders (seconds). Do it now, not on a live frame.
      segmenter.segment(new ImageData(new Uint8ClampedArray(64 * 36 * 4), 64, 36)).close?.();
      self.postMessage({ type: 'ready', delegate, classes: classIndexes.map(index => labels[index]) });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('Could not create the obstacle segmenter');
}

function segment(message) {
  if (!segmenter) return;
  const { width, height } = message;
  const started = performance.now();
  const square = padToSquare(new Uint8ClampedArray(message.pixels), width, height);
  const result = segmenter.segment(new ImageData(square.pixels, square.side, square.side));
  try {
    const category = result.categoryMask;
    if (!category) return;
    if (category.width !== square.side || category.height !== square.side) {
      throw new Error(`Unexpected mask size ${category.width}x${category.height}`);
    }
    const categories = cropCategories(category.getAsUint8Array(), square.side, square.offsetX, square.offsetY, width, height);
    const mask = buildOccluderMask(categories, width, height, classIndexes, dilatePx, erodePx, minAreaPx);
    self.postMessage({
      type: 'mask',
      width,
      height,
      mask: mask.buffer,
      inferMs: performance.now() - started,
      coverage: personCoverage(mask),
      classes: classesInFrame(categories, classIndexes, labels, minAreaPx),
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
