/**
 * Collects the license texts of every package that ships with ThreadBuz into the web build, and
 * fails if a license appears that has not been reviewed. Runs as part of `pnpm build`.
 *
 * Reads the installed packages themselves. `pnpm licenses` needs pnpm's own store, which hosts
 * that restore node_modules from a build cache do not have.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.ts';

// LGPL covers only the libvips binary that sharp loads as a separate shared library. OFL covers the typeface, which keeps its name.
const REVIEWED = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'MPL-2.0', 'CC0-1.0', 'Unlicense', 'OFL-1.1', 'LGPL-3.0-or-later']);

interface Manifest {
  name: string;
  version: string;
  private?: boolean;
  homepage?: string;
  license?: string | { type?: string };
  licenses?: { type?: string }[];
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
interface Entry {
  name: string;
  version: string;
  license: string;
  homepage: string;
  dir: string;
}

/** Finds a package the way Node does: in the nearest node_modules above the one that needs it. */
function locate(name: string, from: string): string | null {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(path.join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dir === path.dirname(dir)) return null;
  }
}
const licenseOf = ({ license, licenses }: Manifest) => (typeof license === 'string' ? license : (license?.type ?? licenses?.map((item) => item.type).join(' OR '))) || 'Unknown';

const found = new Map<string, Entry>();
const visited = new Set<string>();
const missing: string[] = [];
const queue = ['apps/web', 'apps/server'].map((dir) => path.join(ROOT, dir));
for (let dir = queue.pop(); dir; dir = queue.pop()) {
  if (visited.has(dir)) continue;
  visited.add(dir);
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as Manifest;
  // Packages of this repository are not third-party software, but what they use is.
  if (dir.includes(`${path.sep}node_modules${path.sep}`)) {
    found.set(`${manifest.name}@${manifest.version}`, { name: manifest.name, version: manifest.version, license: licenseOf(manifest), homepage: manifest.homepage ?? '', dir });
  }
  for (const name of new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})])) {
    const next = locate(name, dir);
    if (next) queue.push(next);
    // Optional packages for other systems and unused peers are not installed.
    else if (manifest.dependencies?.[name] && !manifest.optionalDependencies?.[name]) missing.push(`${name}, needed by ${manifest.name}`);
  }
}
if (missing.length) throw new Error(`Not installed: ${missing.join('; ')}. Run pnpm install.`);

const entries = [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const unreviewed = entries.filter((entry) => !REVIEWED.has(entry.license));
if (unreviewed.length) {
  console.error(`Unreviewed licenses: ${unreviewed.map((entry) => `${entry.name} (${entry.license})`).join(', ')}`);
  process.exit(1);
}

const textOf = (dir: string) => {
  const file = readdirSync(dir).find((name) => /^(licen[cs]e|copying|notice)/i.test(name));
  return file ? readFileSync(path.join(dir, file), 'utf8').trim() : null;
};
const byText = new Map<string, string[]>();
for (const entry of entries) {
  const text = textOf(entry.dir) ?? `Licensed under ${entry.license}. ${entry.homepage}`.trim();
  byText.set(text, [...(byText.get(text) ?? []), `${entry.name} ${entry.version} (${entry.license})`]);
}
const output = [
  'ThreadBuz includes the following open source software. Thank you to everyone who maintains it.',
  ...[...byText].map(([text, labels]) => `${'='.repeat(80)}\n${labels.join('\n')}\n${'-'.repeat(80)}\n${text}`),
].join('\n\n');
const target = path.join(ROOT, 'apps/web/dist');
if (!existsSync(target)) throw new Error('Build the web client first.');
writeFileSync(path.join(target, 'licenses.txt'), `${output}\n`);
console.log(`Licenses of ${entries.length} packages were collected and all are reviewed.`);
