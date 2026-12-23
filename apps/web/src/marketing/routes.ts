import type { Destination, RouteKey } from '@threadbuz/contracts';
import { resolveActions, type Offer } from './actions.ts';
import { ARTICLES, isPublished } from './content/articles.ts';
import { COMPARISONS, isCurrent } from './content/comparisons.ts';
import type { SiteSettings } from './settings.ts';

export type PageKey = Exclude<RouteKey, 'missing'>;
export type Family = 'home' | 'demo' | 'pricing' | 'features' | 'compare' | 'resources' | 'blog' | 'company';

export interface PageDef {
  path: string;
  /** Name in menus, breadcrumbs and lists. */
  label: string;
  /** Text of the title element, brand included. */
  title: string;
  description: string;
  family: Family;
  /** The page above it, for breadcrumbs. */
  parent?: PageKey;
  /** Pages its own content leads to besides the one above it. A test compares this with the finished pages. */
  related: readonly PageKey[];
  /** Kept out of search results in every release: a tool, a live state or a form. */
  noindex?: true;
}

const suffix = ' · ThreadBuz';

/**
 * Every public address, once. Menus, links, titles, the sitemap and the checks all read this. Only the build uses this file:
 * it knows about pages that are not ready, so browsers get its results and never its contents.
 */
