/// <reference types="vitest/config" />
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig, loadEnv, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';


/**
 * Largest file the service worker precaches. A file over this is silently left out of
 * the offline cache, so the build fails instead (see precacheSizeGuard).
 */
const PRECACHE_MAX_BYTES = 4 * 1024 * 1024;

/** Fail the build if any emitted file would be silently dropped from the offline cache. */
function precacheSizeGuard(): Plugin {
  return {
    name: 'precache-size-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      const tooBig = Object.values(bundle)
        .map((file) => ({
          name: file.fileName,
          bytes: file.type === 'chunk' ? Buffer.byteLength(file.code) : typeof file.source === 'string' ? Buffer.byteLength(file.source) : file.source.byteLength,
        }))
        .filter((file) => /\.(js|css|html|json|woff2|png|svg|ico)$/.test(file.name) && file.bytes > PRECACHE_MAX_BYTES);
      if (tooBig.length) {
        this.error(`These files exceed the ${PRECACHE_MAX_BYTES / 1024 / 1024} MB offline-cache limit and would not work offline: ` +
          tooBig.map((f) => `${f.name} (${(f.bytes / 1024 / 1024).toFixed(2)} MB)`).join(', '));
      }
    },
  };
}

/**
 * Split third-party code from app code: the map SDK and other libraries change rarely, so
 * after an app-only deploy returning users re-download only the (small) app chunk.
 */
function vendorChunk(id: string): string | undefined {
  if (!id.includes('/node_modules/')) return undefined;
  if (id.includes('/node_modules/@mappedin/')) {
    // The SDK's own lazy parts (3D text, glTF, inspector, ...) stay separate, lazy chunks.
    const file = id.split('/').pop() ?? '';
    return /^(index|chunk-[A-Z0-9]+)\.js$/.test(file) || !id.includes('/lib/esm/') ? 'mappedin' : undefined;
  }
  if (id.includes('/node_modules/@fontsource')) return undefined;
  return 'vendor';
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arNavRoot = path.join(repoRoot, 'ar-nav');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.tflite': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

/** Dev/preview: serve self-hosted AR engine files straight from the pinned npm packages. */
const arVendorDirs: Array<{ servedDir: string; root: string }> = (() => {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(arNavRoot, 'vendor.json'), 'utf8')) as {
      packages: Array<{ name: string; servedDir: string; sourceDir?: string }>;
    };
    return manifest.packages.map((p) => ({
      servedDir: `/${p.servedDir}/`,
      root: path.join(repoRoot, 'mappedin-pwa', 'node_modules', p.name, p.sourceDir ?? 'dist'),
    }));
  } catch {
    return [];
  }
})();

