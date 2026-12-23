import { getPrefs } from './prefs.ts';
import { isQuiet } from './time.ts';

/** Phones offer notifications only to installed apps, so there the page can't show any. */
export const canAlert = (): boolean => 'Notification' in window && !/Android|iPhone|iPad/.test(navigator.userAgent);
export const permission = (): NotificationPermission => (canAlert() ? Notification.permission : 'denied');

/** Two short, soft tones. */
export function chime(): void {
  try {
    const audio = new AudioContext();
    [660, 880].forEach((frequency, index) => {
      const [tone, volume, at] = [audio.createOscillator(), audio.createGain(), audio.currentTime + index * 0.11];
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.3);
    });
    setTimeout(() => void audio.close(), 900);
  } catch {
    // Without sound the notification is still there.
  }
}

export interface Alert {
  /** A later one about the same conversation takes the place of this one. */
  tag: string;
  title: string;
  body: string;
  onOpen: () => void;
}
export function show(alerts: readonly Alert[]): void {
  const { alerts: wanted, quiet, quietDays, sound } = getPrefs();
  if (!alerts.length || !wanted || permission() !== 'granted' || isQuiet(quiet, new Date(), quietDays)) return;
  for (const { tag, title, body, onOpen } of alerts) {
    const notice = new Notification(title, { body, tag, icon: '/icon-192.png', silent: true });
    notice.onclick = () => {
      window.focus();
      notice.close();
      onOpen();
    };
  }
  if (sound) chime();
}
