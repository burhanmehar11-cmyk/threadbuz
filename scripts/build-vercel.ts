/** Builds everything a Vercel deployment needs. The public pages have to know their address and whether signing in works there. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { siteOn } from '../apps/server/src/hosting/vercel-env.ts';
import { ROOT } from './env.ts';

const run = (folder: string, file: string, env: Record<string, string | undefined> = {}) => {
  const { status } = spawnSync(process.execPath, [file], { cwd: path.join(ROOT, folder), stdio: 'inherit', env: { ...process.env, ...env } });
  if (status !== 0) process.exit(status ?? 1);
};
run('apps/web', 'site/build.ts', siteOn(process.env));
run('.', 'scripts/notices.ts');
run('apps/server', 'build-vercel.ts');
