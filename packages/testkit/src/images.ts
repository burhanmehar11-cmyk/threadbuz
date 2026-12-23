import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const docker = (...args: string[]) => promisify(execFile)('docker', args, { timeout: 300_000 });

/** The same official images in three places. Each limits how much it hands out, counted for everybody behind one address. */
const OFFICIAL = ['public.ecr.aws/docker/library', 'mirror.gcr.io/library', 'docker.io/library'] as const;
export const postgresImages = (tag: string): string[] => OFFICIAL.map((place) => `${place}/postgres:${tag}`);
export const mailpitImages = (tag: string): string[] => ['ghcr.io', 'docker.io'].map((place) => `${place}/axllent/mailpit:${tag}`);

/** The first of these names that is on this machine, or else the first that can be fetched. */
export async function haveImage(names: readonly string[]): Promise<string> {
  for (const name of names) if (await docker('image', 'inspect', '--format', '{{.Id}}', name).then(() => true, () => false)) return name;
  const refusals: string[] = [];
  for (const name of names) {
    try {
      await docker('pull', '--quiet', name);
      return name;
    } catch (error) {
      const said = (error as { stderr?: string }).stderr?.trim().split('\n').at(-1);
      refusals.push(`${name}: ${said || (error as Error).message}`);
    }
  }
  throw new Error(`No image could be fetched.\n${refusals.join('\n')}`);
}
