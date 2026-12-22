import { expect, type Page, type WebSocketRoute } from '@playwright/test';

/** The network between one page and the server, which a test can cut, mend and slow down. */
export class Wire {
  readonly #page: Page;
  readonly #open = new Set<WebSocketRoute>();
  #socketsDown = false;
  /** Every connection attempt, also the refused ones. */
  attempts = 0;
  /** What the server said that nobody has waited for yet. */
  #heard: string[] = [];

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
      server.onMessage((message) => {
        if (typeof message !== 'string') return socket.send(message);
        socket.send(edit(message));
        wire.#heard.push(message);
      });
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
  /** Waits until the page was told this. A test that moves the page's clock has to, or the news arrives hours late. */
  async told(news: string | RegExp): Promise<void> {
    await expect.poll(() => this.#heard.some((message) => (typeof news === 'string' ? message.includes(news) : news.test(message)))).toBe(true);
    this.#heard = [];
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
