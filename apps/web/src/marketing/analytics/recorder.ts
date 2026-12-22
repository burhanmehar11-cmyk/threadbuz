/** Local test mode only: hands each event to an open viewer in another tab. Hosted builds leave this file out. */
import { BrowserEvent } from '@threadbuz/contracts';
import { reportTo } from './track.ts';

export const CHANNEL = 'threadbuz.marketing.test';

export function startRecorder(): void {
  const channel = new BroadcastChannel(CHANNEL);
  reportTo((event) => channel.postMessage(BrowserEvent.parse(event)));
}
