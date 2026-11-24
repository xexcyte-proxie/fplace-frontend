/**
 * Self-hosted AR engine files. ar-nav/vendor.json is the single committed source of
 * truth: exact package versions, the served directory, and a SHA-256 for every file.
 * Files are copied unmodified (the 8th Wall engine licence forbids altered copies).
 *
 *   node scripts/ar-vendor.mjs manifest   # regenerate vendor.json after an intentional upgrade
 *   node scripts/ar-vendor.mjs verify     # fail if node_modules differs from vendor.json
 */
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pwaRoot = fileURLToPath(new URL('../', import.meta.url));
export const manifestPath = path.resolve(pwaRoot, '../ar-nav/vendor.json');

const PACKAGES = [
  { name: '@8thwall/engine-binary', dir: '8thwall-engine' },
  { name: '@8thwall/xrextras', dir: '8thwall-xrextras' },
];

export function packageDist(name) {
  return path.join(pwaRoot, 'node_modules', name, 'dist');
}

async function listFiles(root, rel = '') {
  const out = [];
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const child = path.posix.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...await listFiles(root, child));
    else out.push(child);
  }
  return out.sort();
}

async function sha256(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function installedVersion(name) {
  const pkg = JSON.parse(await readFile(path.join(pwaRoot, 'node_modules', name, 'package.json'), 'utf8'));
  return pkg.version;
}

export async function readManifest() {
  return JSON.parse(await readFile(manifestPath, 'utf8'));
}

export async function writeManifest() {
  const packages = [];
  for (const { name, dir } of PACKAGES) {
    const version = await installedVersion(name);
    const dist = packageDist(name);
    const files = {};
    for (const file of await listFiles(dist)) files[file] = await sha256(path.join(dist, file));
    packages.push({ name, version, servedDir: `vendor/${dir}-${version}`, files });
  }
  await writeFile(manifestPath, `${JSON.stringify({ schemaVersion: 1, packages }, null, 2)}\n`);
  return packages;
}

/** Throws unless every installed file matches vendor.json exactly (no extra, missing or changed files). */
export async function verifyVendor() {
  const { packages } = await readManifest();
  for (const entry of packages) {
    const version = await installedVersion(entry.name);
    if (version !== entry.version) throw new Error(`${entry.name}: installed ${version}, vendor.json pins ${entry.version}`);
    const dist = packageDist(entry.name);
    const actual = await listFiles(dist);
    const expected = Object.keys(entry.files).sort();
    if (actual.join('\n') !== expected.join('\n')) throw new Error(`${entry.name}: file list differs from vendor.json`);
    for (const file of actual) {
      if (await sha256(path.join(dist, file)) !== entry.files[file]) throw new Error(`${entry.name}: ${file} hash differs from vendor.json`);
    }
  }
  return packages;
}

/** Verify, then copy each package's dist unmodified to <destination>/<servedDir>. */
export async function copyVendor(destination) {
  const packages = await verifyVendor();
  for (const entry of packages) {
    const target = path.join(destination, entry.servedDir);
    await mkdir(target, { recursive: true });
    await cp(packageDist(entry.name), target, { recursive: true });
  }
  return packages;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2];
  if (command === 'manifest') {
    const packages = await writeManifest();
    console.log(`Wrote ${path.relative(process.cwd(), manifestPath)}: ${packages.map(p => `${p.name}@${p.version}`).join(', ')}`);
  } else if (command === 'verify') {
    const packages = await verifyVendor();
    console.log(`AR vendor verified: ${packages.map(p => `${p.name}@${p.version}`).join(', ')}`);
  } else {
    console.error('Usage: node scripts/ar-vendor.mjs <manifest|verify>');
    process.exit(1);
  }
}
