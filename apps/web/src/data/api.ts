import { PAGE_USER, UPLOAD_ID, UPLOAD_NAME, type ErrorBody, type ErrorCode, type FileRef } from '@threadbuz/contracts';

/** `offline` means no answer arrived. Whether the server acted is unknown, so only repeatable requests are retried. */
export type FailureCode = ErrorCode | 'offline';

export class ApiError extends Error {
  readonly code: FailureCode;
  readonly status: number;
  readonly fields: Readonly<Record<string, string>>;
  readonly retryAfter: number | null;
  readonly requestId: string | null;
  constructor(code: FailureCode, message: string, detail: { status?: number; fields?: Record<string, string>; retryAfter?: number; requestId?: string } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = detail.status ?? 0;
    this.fields = detail.fields ?? {};
    this.retryAfter = detail.retryAfter ?? null;
    this.requestId = detail.requestId ?? null;
  }
  /** Trying the same request again later may work. */
  get passing(): boolean {
    return this.code === 'offline' || this.code === 'unavailable' || this.code === 'rate_limited' || this.code === 'internal';
  }
}
export const isCode = (error: unknown, ...codes: FailureCode[]): boolean => error instanceof ApiError && codes.includes(error.code);
export const messageOf = (error: unknown): string => (error instanceof ApiError ? error.message : 'Something went wrong. Try again.');

const signedOut = new Set<() => void>();
export const onSignedOut = (listener: () => void): (() => void) => {
  signedOut.add(listener);
  return () => signedOut.delete(listener);
};

const TIMEOUT_MS = 25_000;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface Options {
  signal?: AbortSignal | undefined;
  /** Lets a short request finish while the page is closing. */
  keepalive?: boolean;
}

export function parseFailure(status: number, text: string): ApiError {
  let body: Partial<ErrorBody> | null = null;
  try {
    body = JSON.parse(text) as Partial<ErrorBody>;
  } catch {
    // Not from our server, for example a gateway page.
  }
  const error = body?.error;
  if (error) return new ApiError(error.code, error.message, { status, ...(error.fields ? { fields: error.fields } : {}), ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}), ...(error.requestId ? { requestId: error.requestId } : {}) });
  return status === 413
    ? new ApiError('too_large', 'That’s too large.', { status })
    : new ApiError(status >= 500 ? 'unavailable' : 'bad_request', 'The server didn’t answer properly. Try again shortly.', { status });
}

async function request<T>(pageUser: string | null, method: Method, path: string, body?: unknown, { signal, keepalive }: Options = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (pageUser) headers[PAGE_USER] = pageUser;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const limit = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  let text: string;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(keepalive ? { keepalive } : {}),
    });
    text = await response.text();
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('offline', navigator.onLine ? 'The server can’t be reached. Try again.' : 'You’re offline. Check your connection.');
  }
  if (response.ok) return (text ? JSON.parse(text) : undefined) as T;
  throw refusal(pageUser, response.status, text);
}
function refusal(pageUser: string | null, status: number, text: string): ApiError {
  const failure = parseFailure(status, text);
  // Only for what was asked in the name of an account. The question who is signed in is asked without one, and if its own
  // answer led back here, it would be asked again without end.
  if (pageUser && failure.code === 'unauthenticated') signedOut.forEach((listener) => listener());
  return failure;
}

export interface UploadOptions {
  /** Names this upload. Sending it again under the same name can't store a second copy. */
  id: string;
  signal: AbortSignal;
  /** Between 0 and 1. */
  onProgress: (fraction: number) => void;
}
const UPLOAD_TIMEOUT_MS = 300_000;
/** Sends one file as it is. This older interface is the only one that tells how far it has come. */
function send(pageUser: string | null, path: string, file: File, { id, signal, onProgress }: UploadOptions): Promise<FileRef> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error);
    const request = new XMLHttpRequest();
    request.open('POST', `/api/v1${path}`);
    request.timeout = UPLOAD_TIMEOUT_MS;
    request.setRequestHeader('content-type', file.type);
    request.setRequestHeader(UPLOAD_ID, id);
    request.setRequestHeader(UPLOAD_NAME, encodeURIComponent(file.name.toWellFormed()));
    if (pageUser) request.setRequestHeader(PAGE_USER, pageUser);
    request.upload.onprogress = (event) => onProgress(event.loaded / Math.max(1, event.total));
    request.onload = () => (request.status < 300 ? resolve(JSON.parse(request.responseText) as FileRef) : reject(refusal(pageUser, request.status, request.responseText)));
    request.onerror = request.ontimeout = () => reject(new ApiError('offline', navigator.onLine ? 'The upload was interrupted.' : 'You’re offline.'));
    request.onabort = () => reject(signal.reason as Error);
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.send(file);
  });
}

export interface Api {
  get: <T>(path: string, options?: Options) => Promise<T>;
  post: <T = unknown>(path: string, body?: unknown, options?: Options) => Promise<T>;
  put: <T = unknown>(path: string, body?: unknown, options?: Options) => Promise<T>;
  patch: <T = unknown>(path: string, body?: unknown, options?: Options) => Promise<T>;
  del: <T = unknown>(path: string, options?: Options) => Promise<T>;
  upload: (path: string, file: File, options: UploadOptions) => Promise<FileRef>;
}

/**
 * Requests made on behalf of one account. The server refuses them if someone else has signed in to this
 * browser since, so a tab left open can never act as another person. `answered` hears how each of them ended.
 */
export function apiAs(userId: string | null, base = '', answered: (failure: FailureCode | null) => void = () => undefined): Api {
  const heard = async <T>(answer: Promise<T>): Promise<T> => {
    try {
      const result = await answer;
      answered(null);
      return result;
    } catch (error) {
      if (error instanceof ApiError) answered(error.code);
      throw error;
    }
  };
  const ask = <T>(method: Method, path: string, body?: unknown, options?: Options) => heard(request<T>(userId, method, base + path, body, options));
  return {
    get: (path, options) => ask('GET', path, undefined, options),
    post: (path, body = {}, options) => ask('POST', path, body, options),
    put: (path, body = {}, options) => ask('PUT', path, body, options),
    patch: (path, body = {}, options) => ask('PATCH', path, body, options),
    del: (path, options) => ask('DELETE', path, undefined, options),
    upload: (path, file, options) => heard(send(userId, base + path, file, options)),
  };
}
/** For pages that work without an account, and for finding out who is signed in. */
export const api = apiAs(null);
