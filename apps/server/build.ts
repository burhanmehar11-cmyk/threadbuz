/** Bundles the server, worker and operator commands. Dependencies stay external and come from node_modules. */
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
rmSync(at('dist'), { recursive: true, force: true });
await build({
  entryPoints: { main: at('src/main.ts'), worker: at('src/worker/main.ts'), operator: at('src/cli/operator.ts') },
  outdir: at('dist'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  // Workspace packages are bundled. Everything else is a real package.
  packages: 'external',
  alias: { '@threadbuz/contracts': at('../../packages/contracts/src/index.ts'), '@threadbuz/db': at('../../packages/db/src/index.ts') },
  logLevel: 'info',
});
cpSync(at('../../packages/db/migrations'), at('dist/migrations'), { recursive: true });
