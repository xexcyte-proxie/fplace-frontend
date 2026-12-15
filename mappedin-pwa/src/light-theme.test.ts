import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The app has a light theme only: every page opts out of automatic dark mode,
// including browsers that force-darken pages (Samsung Internet, Chrome Android).
const root = new URL('../', import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), 'utf8');

function filesUnder(dir: string, ext: string[]): string[] {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'vendor' || name === 'node_modules') return [];
    if (statSync(join(root, path)).isDirectory()) return filesUnder(path, ext);
    return ext.some((e) => name.endsWith(e)) ? [path] : [];
  });
}

describe('light theme only', () => {
  it.each(['index.html', '../ar-nav/index.html', 'public/legal/terms.html'])(
    '%s declares color-scheme "only light"',
    (page) => {
      expect(read(page)).toContain('<meta name="color-scheme" content="only light" />');
    },
  );

  it('sets color-scheme "only light" on the app and AR roots', () => {
    expect(read('src/styles.css')).toMatch(/:root \{[^}]*color-scheme: only light;/);
    expect(read('../ar-nav/css/ar.css')).toMatch(/:root \{[^}]*color-scheme: only light;/);
  });

  it('has no dark-mode switch anywhere in app or AR styles and code', () => {
    const files = [
      ...filesUnder('src', ['.css', '.ts']).filter((f) => !f.endsWith('.test.ts')),
      ...filesUnder('../ar-nav', ['.css', '.js', '.html']),
      'index.html',
    ];
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) {
      const text = read(file);
      expect(text, file).not.toMatch(/prefers-color-scheme\s*:\s*dark/i);
      expect(text, file).not.toMatch(/color-scheme:\s*(dark|light dark|normal)/i);
    }
  });
});
