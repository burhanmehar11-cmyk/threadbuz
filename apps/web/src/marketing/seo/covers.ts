import type { Family } from '../routes.ts';

/** One picture per kind of page for links shared elsewhere. `node site/covers.ts` draws them from these words. */
export const COVER_SIZE = { width: 1200, height: 630 } as const;
export const COVERS: Record<Family, { text: string; art: 'sola' | 'halden' | 'tidewater' | 'mono' }> = {
  home: { text: 'Your team’s conversations and approvals, together.', art: 'sola' },
  demo: { text: 'Try a client review.', art: 'sola' },
  pricing: { text: 'Choose a workspace for your team.', art: 'halden' },
  features: { text: 'Team chat from brief to approval.', art: 'sola' },
  compare: { text: 'Which tool fits your team?', art: 'mono' },
  resources: { text: 'Tools for the next client handoff.', art: 'tidewater' },
  blog: { text: 'Field notes for agency teams.', art: 'halden' },
  company: { text: 'Team chat. Clear decisions.', art: 'mono' },
};
/** The invented project each artwork belongs to. */
export const COVER_CHANNEL = { sola: 'sola-launch', halden: 'halden-packaging', tidewater: 'tidewater-website', mono: 'mono-poster' } as const;
export const coverPath = (family: Family): string => `/social/${family}.jpg`;
export const coverAlt = (family: Family): string =>
  `ThreadBuz. ${COVERS[family].text} Beside it, a sample conversation in the channel ${COVER_CHANNEL[COVERS[family].art]} with a picture marked as approved.`;
