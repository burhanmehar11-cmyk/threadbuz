import type { PushState } from '@threadbuz/contracts';
import { apiAs, Explained } from '../data/api.ts';
import type { Prefs } from './prefs.ts';

/** On an iPhone this is there only in the installed app. */
export const canPush = (): boolean => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const needsInstall = (): boolean => !canPush() && /iPhone|iPad/.test(navigator.userAgent);

const bytes = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (letter) => letter.charCodeAt(0));
const text = (buffer: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(buffer!))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const current = async () => (await navigator.serviceWorker.getRegistration('/push-worker.js'))?.pushManager.getSubscription() ?? null;

export const pushState = (userId: string, signal?: AbortSignal) => apiAs(userId).get<PushState>('/push', { ...(signal ? { signal } : {}) });

/** Tells the server about this device, or about its changed wishes. */
async function report(userId: string, subscription: PushSubscription, { deviceNames, quiet, quietDays, timeZone }: Prefs): Promise<void> {
  await apiAs(userId).put('/push', { endpoint: subscription.endpoint, p256dh: text(subscription.getKey('p256dh')), auth: text(subscription.getKey('auth')), names: deviceNames, quiet, quietDays, zone: timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone });
}
export async function startPush(userId: string, key: string, prefs: Prefs): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Explained('Your browser blocks notifications for this site. Allow them in the site settings first.');
  await navigator.serviceWorker.register('/push-worker.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  // Made for another key, as after a move of the server, it can't be used any more.
  const old = await pushManager.getSubscription();
  if (old && text(old.options.applicationServerKey) !== key) await old.unsubscribe();
  try {
    await report(userId, await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }), prefs);
  } catch (error) {
    if (error instanceof DOMException) throw new Explained('This browser couldn’t switch notifications on. Private windows and some browsers don’t offer them.');
    throw error;
  }
}
export async function updatePush(userId: string, prefs: Prefs): Promise<void> {
  const subscription = canPush() ? await current() : null;
  if (subscription) await report(userId, subscription, prefs);
}
export async function stopPush(userId: string): Promise<void> {
  await apiAs(userId).del('/push');
  await forgetPush();
}
/** The server forgets the device together with the session. This is the browser's own half. */
export async function forgetPush(): Promise<void> {
  try {
    if (canPush()) await (await current())?.unsubscribe();
  } catch {
    // Without its session nothing arrives any more.
  }
}
/** Somebody touched a notification while a page was open. */
export function onPushOpen(open: (path: string) => void): () => void {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const listen = ({ data }: MessageEvent<{ open?: unknown }>) => void (typeof data?.open === 'string' && data.open.startsWith('/w/') && open(data.open));
  navigator.serviceWorker.addEventListener('message', listen);
  return () => navigator.serviceWorker.removeEventListener('message', listen);
}
