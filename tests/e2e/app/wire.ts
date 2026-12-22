import type { Page, WebSocketRoute } from '@playwright/test';

/** The network between one page and the server, which a test can cut, mend and slow down. */
export class Wire {
  readonly #page: Page;
  readonly #open = new Set<WebSocketRoute>();
  #socketsDown = false;
  /** Every connection attempt, also the refused ones. */
  attempts = 0;

  private constructor(page: Page) {
    this.#page = page;
  }
  /** Has to be in place before the page opens its connection. `edit` can change what the server says. */
  static async on(page: Page, edit: (text: string) => string = (text) => text): Promise<Wire> {
    const wire = new Wire(page);
    await page.routeWebSocket(/\/socket\.io\//, (socket) => {
      wire.attempts++;
      if (wire.#socketsDown) return void socket.close();
      const server = socket.connectToServer();
      server.onMessage((message) => socket.send(typeof message === 'string' ? edit(message) : message));
      wire.#open.add(socket);
      socket.onClose(() => {
        wire.#open.delete(socket);
        void server.close();
      });
      server.onClose(() => {
        wire.#open.delete(socket);
        void socket.close();
      });
    });
    return wire;
  }
  get connections(): number {
    return this.#open.size;
  }
  /** Only the live connection breaks. Ordinary requests still work, as behind some office networks. */
  async dropSocket(): Promise<void> {
    this.#socketsDown = true;
    await Promise.all([...this.#open].map((socket) => socket.close()));
    this.#open.clear();
  }
  allowSocket(): void {
    this.#socketsDown = false;
  }
  /** The whole network is gone, as in a tunnel. */
  async cut(): Promise<void> {
    await this.#page.context().setOffline(true);
    await this.dropSocket();
  }
  async mend(): Promise<void> {
    this.allowSocket();
    await this.#page.context().setOffline(false);
  }
}
