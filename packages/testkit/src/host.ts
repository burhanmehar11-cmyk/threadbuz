import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { HostMessage } from './host-process.ts';

export interface HostOptions {
  /** The module the platform would run. Its default export is a server that doesn't listen yet. */
  entry: URL;
  /** Everything the process may know. Nothing is passed on from this one. */
  env: Record<string, string>;
  /** Modules to load first, such as stand-ins for other companies' servers. */
  imports?: URL[];
}
export interface Host {
  url: string;
  /** Open requests and sockets, and work the entry asked the platform to wait for. At zero the platform stops the process. */
  busy: () => number;
  /** Stops the process in the middle of whatever it does. Its timers and connections stand still too. */
  freeze: () => void;
  thaw: () => void;
  /** What it wrote so far. */
  output: () => string;
  stop: () => Promise<void>;
}

/** One instance of a function on a platform that puts it to sleep between requests. */
export async function startHost({ entry, env, imports = [] }: HostOptions): Promise<Host> {
  const file = fileURLToPath(new URL('./host-process.ts', import.meta.url));
  const child = spawn(process.execPath, [...imports.flatMap((module) => ['--import', module.href]), file, entry.href], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = '';
  for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
  let busy = 0;
  const port = await new Promise<number>((resolve, reject) => {
    child.on('message', (message: HostMessage) => ('port' in message ? resolve(message.port) : (busy = message.busy)));
    child.once('exit', (code) => reject(new Error(`The function ended with ${code}:\n${output}`)));
  });
  return {
    url: `http://127.0.0.1:${port}`,
    busy: () => busy,
    freeze: () => void child.kill('SIGSTOP'),
    thaw: () => void child.kill('SIGCONT'),
    output: () => output,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const gone = once(child, 'exit');
      child.kill('SIGKILL');
      await gone;
    },
  };
}
