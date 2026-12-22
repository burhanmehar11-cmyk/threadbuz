/**
 * Runs an entry the way a platform such as Vercel does: it passes requests on, stays awake for what the entry asks it to
 * wait for, and tells the test how much is still going on. Started by host.ts, in a process of its own.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export type HostMessage = { port: number } | { busy: number };
const tell = (message: HostMessage) => void process.send?.(message);

let busy = 0;
const waitUntil = (work: Promise<unknown>) => {
  tell({ busy: ++busy });
  void work.finally(() => tell({ busy: --busy }));
};
Object.assign(globalThis, { [Symbol.for('@vercel/request-context')]: { get: () => ({ waitUntil }) } });

const { default: entry } = (await import(process.argv[2]!)) as { default: Server };
const front = createServer((request, response) => {
  waitUntil(new Promise((resolve) => response.once('close', resolve)));
  entry.emit('request', request, response);
});
front.on('upgrade', (request, socket, head) => {
  waitUntil(new Promise((resolve) => socket.once('close', resolve)));
  entry.emit('upgrade', request, socket, head);
});
front.listen(0, '127.0.0.1', () => tell({ port: (front.address() as AddressInfo).port }));
