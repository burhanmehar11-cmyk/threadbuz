/**
 * Builds the web client: the private application and a client's review as one document each, and every public page as finished HTML.
 * Which public pages exist and what they offer is decided here, from settings, and can't be changed by a visitor.
 */
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { SiteManifest } from '@threadbuz/contracts';
import { build, type Manifest, type Plugin } from 'vite';
import type { Released } from '../src/marketing/content/released.ts';
import type * as Renderer from '../src/marketing/render.tsx';
import type { Assets } from '../src/marketing/seo/head.ts';
import { resolveSettings, SettingsError } from '../src/marketing/settings.ts';

const WEB = fileURLToPath(new URL('..', import.meta.url));
const CLIENT = 'src/marketing/client.tsx';

export interface BuildOptions {
  env: Record<string, string | undefined>;
  out: string;
  today?: string;
  released?: Released;
  log?: (line: string) => void;
  /** For tests that stand in for a later state of the content. */
  plugins?: Plugin[];
}

/** The files a script always loads with it, itself first. */
function scripts(manifest: Manifest, key: string, seen = new Set<string>()): string[] {
  if (seen.has(key)) return [];
  seen.add(key);
  const chunk = manifest[key]!;
  return [`/${chunk.file}`, ...(chunk.imports ?? []).flatMap((next) => scripts(manifest, next, seen))];
}

export async function buildSite({ env, out, today = new Date().toISOString().slice(0, 10), released, log = () => undefined, plugins = [] }: BuildOptions): Promise<SiteManifest> {
  const { settings, notes } = resolveSettings(env, { today, ...(released ? { released } : {}) });
  for (const note of notes) log(note);
  const shared = { root: WEB, configFile: path.join(WEB, 'vite.config.ts'), logLevel: 'warn' as const, mode: 'production' };
  const work = path.join(WEB, 'node_modules/.site', randomUUID());
  try {
    await build({ ...shared, define: { __ANALYTICS_TEST__: settings.analytics === 'test' }, build: { outDir: out, emptyOutDir: true, manifest: true } });
    // The renderer knows about drafts and unapproved terms, so it is thrown away after use.
    await build({ ...shared, plugins, build: { outDir: work, emptyOutDir: true, copyPublicDir: false, ssr: 'src/marketing/render.tsx', ssrEmitAssets: true }, ssr: { noExternal: true } });

    const manifestFile = path.join(out, '.vite/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Manifest;
    rmSync(path.dirname(manifestFile), { recursive: true });
    const [entry, ...preload] = scripts(manifest, CLIENT);
    const assets: Assets = {
      entry: entry!,
      preload,
      styles: (manifest[CLIENT]!.css ?? []).map((file) => `/${file}`),
      islands: Object.fromEntries((manifest[CLIENT]!.dynamicImports ?? []).map((key) => [path.basename(key, '.tsx'), scripts(manifest, key).filter((file) => file !== entry && !preload.includes(file))])),
    };
    // Pictures that only finished pages show. The renderer's own scripts lie next to them and stay behind.
    if (existsSync(path.join(work, 'assets'))) cpSync(path.join(work, 'assets'), path.join(out, 'assets'), { recursive: true, filter: (file) => !file.endsWith('.js') });

    const { renderSite } = (await import(pathToFileURL(path.join(work, 'render.js')).href)) as typeof Renderer;
    const site = renderSite(settings, assets);
    const write = (file: string, body: string) => {
      const target = path.join(out, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, body);
    };
    for (const page of site.pages) write(page.file, page.html);
    for (const { file, body } of site.files) write(file, body);
    const result: SiteManifest = {
      origin: settings.origin,
      mode: settings.mode,
      review: settings.review,
      signin: settings.signin,
      signup: settings.signup,
      pages: Object.fromEntries(site.pages.map((page) => [page.path, { file: page.file, index: page.index }])),
    };
    write('site.json', `${JSON.stringify(result, null, 2)}\n`);
    log(`${site.pages.length} public pages for ${settings.origin}, mode ${settings.mode}${settings.review ? ', with drafts for review on this machine' : ''}.`);
    return result;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    await buildSite({ env: process.env, out: path.join(WEB, 'dist'), log: console.log });
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