export const PAGES: Record<PageKey, PageDef> = {
  home: {
    path: '/',
    label: 'Home',
    title: `Team Chat and Client Approvals for Agencies${suffix}`,
    description: 'Team chat for agencies and studios. Channels, threads and direct messages in your browser, and a client approval demo you can try without an account.',
    family: 'home',
    related: ['demo', 'team_chat', 'threads', 'client_approvals', 'search', 'slack', 'pumble', 'microsoft_teams', 'planable', 'pricing', 'approval_checklist', 'request_client_approval', 'name_creative_versions', 'organize_client_channels', 'resources'],
  },
  demo: {
    path: '/demo',
    label: 'Try the demo',
    title: `Try a Client Approval Demo${suffix}`,
    description: 'Request a caption change, compare versions and copy the approved wording in a sample campaign. No account needed.',
    family: 'demo',
    related: ['client_approvals'],
    noindex: true,
  },
  pricing: {
    path: '/pricing',
    label: 'Pricing',
    title: `Workspace Plans and Pricing${suffix}`,
    description: 'Compare staff seats, active projects, storage and review invitations for a team workspace.',
    family: 'pricing',
    related: ['demo'],
  },
  features: {
    path: '/features',
    label: 'All features',
    title: `Team Messaging and Review Features${suffix}`,
    description: 'Explore channels, threads, client reviews and search through one sample campaign.',
    family: 'features',
    related: ['team_chat', 'threads', 'client_approvals', 'search', 'demo'],
  },
  team_chat: {
    path: '/features/team-chat',
    label: 'Team chat',
    title: `Team Chat and Client Channels${suffix}`,
    description: 'Give a client campaign a home in one channel. Try switching projects and opening a direct conversation.',
    family: 'features',
    parent: 'features',
    related: ['threads', 'demo'],
  },
  threads: {
    path: '/features/threads',
    label: 'Threads',
    title: `Message Threads for Creative Teams${suffix}`,
    description: 'Follow the replies attached to a creative draft and check what changed between the first idea and the final caption.',
    family: 'features',
    parent: 'features',
    related: ['client_approvals', 'demo'],
  },
  client_approvals: {
    path: '/features/client-approvals',
    label: 'Client approvals',
    title: `Client Approval Software for Creative Teams${suffix}`,
    description: 'Preview a client review, ask for revisions and see which image and caption were accepted together.',
    family: 'features',
    parent: 'features',
    related: ['approval_checklist', 'demo'],
  },
  search: {
    path: '/features/search',
    label: 'Search',
    title: `Search Team Messages and Decisions${suffix}`,
    description: 'Search a sample campaign for Friday and compare a message with the approved decision.',
    family: 'features',
    parent: 'features',
    related: ['name_creative_versions', 'demo'],
  },
  compare: {
    path: '/compare',
    label: 'All comparisons',
    title: `Compare Team Chat and Approval Tools${suffix}`,
    description: 'See how different tools handle team chat, client access, meetings and decisions on creative work.',
    family: 'compare',
    related: ['slack', 'pumble', 'microsoft_teams', 'planable', 'demo'],
  },
  slack: {
    path: '/compare/slack',
    label: 'Slack',
    title: COMPARISONS.slack.heading,
    description: 'Compare Slack guest access with a ThreadBuz review that shows one draft to a client.',
    family: 'compare',
    parent: 'compare',
    related: ['client_approvals', 'demo'],
  },
  pumble: {
    path: '/compare/pumble',
    label: 'Pumble',
    title: COMPARISONS.pumble.heading,
    description: 'Weigh free chat and searchable history against a version-by-version client approval workflow.',
    family: 'compare',
    parent: 'compare',
    related: ['pricing', 'demo'],
  },
  microsoft_teams: {
    path: '/compare/microsoft-teams',
    label: 'Microsoft Teams',
    title: COMPARISONS.microsoft_teams.heading,
    description: 'Compare meetings and file sharing with a written review of a campaign image and caption.',
    family: 'compare',
    parent: 'compare',
    related: ['threads', 'demo'],
  },
  planable: {
    path: '/compare/planable',
    label: 'Planable',
    title: COMPARISONS.planable.heading,
    description: 'Compare a publishing calendar with a team conversation that leads to an approved caption.',
    family: 'compare',
    parent: 'compare',
    related: ['approval_checklist', 'demo'],
  },
  resources: {
    path: '/resources',
    label: 'Guides',
    title: `Tools for the next client handoff${suffix}`,
    description: 'Check a draft, write a clearer request or put your campaign files in order.',
    family: 'resources',
    related: ['approval_checklist', 'request_client_approval', 'name_creative_versions', 'organize_client_channels', 'export', 'demo'],
  },
  approval_checklist: {
    path: '/resources/approval-checklist',
    label: 'Approval checklist',
    title: `Client approval checklist${suffix}`,
    description: 'Run through these six checks before asking someone to approve a draft.',
    family: 'resources',
    parent: 'resources',
    related: ['demo'],
  },
  export: {
    path: '/resources/export',
    label: 'Export help',
    title: `Keep a copy of your work${suffix}`,
    description: 'Download a ThreadBuz workspace as a ZIP file: who can do it, what it contains, how long the download works and what it leaves out.',
    family: 'resources',
    parent: 'resources',
    related: [],
  },
  blog: {
    path: '/blog',
    label: 'Blog',
    title: `Field notes for agency teams${suffix}`,
    description: 'Short guides for running a campaign from the first brief to the approved version.',
    family: 'blog',
    related: ['request_client_approval', 'name_creative_versions', 'organize_client_channels', 'demo'],
  },
  request_client_approval: article('request_client_approval'),
  name_creative_versions: article('name_creative_versions'),
  organize_client_channels: article('organize_client_channels'),
  contact: {
    path: '/contact',
    label: 'Contact',
    title: `Talk to the team${suffix}`,
    description: 'For help with a project, describe the step that stopped working. Leave out client files and private messages.',
    family: 'company',
    related: ['resources'],
  },
  privacy: {
    path: '/privacy',
    label: 'Privacy',
    title: `Privacy notice${suffix}`,
    description: 'What ThreadBuz stores, why, for how long and how to have it removed.',
    family: 'company',
    related: [],
  },
  terms: {
    path: '/terms',
    label: 'Terms',
    title: `Terms of service${suffix}`,
    description: 'The agreement for using a ThreadBuz workspace.',
    family: 'company',
    related: [],
  },
  status: {
    path: '/status',
    label: 'Status',
    title: `Service status${suffix}`,
    description: 'Check whether ThreadBuz answers right now and when that was last measured.',
    family: 'company',
    related: [],
    noindex: true,
  },
};

function article(key: keyof typeof ARTICLES): PageDef {
  const { slug, title, description, next, related } = ARTICLES[key];
  return { path: `/blog/${slug}`, label: title, title: `${title}${suffix}`, description, family: 'blog', parent: 'blog', related: [...new Set<PageKey>([next.to, ...related, 'demo'])] };
}

export const PAGE_KEYS = Object.keys(PAGES) as PageKey[];
const BY_PATH = new Map(PAGE_KEYS.map((key) => [PAGES[key].path, key]));
export const pageAt = (path: string): PageKey | null => BY_PATH.get(path) ?? null;

export const FEATURES = ['team_chat', 'threads', 'client_approvals', 'search'] as const satisfies readonly PageKey[];
export const COMPARE = ['slack', 'pumble', 'microsoft_teams', 'planable'] as const satisfies readonly PageKey[];
export const POSTS = ['request_client_approval', 'name_creative_versions', 'organize_client_channels'] as const satisfies readonly PageKey[];

