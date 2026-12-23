import { useStore, Store } from './store.ts';

/** What Chromium browsers offer once the application can be installed. The others have it in a menu. */
interface InstallEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
class Offer extends Store<{ prompt: (() => Promise<void>) | null; installed: boolean }> {
  change = (next: Partial<Offer['state']>) => this.set(next);
}
const offer = new Offer({ prompt: null, installed: false });
export const useInstall = () => useStore(offer);

export function listenForInstall(): void {
  offer.change({ installed: matchMedia('(display-mode: standalone)').matches });
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offer.change({
      prompt: async () => {
        // An offer can be used once.
        offer.change({ prompt: null });
        await (event as InstallEvent).prompt();
      },
    });
  });
  window.addEventListener('appinstalled', () => offer.change({ prompt: null, installed: true }));
  // Installing needs no service worker. The only one there is shows notifications, and only for whoever asked for them.
}
