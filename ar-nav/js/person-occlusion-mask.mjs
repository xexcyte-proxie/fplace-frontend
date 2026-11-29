/**
 * Pure helpers for person occlusion (no DOM, no MediaPipe) so they can be unit-tested.
 */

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
 * Turn a category mask (one class index per pixel) into a 0/255 person mask.
 * Blobs under `minAreaPx` are dropped: the model marks small stray patches as
 * "person" even on a blank wall (measured: up to ~30 px in a 256x144 frame).
 * Optional `erodePx` shrinks first to cut thin false bridges. Finally the mask
 * grows by `dilatePx` to cover movement between masks (each is a frame or two old).
 */
export function buildPersonMask(categories, width, height, personIndex, dilatePx = 0, erodePx = 0, minAreaPx = 0) {
  const size = width * height;
  let mask = new Uint8Array(size);
  for (let i = 0; i < size; i++) mask[i] = categories[i] === personIndex ? 255 : 0;
  const erode = Math.max(0, Math.floor(erodePx));
  const dilate = Math.max(0, Math.floor(dilatePx));
  mask = morph(mask, width, height, erode, false);
  mask = dropSmallBlobs(mask, width, height, Math.floor(minAreaPx));
  // Grow back what erosion shrank, plus the movement margin.
  return morph(mask, width, height, erode + dilate, true);
}

/** Share of mask pixels that are person (for diagnostics). */
export function personCoverage(mask) {
  if (!mask.length) return 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  return n / mask.length;
}
