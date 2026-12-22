/**
 * Collects the license texts of every package that ships with ThreadBuz into the web build, and
 * fails if a license appears that has not been reviewed. Runs as part of `pnpm build`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.ts';

// LGPL covers only the libvips binary that sharp loads as a separate shared library.
const REVIEWED = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'MPL-2.0', 'CC0-1.0', 'Unlicense', 'LGPL-3.0-or-later']);

interface Entry {
  name: string;
  versions: string[];
  paths: string[];
  license: string;
  homepage?: string;
}
const pnpm = process.env.npm_execpath;
const args = ['licenses', 'list', '--prod', '--json', '--filter', '@threadbuz/web', '--filter', '@threadbuz/server'];
const raw = pnpm?.endsWith('js') ? execFileSync(process.execPath, [pnpm, ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }) : execFileSync('pnpm', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const entries = Object.values(JSON.parse(raw) as Record<string, Entry[]>).flat().sort((a, b) => a.name.localeCompare(b.name));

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
  const label = `${entry.name} ${entry.versions.join(', ')} (${entry.license})`;
  const text = textOf(entry.paths[0]!) ?? `Licensed under ${entry.license}. ${entry.homepage ?? ''}`.trim();
  byText.set(text, [...(byText.get(text) ?? []), label]);
}
const output = [
  'ThreadBuz includes the following open source software. Thank you to everyone who maintains it.',
  ...[...byText].map(([text, labels]) => `${'='.repeat(80)}\n${labels.join('\n')}\n${'-'.repeat(80)}\n${text}`),
].join('\n\n');
const target = path.join(ROOT, 'apps/web/dist');
if (!existsSync(target)) throw new Error('Build the web client first.');
writeFileSync(path.join(target, 'licenses.txt'), `${output}\n`);
console.log(`Licenses of ${entries.length} packages were collected and all are reviewed.`);
