import { createHmac } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/** Everything that is not the public internet. An app's address must never lead back into the network of this server. */
const closed = new net.BlockList();
for (const [address, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) closed.addSubnet(address, bits, 'ipv4');
/** Of the newer addresses only 2000::/3 is public, without the parts that wrap an older address or are examples. */
const open6 = new net.BlockList();
open6.addSubnet('2000::', 3, 'ipv6');
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) closed.addSubnet(address, bits, 'ipv6');
export const isPublic = (address: string): boolean => {
  const family = net.isIP(address);
  return family === 4 ? !closed.check(address, 'ipv4') : family === 6 ? open6.check(address, 'ipv6') && !closed.check(address, 'ipv6') : false;
};

export class SendError extends Error {
  readonly problem: string;
  readonly status: number | null;
  /** Trying again changes nothing. */
  readonly permanent: boolean;
  constructor(problem: string, { status = null, permanent = false }: { status?: number | null; permanent?: boolean } = {}) {
    super(problem);
    this.problem = problem;
    this.status = status;
    this.permanent = permanent;
  }
}

/** A reason to refuse an address before anything is sent. The network behind the name is checked again with every request. */
export function badAddress(text: string, local: boolean): string | null {
  const url = URL.parse(text);
  if (!url) return 'Enter a complete address.';
  if (url.username || url.password || url.hash) return 'Leave out names, passwords and the part after #.';
  if (local) return null;
  if (url.protocol !== 'https:') return 'Use an address that begins with https://.';
  if (url.port) return 'Use the usual port.';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) || !host.includes('.') || /\.(localhost|local|internal|home\.arpa)$/i.test(host)) return 'Use a public name, not an address inside a network.';
  return null;
}

/** `v1=` for the current secret and once more for the earlier one while it is still accepted. */
export const sign = (body: string, at: number, secrets: readonly string[]): string => secrets.map((secret) => `v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`).join(',');

const LIMIT = 64_000;
/** One request without following redirects. The address is resolved once, checked, and that same address is used. */
export function send(address: string, { method = 'POST', body = '', headers = {}, local = false, timeoutMs = 10_000 }: { method?: 'GET' | 'POST'; body?: string | Buffer; headers?: Record<string, string>; local?: boolean; timeoutMs?: number }): Promise<{ status: number; text: string }> {
  const refused = badAddress(address, local);
  if (refused) return Promise.reject(new SendError('address_refused', { permanent: true }));
  const url = new URL(address);
  const lookup: net.LookupFunction = (host, options, done) =>
    dns.lookup(host, { ...options, all: true }, (error, found) => {
      if (error) return done(error, '', 0);
      if (!found.length || (!local && !found.every((item) => isPublic(item.address)))) return done(new SendError('address_refused', { permanent: true }), '', 0);
      if (options.all) (done as unknown as (error: null, all: typeof found) => void)(null, found);
      else done(null, found[0]!.address, found[0]!.family);
    });
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      { method, agent: false, lookup, signal: AbortSignal.timeout(timeoutMs), headers: { ...(method === 'POST' ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}), 'user-agent': 'ThreadBuz-Apps/1', ...headers } },
      (response) => {
        const status = response.statusCode ?? 0;
        const parts: Buffer[] = [];
        let size = 0;
        response.on('data', (part: Buffer) => {
          size += part.length;
          if (size > LIMIT) response.destroy(new SendError('answer_too_long', { status, permanent: true }));
          else parts.push(part);
        });
        response.on('error', fail);
        response.on('end', () => {
          if (status >= 200 && status < 300) resolve({ status, text: Buffer.concat(parts).toString('utf8') });
          // Busy or broken is worth another try. A refusal is not, and we never follow to another address.
          else reject(new SendError(status >= 300 && status < 400 ? 'redirect' : 'refused', { status, permanent: status < 500 && status !== 408 && status !== 429 }));
        });
      },
    );
    const fail = (error: Error & { code?: string }) =>
      reject(error instanceof SendError ? error : new SendError(error.name === 'TimeoutError' || error.name === 'AbortError' ? 'timeout' : String(error.code ?? 'no_connection').toLowerCase().slice(0, 60)));
    request.on('error', fail);
    request.end(method === 'POST' ? body : undefined);
  });
}
