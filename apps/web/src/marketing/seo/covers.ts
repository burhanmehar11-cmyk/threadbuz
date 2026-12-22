import type { Family } from '../routes.ts';

/** One picture per kind of page for links shared elsewhere. `node site/covers.ts` draws them from these words. */
export const COVER_SIZE = { width: 1200, height: 630 } as const;
export const COVERS: Record<Family, string> = {
  home: 'Your team’s conversations and approvals, together.',
  demo: 'Try a client review.',
  pricing: 'Choose a workspace for your team.',
  features: 'Team chat from brief to approval.',
  compare: 'Which tool fits your team?',
  resources: 'Tools for the next client handoff.',
  blog: 'Field notes for agency teams.',
  company: 'Team chat. Clear decisions.',
};
export const coverPath = (family: Family): string => `/social/${family}.png`;
export const coverAlt = (family: Family): string => `ThreadBuz. ${COVERS[family]} Beside it, a can of the fictional citrus soda Sola with slices of grapefruit.`;
