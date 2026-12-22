import type { Destination, SourceGroup } from '@threadbuz/contracts';

/** What this release can offer a visitor. The only part of the settings that reaches the browser. */
export interface Offer {
  signin: boolean;
  signup: boolean;
}
export interface Action {
  label: string;
  href: string;
  to: Destination;
}
const DEMO = { href: '/demo', to: 'demo' } as const;
const PLANS = { href: '/pricing', to: 'pricing' } as const;
const START: Action = { label: 'Start a workspace', href: '/start', to: 'start' };
const SIGN_IN: Action = { label: 'Sign in', href: '/signin', to: 'sign_in' };
const OPEN: Action = { label: 'Open workspace', href: '/open', to: 'open' };
const TRY: Action = { label: 'Try the demo', ...DEMO };
const VIEW: Action = { label: 'View demo', ...DEMO };

export interface Actions {
  /** The last one is the main action and the only one that stays visible on a phone. */
  header: Action[];
  primary: Action | null;
  secondary: Action | null;
  /** What the demo offers once a decision is recorded. */
  afterDemo: Action;
}

/**
 * The one place that decides what a button says and where it leads. `workspace` is true once the server has confirmed
 * that this visitor belongs to one. An action that points at the page it stands on is left out.
 */
export function resolveActions(offer: Offer, workspace: boolean, here: string): Actions {
  const [header, primary, secondary, afterDemo] = ((): [Action[], Action, Action, Action] => {
    if (offer.signin && workspace) return [[OPEN], OPEN, VIEW, OPEN];
    if (offer.signup) return [[SIGN_IN, START], START, VIEW, START];
    const compare: Action = { label: 'Compare plans', ...PLANS };
    if (offer.signin) return [[SIGN_IN, TRY], TRY, { label: 'See plans', ...PLANS }, compare];
    return [[TRY], TRY, { label: 'See how it works', href: '/#how-it-works', to: 'how_it_works' }, compare];
  })();
  const elsewhere = (action: Action) => (action.href === here ? null : action);
  const main = elsewhere(primary);
  // With the main action gone, the other one takes its place.
  return { header: header.filter(elsewhere), primary: main ?? elsewhere(secondary), secondary: main ? elsewhere(secondary) : null, afterDemo };
}

/** The broad kind of page an address belongs to. Anything unknown counts as arriving directly. */
export function sourceGroup(path: string): SourceGroup {
  if (path === '/') return 'home';
  const [, section] = path.split('/');
  return ({ pricing: 'pricing', features: 'feature', compare: 'comparison', blog: 'article' } as Record<string, SourceGroup>)[section ?? ''] ?? 'direct';
}
