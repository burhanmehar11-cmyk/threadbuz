import pg from 'pg';

export const CHANNELS = ['tb_room', 'tb_user', 'tb_workspace', 'tb_session', 'tb_presence', 'tb_typing'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ListenerOptions {
  connectionString: string;
  channels: readonly string[];
  onSignal: (channel: string, payload: string) => void;
  /** Called after every new connection. Signals sent while disconnected were lost, so state must be read again. */
  onConnected: (again: boolean) => void;
  onLost?: (reason: string) => void;
}

/** One dedicated connection for PostgreSQL signals. Reconnects by itself and says when it had a gap. */
export function createListener({ connectionString, channels, onSignal, onConnected, onLost }: ListenerOptions) {
  let client: pg.Client | null = null;
  let running = false;
  let again = false;
  let attempt = 0;
  let timer: NodeJS.Timeout | undefined;
  let probe: NodeJS.Timeout | undefined;
  let connecting: Promise<void> | null = null;

  const drop = (which: pg.Client, reason: string) => {
    if (client !== which) return;
    client = null;
    clearInterval(probe);
    which.removeAllListeners('notification');
    void which.end().catch(() => undefined);
    if (!running) return;
    onLost?.(reason);
    const delay = Math.min(5000, 200 * 2 ** attempt++) * (0.75 + Math.random() / 2);
    timer = setTimeout(() => void connect(), delay);
  };
  async function connect(): Promise<void> {
    const next = new pg.Client({ connectionString, application_name: 'threadbuz-signals', keepAlive: true, connectionTimeoutMillis: 5000 });
    client = next;
    next.on('error', (error) => drop(next, error.message));
    next.on('end', () => drop(next, 'connection ended'));
    next.on('notification', (message) => onSignal(message.channel, message.payload ?? ''));
    try {
      await next.connect();
      await next.query(channels.map((channel) => `LISTEN ${pg.escapeIdentifier(channel)}`).join('; '));
    } catch (error) {
      drop(next, (error as Error).message);
      return;
    }
    if (client !== next) return;
    attempt = 0;
    // Finds a connection that died without a word, for example after a network change.
    probe = setInterval(() => {
      const limit = setTimeout(() => drop(next, 'no answer'), 5000);
      next.query('SELECT 1').then(() => clearTimeout(limit), () => clearTimeout(limit));
    }, 20_000);
    probe.unref();
    onConnected(again);
    again = true;
  }
  return {
    start(): Promise<void> {
      if (!running) {
        running = true;
        again = false;
        attempt = 0;
        connecting = connect();
      }
      return connecting ?? Promise.resolve();
    },
    async stop(): Promise<void> {
      running = false;
      clearTimeout(timer);
      clearInterval(probe);
      const current = client;
      client = null;
      await current?.end().catch(() => undefined);
    },
    get connected() {
      return running && client !== null;
    },
  };
}
export type Listener = ReturnType<typeof createListener>;
