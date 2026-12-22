import { useEffect, useState } from 'react';
import type { BrowserEvent } from '@threadbuz/contracts';
import { CHANNEL } from './recorder.ts';
import { completionText, summarise } from './report.ts';

/** For developers, on this machine only: counts what other tabs report while this one stays open. Closing it forgets everything. */
export function Events() {
  const [events, setEvents] = useState<BrowserEvent[]>([]);
  useEffect(() => {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (message: MessageEvent<BrowserEvent>) => setEvents((list) => [...list, message.data]);
    return () => channel.close();
  }, []);
  const report = summarise(events);
  const rows: [string, string | number][] = [
    ['Page views', report.views],
    ['Demo starts', report.starts],
    ['Revised versions shown', report.revisions],
    ['Completed without changes', report.direct],
    ['Completed after a change', report.revised],
    ['Demo completion', completionText(report)],
    ['Pricing actions', report.pricingActions],
    ['Plan estimates', report.estimates],
    ['Clicks on Start a workspace', report.workspaceStarts],
  ];
  return (
    <div className="events">
      <table>
        <caption>Events, not people. A click is not a sign-up and a sample approval is not a client’s decision.</caption>
        <tbody>{rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}</tbody>
      </table>
      <button type="button" className="btn" onClick={() => setEvents([])}>Clear</button>
      <ol className="event-log">{events.map((event, index) => <li key={index}><code>{JSON.stringify(event)}</code></li>)}</ol>
    </div>
  );
}
