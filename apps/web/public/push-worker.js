// Shows notifications while ThreadBuz is closed, and nothing else: it stores no page and answers no request.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let news;
  try {
    news = event.data.json();
  } catch {
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((windows) => {
      // Somebody who looks at ThreadBuz sees it there.
      if (windows.some((page) => page.focused)) return undefined;
      return self.registration.showNotification(news.title, { body: news.body, tag: news.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { path: news.path } });
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only ever a place in this very site.
  const target = new URL(event.notification.data?.path ?? '/open', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      const page = windows.find((one) => new URL(one.url).pathname.startsWith('/w/'));
      if (!page) return self.clients.openWindow(target.href);
      await page.focus();
      page.postMessage({ open: target.pathname + target.search });
      return undefined;
    }),
  );
});
