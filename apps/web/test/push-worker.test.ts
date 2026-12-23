import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';

const code = readFileSync(new URL('../public/push-worker.js', import.meta.url), 'utf8');
function worker(windows: { url: string; focused?: boolean; focus?: () => Promise<void>; postMessage?: (data: unknown) => void }[]) {
  const on: Record<string, (event: object) => void> = {};
  const [showNotification, openWindow] = [vi.fn(), vi.fn()];
  const self = { addEventListener: (name: string, run: (event: object) => void) => (on[name] = run), location: { origin: 'https://chat.example' }, clients: { matchAll: () => Promise.resolve(windows), openWindow }, registration: { showNotification } };
  runInNewContext(code, { self, URL });
  const fire = async (name: string, event: object) => {
    let work: unknown;
    on[name]!({ ...event, waitUntil: (task: unknown) => (work = task) });
    await work;
  };
  return { on, fire, showNotification, openWindow };
}
const push = { data: { json: () => ({ title: 'Studio', body: 'Something new for you', tag: 't', path: '/w/1/c/2?m=3' }) } };

it('shows what arrives, unless somebody is looking at ThreadBuz', async () => {
  const away = worker([{ url: 'https://chat.example/w/1', focused: false }]);
  await away.fire('push', push);
  expect(away.showNotification).toHaveBeenCalledWith('Studio', expect.objectContaining({ body: 'Something new for you', tag: 't', data: { path: '/w/1/c/2?m=3' } }));
  const here = worker([{ url: 'https://chat.example/w/1', focused: true }]);
  await here.fire('push', push);
  expect(here.showNotification).not.toHaveBeenCalled();
  // It answers no request, so it can neither keep a page nor show an old one.
  expect(Object.keys(away.on)).not.toContain('fetch');
});
it('opens the place in the page that is there, and never another site', async () => {
  const touched = (path: string) => ({ notification: { close: vi.fn(), data: { path } } });
  const closed = worker([]);
  await closed.fire('notificationclick', touched('/w/1/c/2?m=3'));
  expect(closed.openWindow).toHaveBeenCalledWith('https://chat.example/w/1/c/2?m=3');
  await closed.fire('notificationclick', touched('https://evil.example/w/1'));
  expect(closed.openWindow).toHaveBeenCalledTimes(1);
  const [focus, postMessage] = [vi.fn(() => Promise.resolve()), vi.fn()];
  const open = worker([{ url: 'https://chat.example/w/1/later', focus, postMessage }]);
  await open.fire('notificationclick', touched('/w/1/c/2?m=3'));
  expect(postMessage).toHaveBeenCalledWith({ open: '/w/1/c/2?m=3' });
  expect(open.openWindow).not.toHaveBeenCalled();
});
