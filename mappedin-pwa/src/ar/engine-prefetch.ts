import { appConfig } from '../config';
import { isArSameOrigin, resolveArBaseUrl } from '../position/bridge';
import { appEvent } from '../diagnostics/app-diagnostics';

/**
 * Warm the HTTP cache with the AR engine while the user is still on the 2D map,
 * so opening AR does not wait on several megabytes of scripts and models.
 * Paths are relative to the AR base URL unless absolute.
 */
const AR_ENGINE_FILES = [
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js',
  'vendor/8thwall-xrextras-1.0.0/xrextras.js',
  'vendor/8thwall-engine-1.0.0/xr.js',
  'vendor/8thwall-engine-1.0.0/xr-slam.js',
];

const PERSON_OCCLUSION_MODEL = 'models/deeplab_v3.tflite?v=1';

/** Only fetched when the build turns person occlusion on. */
const PERSON_OCCLUSION_FILES = [
  'vendor/mediapipe-tasks-vision-1.2.3/vision_bundle.mjs',
  'vendor/mediapipe-tasks-vision-1.2.3/wasm/vision_wasm_module_internal.js',
  'vendor/mediapipe-tasks-vision-1.2.3/wasm/vision_wasm_module_internal.wasm',
  PERSON_OCCLUSION_MODEL,
];

function arEngineUrls(): string[] {
  const base = resolveArBaseUrl();
  const occlusion = appConfig.arPersonOcclusion && appConfig.arPersonOcclusion !== 'off';
  return (occlusion ? [...AR_ENGINE_FILES, ...PERSON_OCCLUSION_FILES] : AR_ENGINE_FILES).map(
    (path) => (/^https?:\/\//i.test(path) ? path : `${base}${path}`),
  );
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

let prefetch: Promise<void> | null = null;

/**
 * Fetch the AR engine files once per page, at low priority, after `delayMs`.
 * Skipped on insecure pages, cross-origin AR hosts, Save-Data and 2G connections.
 */
export function prefetchArEngine(options: { delayMs?: number } = {}): Promise<void> {
  if (prefetch) return prefetch;
  if (
    typeof window === 'undefined' ||
    typeof fetch !== 'function' ||
    !window.isSecureContext ||
    !isArSameOrigin()
  ) {
    return Promise.resolve();
  }
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? '')) {
    return Promise.resolve();
  }
  const delayMs = options.delayMs ?? 4000;
  prefetch = (async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const startedAt = performance.now();
    let fetched = 0;
    for (const url of arEngineUrls()) {
      try {
        const response = await fetch(url, {
          credentials: 'same-origin',
          priority: 'low',
        } as RequestInit);
        if (response.ok) {
          await response.arrayBuffer();
          fetched++;
        }
      } catch {
        /* Prefetch is best-effort: AR loads the file itself if this failed. */
      }
    }
    appEvent('ar.engine-prefetched', { count: fetched, durationMs: Math.round(performance.now() - startedAt) });
  })();
  return prefetch;
}
