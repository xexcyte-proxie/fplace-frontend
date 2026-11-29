import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node ESM build script without type declarations.
import { verifyVendor } from '../../scripts/ar-vendor.mjs';

const arNav = path.resolve(__dirname, '../../../ar-nav');
const pwa = path.resolve(__dirname, '../..');
const manifest = JSON.parse(readFileSync(path.join(arNav, 'vendor.json'), 'utf8')) as {
  packages: Array<{ name: string; version: string; servedDir: string; files: Record<string, string> }>;
};

type Spec = { key: string; src: string; integrity?: string; preloadChunks?: string };
function loadLoader(secure = true) {
  const appended: Array<Record<string, unknown>> = [];
  const window: Record<string, unknown> = { isSecureContext: secure };
  const document = {
    querySelector: (sel: string) => (appended.some(s => sel.includes(`"${String((s.dataset as Record<string, string>).fplacesXr)}"`)) ? {} : null),
    createElement: () => ({ dataset: {} }),
    head: { appendChild: (node: Record<string, unknown>) => appended.push(node) },
  };
  vm.runInNewContext(readFileSync(path.join(arNav, 'js/engine-loader.js'), 'utf8'), { window, document, console });
  return { loader: window.FplacesEngineLoader as { engine: { version: string; scripts: Spec[] }; inject(r: string): boolean }, appended };
}
const sri = (file: string) => `sha384-${createHash('sha384').update(readFileSync(file)).digest('base64')}`;

describe('self-hosted AR engine', () => {
  it('installed packages match vendor.json exactly', async () => {
    await expect(verifyVendor()).resolves.toHaveLength(3);
    expect(manifest.packages.map(p => `${p.name}@${p.version}`)).toEqual(['@8thwall/engine-binary@1.0.0', '@8thwall/xrextras@1.0.0', '@mediapipe/tasks-vision@1.2.3']);
  });

  it('loader versions, paths and integrity hashes agree with the vendored files', () => {
    const { loader } = loadLoader();
    for (const spec of loader.engine.scripts.filter(s => s.src.startsWith('./vendor/'))) {
      const pkg = manifest.packages.find(p => spec.src.startsWith(`./${p.servedDir}/`));
      expect(pkg, spec.src).toBeDefined();
      const rel = spec.src.slice(`./${pkg!.servedDir}/`.length);
      expect(pkg!.files[rel], rel).toBeDefined();
      expect(spec.integrity).toBe(sri(path.join(pwa, 'node_modules', pkg!.name, 'dist', rel)));
    }
    expect(loader.engine.version).toBe(manifest.packages[0].version);
  });

  it('index.html preloads the same engine file with the same integrity', () => {
    const html = readFileSync(path.join(arNav, 'index.html'), 'utf8');
    const { loader } = loadLoader();
    const xr8 = loader.engine.scripts.find(s => s.key === 'xr8')!;
    expect(html).toContain(`href="${xr8.src}"`);
    expect(html).toContain(`integrity="${xr8.integrity}"`);
    expect(html).toContain('./js/engine-loader.js');
  });

  it('no hosted-platform or CDN engine references remain in ar-nav', () => {
    const files = ['index.html', 'config.js', ...readdirSync(path.join(arNav, 'js')).map(f => `js/${f}`)];
    for (const file of files) {
      const text = readFileSync(path.join(arNav, file), 'utf8');
      expect(text, file).not.toMatch(/apps\.8thwall\.com|eighthWallAppKey|jsdelivr\.net\/npm\/@8thwall/);
    }
  });

  it('injects three, xrextras and the engine once, in order, with integrity on vendored files', () => {
    const { loader, appended } = loadLoader();
    expect(appended.map(s => (s.dataset as Record<string, string>).fplacesXr)).toEqual(['three', 'xrextras', 'xr8']);
    expect(appended[2]).toMatchObject({ integrity: loader.engine.scripts[2].integrity });
    expect((appended[2].dataset as Record<string, string>).preloadChunks).toBe('slam');
    expect(loader.inject('again')).toBe(false);
    expect(appended).toHaveLength(3);
  });

  it('does not load the engine in an insecure context', () => {
    expect(loadLoader(false).appended).toHaveLength(0);
  });
});

it('the PWA expects the same AR build id the AR page reports (otherwise the preloaded AR page is never activated)', () => {
  const arConfig = readFileSync(path.join(arNav, 'config.js'), 'utf8').match(/buildId:\s*"([^"]+)"/)![1];
  const pwaConfig = readFileSync(path.join(pwa, 'src/config.ts'), 'utf8').match(/arBuildId:[^']*'([^']+)'/)![1];
  expect(pwaConfig).toBe(arConfig);
});
