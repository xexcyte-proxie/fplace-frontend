/**
 * Pure helpers for arrow occlusion (no DOM, no MediaPipe) so they can be unit-tested.
 */

/**
 * Centre an RGBA frame on a black square. DeepLab resizes its input to a square,
 * so a tall phone frame would otherwise be squeezed to about half width, which
 * measurably hurts recognition (stretched pets were labelled "horse").
 */
export function padToSquare(pixels, width, height) {
  const side = Math.max(width, height);
  const offsetX = (side - width) >> 1;
  const offsetY = (side - height) >> 1;
  const out = new Uint8ClampedArray(side * side * 4);
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  for (let y = 0; y < height; y++) {
    out.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), ((y + offsetY) * side + offsetX) * 4);
  }
  return { pixels: out, side, offsetX, offsetY };
}

/** Cut the original frame's area back out of a square category mask. */
export function cropCategories(categories, side, offsetX, offsetY, width, height) {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    out.set(categories.subarray((y + offsetY) * side + offsetX, (y + offsetY) * side + offsetX + width), y * width);
  }
  return out;
}

/** Square max (grow) or min (shrink) filter of radius r, done as rows then columns. */
function morph(mask, width, height, r, grow) {
  if (r <= 0) return mask;
  const pass = (src, horizontal) => {
    const out = new Uint8Array(src.length);
    const outer = horizontal ? height : width;
    const inner = horizontal ? width : height;
    for (let o = 0; o < outer; o++) {
      for (let i = 0; i < inner; i++) {
        let v = grow ? 0 : 255;
        const end = Math.min(inner - 1, i + r);
        for (let k = Math.max(0, i - r); k <= end; k++) {
          const s = src[horizontal ? o * width + k : k * width + o];
          if (grow ? s : !s) { v = s; break; }
        }
        // A pixel near the edge only shrinks for neighbours that exist.
        out[horizontal ? o * width + i : i * width + o] = v;
      }
    }
    return out;
  };
  return pass(pass(mask, true), false);
}

/** Clear connected (4-neighbour) blobs smaller than minArea pixels. */
function dropSmallBlobs(mask, width, height, minArea) {
  if (minArea <= 1) return mask;
  const seen = new Uint8Array(mask.length);
  const stack = [];
  const blob = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    seen[start] = 1;
    stack.push(start);
    blob.length = 0;
    while (stack.length) {
      const p = stack.pop();
      blob.push(p);
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < width - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && mask[p - width] && !seen[p - width]) { seen[p - width] = 1; stack.push(p - width); }
      if (y < height - 1 && mask[p + width] && !seen[p + width]) { seen[p + width] = 1; stack.push(p + width); }
    }
    if (blob.length < minArea) for (const p of blob) mask[p] = 0;
  }
  return mask;
}

/**
 * Turn a category mask (one class index per pixel) into a 0/255 mask of the
 * blocking classes (`classIndexes`: one index or a list, e.g. person and chair).
 * Blobs under `minAreaPx` are dropped: the model marks small stray patches as
 * "person" even on a blank wall (measured: up to ~30 px in a 256x144 frame).
 * Optional `erodePx` shrinks first to cut thin false bridges. Finally the mask
 * grows by `dilatePx` to cover movement between masks (each is a frame or two old).
 */
export function buildOccluderMask(categories, width, height, classIndexes, dilatePx = 0, erodePx = 0, minAreaPx = 0) {
  const size = width * height;
  const blocking = new Uint8Array(256);
  for (const index of [].concat(classIndexes)) if (index >= 0 && index < 256) blocking[index] = 1;
  let mask = new Uint8Array(size);
  for (let i = 0; i < size; i++) mask[i] = blocking[categories[i]] ? 255 : 0;
  const erode = Math.max(0, Math.floor(erodePx));
  const dilate = Math.max(0, Math.floor(dilatePx));
  mask = morph(mask, width, height, erode, false);
  mask = dropSmallBlobs(mask, width, height, Math.floor(minAreaPx));
  // Grow back what erosion shrank, plus the movement margin.
  return morph(mask, width, height, erode + dilate, true);
}

/**
 * Names of blocking classes with at least `minPixels` pixels in the frame,
 * most pixels first (debug readout only).
 */
export function classesInFrame(categories, classIndexes, labels, minPixels = 1) {
  const counts = new Map();
  const blocking = new Set([].concat(classIndexes));
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i];
    if (blocking.has(c)) counts.set(c, (counts.get(c) || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= minPixels)
    .sort((a, b) => b[1] - a[1])
    .map(([c]) => labels[c] ?? String(c));
}

/** Share of mask pixels that block arrows (for diagnostics). */
export function personCoverage(mask) {
  if (!mask.length) return 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  return n / mask.length;
}
