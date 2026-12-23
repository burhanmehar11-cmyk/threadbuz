import { LIMITS, PICTURE_TYPES, SOUND_TYPES, type FileRef } from '@threadbuz/contracts';
import { Store } from '../lib/store.ts';
import { ApiError, messageOf, type UploadOptions } from './api.ts';

export interface Attachment {
  /** Also names the upload, so trying again can't store it twice. */
  key: string;
  file: File;
  /** Shows the picture from this browser, without asking the server. */
  url: string;
  state: 'uploading' | 'ready' | 'failed';
  progress: number;
  /** It was too large, so a smaller copy goes out. */
  smaller: boolean;
  error?: string;
  ref?: FileRef;
}
export interface Uploader {
  upload: (file: File, options: UploadOptions) => Promise<FileRef>;
  /** Takes back a stored file that was never sent. */
  discard: (fileId: string) => void;
  /** The most bytes the server takes. */
  limit: () => number;
}

const AT_ONCE = 2;
/** Pictures this browser has just sent. Showing them needs no download. */
const KEPT = 24;
const kept = new Map<string, string>();
export const localPicture = (fileId: string): string | undefined => kept.get(fileId);
function keep(fileId: string, url: string): void {
  kept.set(fileId, url);
  for (const [id, oldest] of kept) {
    if (kept.size <= KEPT) return;
    kept.delete(id);
    URL.revokeObjectURL(oldest);
  }
}
export function forgetPictures(): void {
  kept.forEach((url) => URL.revokeObjectURL(url));
  kept.clear();
}

const megabytes = (bytes: number) => `${Math.floor(bytes / 1_048_576)} MB`;
const isPicture = (file: File) => [...PICTURE_TYPES, ...SOUND_TYPES].some((type) => type === file.type);
/** A camera's photo loses nothing anyone would miss. In a design every pixel can matter, so it is never changed here. */
const mayShrink = (file: File) => file.type === 'image/jpeg';

/** The photo itself if the server takes it, otherwise a copy small enough. */
async function fit(file: File, limit: number): Promise<File> {
  if (!mayShrink(file) || file.size <= Math.min(limit, 2_000_000)) return file;
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new ApiError('unsupported_media', 'This picture can’t be read.');
  try {
    const pixels = picture.width * picture.height;
    if (file.size <= limit && pixels <= LIMITS.picturePixels) return file;
    for (const most of [12_000_000, 6_000_000, 3_000_000, 1_500_000]) {
      const scale = Math.min(1, Math.sqrt(most / pixels));
      const canvas = new OffscreenCanvas(Math.round(picture.width * scale), Math.round(picture.height * scale));
      canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const copy = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      if (copy.size <= limit) return new File([copy], file.name, { type: copy.type });
    }
  } finally {
    picture.close();
  }
  throw new ApiError('too_large', `Larger than ${megabytes(limit)}.`);
}

/**
 * Pictures waiting to go out with the next message of one conversation. Each is uploaded as soon as it is added, two at
 * a time. They stay while the workspace is open, so looking something up in another channel costs nothing.
 */
export class Attachments extends Store<{ items: readonly Attachment[] }> {
  readonly #uploader: Uploader;
  readonly #running = new Map<string, AbortController>();

  constructor(uploader: Uploader) {
    super({ items: [] });
    this.#uploader = uploader;
  }

  /** Takes what can be sent and says what is wrong with the rest. */
  add(files: readonly File[]): string[] {
    const problems: string[] = [];
    const limit = this.#uploader.limit();
    let room = LIMITS.filesPerMessage - this.state.items.length;
    const added: Attachment[] = [];
    for (const file of files) {
      const name = file.name || 'That file';
      if (!isPicture(file)) problems.push(`${name} isn’t supported. Use PNG, JPEG or WebP.`);
      else if (!file.size) problems.push(`${name} is empty.`);
      else if (file.size > limit && !mayShrink(file)) problems.push(`${name} is larger than ${megabytes(limit)}.`);
      else if (room-- > 0) added.push({ key: crypto.randomUUID(), file, url: URL.createObjectURL(file), state: 'uploading', progress: 0, smaller: false });
    }
    if (room < 0) problems.push(`Attach up to ${LIMITS.filesPerMessage} pictures to a message.`);
    this.set({ items: [...this.state.items, ...added] });
    this.#next();
    return problems;
  }
  retry(key: string): void {
    this.#patch(key, { state: 'uploading', progress: 0 });
    this.#next();
  }
  remove(key: string): void {
    const item = this.state.items.find((other) => other.key === key);
    if (!item) return;
    this.#running.get(key)?.abort();
    URL.revokeObjectURL(item.url);
    if (item.ref) this.#uploader.discard(item.ref.id);
    this.set({ items: this.state.items.filter((other) => other !== item) });
  }
  /** Hands over what is ready to be sent, and starts empty again. */
  take(): FileRef[] {
    const files = this.state.items.flatMap((item) => {
      if (!item.ref) return [];
      keep(item.ref.id, item.url);
      return [item.ref];
    });
    this.set({ items: this.state.items.filter((item) => !item.ref) });
    return files;
  }
  clear(): void {
    for (const { key } of this.state.items) this.remove(key);
  }

  #next(): void {
    const waiting = this.state.items.find((item) => item.state === 'uploading' && !this.#running.has(item.key));
    if (!waiting || this.#running.size >= AT_ONCE) return;
    void this.#send(waiting);
    this.#next();
  }
  async #send({ key, file }: Attachment): Promise<void> {
    const control = new AbortController();
    this.#running.set(key, control);
    try {
      const outgoing = await fit(file, this.#uploader.limit());
      if (outgoing !== file) this.#patch(key, { smaller: true });
      const ref = await this.#uploader.upload(outgoing, { id: key, signal: control.signal, onProgress: (progress) => this.#patch(key, { progress }) });
      // Removed in the last moment. The server has it, but nobody wants it any more.
      if (control.signal.aborted) this.#uploader.discard(ref.id);
      else this.#patch(key, { state: 'ready', ref });
    } catch (error) {
      if (!control.signal.aborted) this.#patch(key, { state: 'failed', error: messageOf(error) });
    } finally {
      this.#running.delete(key);
      this.#next();
    }
  }
  #patch(key: string, change: Partial<Attachment>): void {
    this.set({ items: this.state.items.map((item) => (item.key === key ? { ...item, ...change } : item)) });
  }
}