function serveArNav(): Plugin {
  const handler: Parameters<NonNullable<Plugin['configureServer']>>[0]['middlewares']['use'] =
    (req, res, next) => {
      const rawUrl = req.url?.split('?')[0] ?? '';
      if (!rawUrl.startsWith('/ar')) return next();

      let rel = rawUrl.slice('/ar'.length);
      if (!rel || rel === '/') rel = '/index.html';
      if (rel.endsWith('/')) rel += 'index.html';

      const vendor = arVendorDirs.find((v) => rel.startsWith(v.servedDir));
      const root = vendor ? vendor.root : arNavRoot;
      const filePath = path.normalize(
        vendor ? path.join(vendor.root, rel.slice(vendor.servedDir.length)) : path.join(arNavRoot, rel),
      );
      if (!filePath.startsWith(root)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }

      fs.readFile(filePath, (error, data) => {
        if (error) {
          next();
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
        // Dev/preview only: a phone must never keep old AR files after a restart.
        res.setHeader('Cache-Control', 'no-store');
        res.end(data);
      });
    };

  return {
    name: 'serve-ar-nav',
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const devHttp = env.VITE_DEV_HTTP === '1';
  const backendOrigin = (env.VITE_API_URL ?? '').trim().replace(/\/$/, '');
  if (!backendOrigin) throw new Error('VITE_API_URL must be set in the environment.');
  const backendUrl = new URL(backendOrigin);
  if (!['http:', 'https:'].includes(backendUrl.protocol)) {
    throw new Error('VITE_API_URL must be an HTTP(S) origin.');
  }
  const apiProxy = env.VITE_API_PROXY === '1';
  if (mode === 'production' && !apiProxy && backendUrl.protocol !== 'https:') {
    throw new Error('VITE_API_URL must use HTTPS for production builds.');
  }
  const backendWsProxy = {
    target: (env.VITE_WS_URL || backendOrigin).replace(/^http/i, 'ws'),
    changeOrigin: true,
    ws: true,
  };


  return {
    define: { __WALK_BUILD_FINGERPRINT__: JSON.stringify(`route-guided-v1-${new Date().toISOString()}`) },
    plugins: [
      ...(devHttp ? [] : [basicSsl()]),
      serveArNav(),
      precacheSizeGuard(),
      {
        name: 'environment-api-proxy',
        generateBundle() {
          if (apiProxy) {
            this.emitFile({
              type: 'asset',
              fileName: '_redirects',
              source: `/api/* ${backendOrigin}/api/:splat 200!\n`,
            });
          }
        },
      },
      VitePWA({
      // 'prompt': a new version waits until main.ts finds a safe moment (no navigation,
      // AR closed) instead of reloading the page mid-route.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'brand/f-logo.svg', 'brand/f-logo-inverse.svg'],
      manifest: {
        name: 'fplaces',
        short_name: 'fplaces',
        description: 'Find places. Find people. Find your way.',
        theme_color: '#e07a33',
        background_color: '#e07a33',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // No skipWaiting: the new worker waits so a running session keeps a consistent
        // set of files; main.ts activates it at a safe moment.
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff2}'],
        navigateFallbackDenylist: [/^\/ar\//],
        // The AR engine (~6.6 MB for SLAM) is fetched on first AR use, not at PWA install.
        // Vietnamese/Cyrillic/Greek font files still load online when a language needs
        // them; they are just not part of the install-time offline cache (Latin and
        // Latin Extended, which cover the app's text and accented names, are).
        globIgnores: ['**/ar/vendor/**', '**/*-{vietnamese,cyrillic,cyrillic-ext,greek,greek-ext}-*.woff2'],
        maximumFileSizeToCacheInBytes: PRECACHE_MAX_BYTES,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/cdn\.mappedin\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mappedin-cdn',
              expiration: { maxEntries: 32, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
          {
            urlPattern: /^https:\/\/cdn\.jsdelivr\.net\/npm\/(three@|@8thwall\/).*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ar-engine-cdn',
              expiration: { maxEntries: 24, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Versioned, hash-verified engine files: cache once, never revalidate.
            urlPattern: /\/ar\/vendor\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ar-engine-vendor',
              expiration: { maxEntries: 48, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Person-occlusion model: large and versioned (?v=), so cache it for good.
            urlPattern: /\/ar\/models\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ar-models',
              expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            urlPattern: /\/ar\/.*/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'ar-nav-assets',
              expiration: { maxEntries: 64, maxAgeSeconds: 60 * 60 * 24 * 7 },
            },
          },
        ],
      },
    }),
  ],
  test: {
    // scripts/*.test.mjs are node:test files: run them with `npm run test:scripts`.
    exclude: ['**/node_modules/**', '**/dist/**', 'scripts/**/*.test.mjs'],
  },
  build: {
    rollupOptions: {
      output: { manualChunks: vendorChunk },
    },
  },
  server: {
    host: true,
    port: 5173,
    fs: {
      allow: [repoRoot],
    },
    proxy: {
      '/api': {
        target: backendOrigin,
        changeOrigin: true,
      },
      '/ws': backendWsProxy,
    },
  },
  preview: {
    host: true,
    port: 4173,
    fs: {
      allow: [repoRoot],
    },
    proxy: {
      '/api': {
        target: backendOrigin,
        changeOrigin: true,
      },
      '/ws': backendWsProxy,
    },
  },
  };
});
