import type { ClientItemInput, ClientStart } from '@threadbuz/contracts';

const step = (title: string): ClientItemInput => ({ kind: 'step', title, body: '', dueOn: null });
const ask = (title: string, choices: string[] = []): ClientItemInput => ({ kind: 'question', title, body: '', dueOn: null, choices });

/** What a page can begin with. The team changes or takes away what doesn't fit, before anybody is let in. */
export const STARTS: Record<ClientStart, readonly ClientItemInput[]> = {
  empty: [],
  project: [
    ask('What should be different once this project is done?'),
    ask('Who decides on your side?'),
    ask('Which dates do we have to keep?'),
    ...['First call', 'Agree on scope and dates', 'First version', 'Your feedback', 'Final version'].map(step),
  ],
  campaign: [
    ask('Who is the campaign for?'),
    ask('Where should people see it?'),
    ask('What must we not show or say?'),
    ask('Do you have a brand guide?', ['Yes, we’ll send it', 'Only a logo', 'No']),
    ...['Collect the material', 'Agree on the idea', 'Drafts for your approval', 'Final artwork', 'Launch'].map(step),
  ],
  website: [
    ask('What is the one thing visitors should do?'),
    ask('Which pages do you need?'),
    ask('Which websites do you like, and why?'),
    ask('Who can change the settings of your domain?', ['We can', 'Another company does it for us', 'We don’t know yet']),
    ...['Goals and pages', 'Texts and pictures from you', 'Design for your approval', 'Build and test', 'Go live'].map(step),
  ],
};