/**
 * Why a page is not ready for visitors, or null when it is. A public build leaves such a page out altogether.
 * A build for this machine keeps it, marked as a draft, so that it can be reviewed.
 */
export function holdback(key: PageKey, settings: SiteSettings): string | null {
  switch (key) {
    case 'slack': case 'pumble': case 'microsoft_teams': case 'planable':
      return isCurrent(COMPARISONS[key], settings.today) ? null : 'A source is unconfirmed or was last checked more than 90 days ago.';
    case 'compare':
      return COMPARE.some((item) => !holdback(item, settings)) ? null : 'No comparison is ready.';
    case 'request_client_approval': case 'name_creative_versions': case 'organize_client_channels':
      return isPublished(ARTICLES[key], settings.today) ? null : 'The article has no publication date yet.';
    case 'blog':
      return POSTS.some((item) => !holdback(item, settings)) ? null : 'No article is published yet.';
    case 'export':
      return settings.released.exports ? null : 'Exports are built and tested in M5.';
    case 'contact':
      return settings.support ? null : 'No support address is connected.';
    case 'privacy': case 'terms':
      return settings.released.policies ? null : 'A template. It needs the operator’s details and a legal review.';
    case 'status':
      return settings.signin ? null : 'There is no running service to report on in a preview.';
    case 'home': case 'demo': case 'pricing': case 'features': case 'team_chat': case 'threads': case 'client_approvals': case 'search':
    case 'resources': case 'approval_checklist':
      return null;
  }
}
/** Whether the page exists in this build. */
export const isBuilt = (key: PageKey, settings: SiteSettings): boolean => settings.review || holdback(key, settings) === null;
/** Whether search engines may list it. Plans without figures say too little to be worth a result. */
export const isIndexable = (key: PageKey, settings: SiteSettings): boolean =>
  settings.indexable && !settings.review && !PAGES[key].noindex && holdback(key, settings) === null && (key !== 'pricing' || settings.pricing === 'confirmed');

export const offerOf = ({ signin, signup }: SiteSettings): Offer => ({ signin, signup });

/* ------------------------------------------------------------- Navigation */

export interface NavLink {
  label: string;
  href: string;
  to: Destination;
  /** Marks a page that is only part of a build for this machine. */
  note?: string;
}
export type NavItem = NavLink | { label: string; id: string; items: NavLink[] };

const link = (key: PageKey, settings: SiteSettings, label = PAGES[key].label): NavLink => ({
  label, href: PAGES[key].path, to: key, ...(holdback(key, settings) ? { note: 'Draft' } : {}),
});
const links = (keys: readonly PageKey[], settings: SiteSettings) => keys.filter((key) => isBuilt(key, settings)).map((key) => link(key, settings));

/** Header menus. A group without a single page disappears. */
export function navigation(settings: SiteSettings): NavItem[] {
  // The demo has its own button unless the header offers something better, so it would appear twice.
  const demoInHeader = resolveActions(offerOf(settings), false, '').header.some((action) => action.to === 'demo');
  const groups: NavItem[] = [
    { label: 'Product', id: 'product', items: links(['features', ...FEATURES], settings) },
    link('pricing', settings),
    { label: 'Compare', id: 'compare', items: isBuilt('compare', settings) ? links(['compare', ...COMPARE], settings) : [] },
    {
      label: 'Resources',
      id: 'resources',
      items: [
        ...links(['resources', 'approval_checklist', 'blog'], settings),
        // Only once it is true. Not even a local menu promises an export that does not exist.
        ...(holdback('export', settings) ? [] : links(['export'], settings)),
        ...(demoInHeader ? [] : [link('demo', settings)]),
      ],
    },
  ];
  return groups.filter((item) => !('items' in item) || item.items.length > 0);
}

/** Footer columns, in order. Empty ones disappear. */
export function footerColumns(settings: SiteSettings): { label: string; items: NavLink[] }[] {
  return [
    { label: 'Product', items: links([...FEATURES, 'demo', 'pricing'], settings) },
    { label: 'Compare', items: links(COMPARE, settings) },
    { label: 'Learn', items: [...links(['resources', 'approval_checklist', 'blog'], settings), ...links(['export'], settings)] },
    { label: 'Company', items: links(['contact', 'status', 'privacy', 'terms'], settings) },
  ].filter((column) => column.items.length > 0);
}
