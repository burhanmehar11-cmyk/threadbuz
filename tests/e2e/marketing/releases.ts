import { fileURLToPath } from 'node:url';

/** Where each release of the public pages is served, and where its files are. See apps/web/site/variants.ts. */
export const PORTS = { local: 3192, pilot: 3193, launch: 3194 } as const;
export type Release = keyof typeof PORTS;
export const at = (release: Release, path = '/'): string => `http://127.0.0.1:${PORTS[release]}${path}`;
export const filesOf = (release: Release): string => fileURLToPath(new URL(`../../../apps/web/node_modules/.variants/${release}`, import.meta.url));

/** The pages of the brief, written out here so that one can’t disappear or be added unnoticed. */
const ALWAYS = [
  '/', '/demo', '/pricing', '/features', '/features/team-chat', '/features/threads', '/features/client-approvals', '/features/search',
  '/compare', '/compare/slack', '/compare/pumble', '/compare/microsoft-teams', '/compare/planable', '/resources', '/resources/approval-checklist', '/resources/export',
];
const BLOG = ['/blog', '/blog/request-client-approval', '/blog/name-creative-versions', '/blog/organize-client-channels'];
export const PAGES: Record<Release, string[]> = {
  local: [...ALWAYS, ...BLOG, '/contact', '/privacy', '/terms', '/status', '/dev/events'],
  pilot: [...ALWAYS, ...BLOG, '/status'],
  launch: [...ALWAYS, ...BLOG, '/contact', '/status'],
};
