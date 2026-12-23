import type { AlertList, Message } from '@threadbuz/contracts';
import type { Api } from './api.ts';

/** Long enough for another tab to save what somebody has just read in it. */
const SETTLE_MS = 1200;

/**
 * Asks the server which new messages deserve a notification. Where it stopped is kept in this browser, and one tab asks
 * at a time, so nothing is shown twice: not by two tabs, and not after a restart.
 */
export class Alerts {
  readonly #api: Api;
  readonly #key: string;
  readonly #show: (messages: Message[], reminders: readonly string[]) => void;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(api: Api, userId: string, workspaceId: string, show: (messages: Message[], reminders: readonly string[]) => void) {
    this.#api = api;
    this.#key = `threadbuz.alerts.v1:${userId}:${workspaceId}`;
    this.#show = show;
  }
  soon(): void {
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      void this.#ask().catch(() => undefined);
    }, SETTLE_MS);
  }
  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
  #ask(): Promise<void> {
    const work = async () => {
      const after = localStorage.getItem(this.#key);
      const { messages, reminders, cursor } = await this.#api.get<AlertList>(`/alerts${after ? `?after=${encodeURIComponent(after)}` : ''}`);
      localStorage.setItem(this.#key, cursor);
      if (messages.length) this.#show(messages, reminders ?? []);
    };
    return 'locks' in navigator ? navigator.locks.request(this.#key, work) : work();
  }
}
