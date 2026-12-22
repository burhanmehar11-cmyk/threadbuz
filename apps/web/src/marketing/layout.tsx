import type { ReactNode } from 'react';
import type { Offer } from './actions.ts';
import { Header } from './components/Header.tsx';
import { Logo } from './components/Logo.tsx';
import { Island } from './island.tsx';
import { footerColumns, holdback, isBuilt, navigation, PAGES, type PageKey } from './routes.ts';
import type { SiteSettings } from './settings.ts';

export function Layout({ settings, offer, here, page, children }: { settings: SiteSettings; offer: Offer; here: string; page: PageKey | null; children: ReactNode }) {
  const nav = navigation(settings);
  const reason = page && holdback(page, settings);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="site-head"><Island name="Header" of={Header} props={{ nav, offer, here }} className="wrap" /></header>
      <noscript>
        <nav className="wrap plain-nav" aria-label="Sections">
          {(['features', 'pricing', 'compare', 'resources'] as const).filter((key) => isBuilt(key, settings)).map((key) => <a key={key} href={PAGES[key].path}>{key === 'features' ? 'Product' : key === 'compare' ? 'Compare' : key === 'resources' ? 'Resources' : PAGES[key].label}</a>)}
        </nav>
      </noscript>
      {reason && <aside className="draft-strip" aria-label="Draft"><b>Draft.</b> {reason} Only this local build has the page.</aside>}
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="site-foot">
        <div className="wrap">
          <div className="foot-brand">
            <a className="logo" href="/" aria-label="ThreadBuz home"><Logo /></a>
            <p>Team chat. Clear decisions.</p>
            <p className="foot-about">Channels, threads and direct messages for agencies and studios, in the browser of any computer or phone.</p>
          </div>
          <nav className="foot-links" aria-label="Footer">
            {footerColumns(settings).map((column) => (
              <section key={column.label}>
                <h2>{column.label}</h2>
                <ul>{column.items.map((item) => <li key={item.href}><a href={item.href} data-cta={item.to === 'demo' || item.to === 'pricing' ? `footer:${item.to}` : undefined}>{item.label}{item.note && <span className="draft">{item.note}</span>}</a></li>)}</ul>
              </section>
            ))}
          </nav>
          <p className="legal">© {settings.today.slice(0, 4)} ThreadBuz.</p>
        </div>
      </footer>
    </>
  );
}
