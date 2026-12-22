import type { Placement } from '@threadbuz/contracts';
import type { ReactNode } from 'react';
import { ArrowRight, Icon } from '../ui/Icon.tsx';
import type { Offer } from './actions.ts';
import studio from './art/studio.webp?no-inline';
import { Actions } from './components/Actions.tsx';
import { Island } from './island.tsx';
import { PAGES, type PageKey } from './routes.ts';
import type { SiteSettings } from './settings.ts';

/** What a page knows while the site is built. */
export interface Ctx {
  settings: SiteSettings;
  offer: Offer;
  key: PageKey;
  /** Its own address. */
  here: string;
}

export const ActionBar = ({ ctx, placement, single, plum }: { ctx: Ctx; placement: Placement; single?: boolean; plum?: boolean }) => (
  <Island name="Actions" of={Actions} props={{ offer: ctx.offer, here: ctx.here, placement, ...(single ? { single } : {}), ...(plum ? { plum } : {}) }} />
);

/** A link inside the text that leads on to the next page. */
export const Onward = ({ to, placement, children }: { to: PageKey; placement: Placement; children: ReactNode }) => (
  <a className="onward" href={PAGES[to].path} data-cta={`${placement}:${to}`}>{children}<Icon as={ArrowRight} /></a>
);

/** Home, the page above and this page. The structured data says the same. */
export const trail = (key: PageKey): PageKey[] => {
  const { parent } = PAGES[key];
  return parent ? ['home', parent, key] : [];
};
export function Breadcrumbs({ of }: { of: PageKey }) {
  const steps = trail(of);
  if (!steps.length) return null;
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <ol>{steps.map((key) => <li key={key}>{key === of ? <span aria-current="page">{PAGES[key].label}</span> : <a href={PAGES[key].path}>{PAGES[key].label}</a>}</li>)}</ol>
    </nav>
  );
}

export const PageHead = ({ ctx, title, lead, children }: { ctx: Ctx; title: string; lead?: string; children?: ReactNode }) => (
  <header className="page-top">
    <Breadcrumbs of={ctx.key} />
    <h1>{title}</h1>
    {lead && <p className="lead">{lead}</p>}
    {children}
  </header>
);

export const Closing = ({ ctx, title, text }: { ctx: Ctx; title: string; text: string }) => (
  <section className="closing">
    <div className="wrap">
      <img src={studio} width={1020} height={716} alt="" loading="lazy" decoding="async" />
      <h2>{title}</h2>
      <p>{text}</p>
      <ActionBar ctx={ctx} placement="example" single plum />
    </div>
  </section>
);

export const longDate = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const DateOf = ({ day }: { day: string }) => <time dateTime={day}>{longDate(day)}</time>;
