import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig, loadEnv, type Plugin } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { VitePWA } from 'vite-plugin-pwa';


const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arNavRoot = path.join(repoRoot, 'ar-nav');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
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
      packages: Array<{ name: string; servedDir: string }>;
    };
    return manifest.packages.map((p) => ({
      servedDir: `/${p.servedDir}/`,
      root: path.join(repoRoot, 'mappedin-pwa', 'node_modules', p.name, 'dist'),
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
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'Indoor Nav',
        short_name: 'Indoor Nav',
        description: 'Mappedin indoor wayfinding with real-time Blue Dot',
        theme_color: '#0f172a',
        background_color: '#0f172a',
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
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Activate new SW immediately so deploys aren't stuck behind an old tab.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json,woff2}'],
        navigateFallbackDenylist: [/^\/ar\//],
        // The AR engine (~6.6 MB for SLAM) is fetched on first AR use, not at PWA install.
        globIgnores: ['**/ar/vendor/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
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
              expiration: { maxEntries: 24, maxAgeSeconds: 60 * 60 * 24 * 14 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Versioned, hash-verified engine files: cache once, never revalidate.
            urlPattern: /\/ar\/vendor\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ar-engine-vendor',
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 365 },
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
