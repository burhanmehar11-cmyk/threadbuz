import { useEffect, useRef, useState } from 'react';
import logo from '../../../../../brand/ThreadBuz-light.svg';
import { ChevronDown, Icon, Menu, X } from '../../ui/Icon.tsx';
import { resolveActions, type Offer } from '../actions.ts';
import type { NavItem, NavLink } from '../routes.ts';
import { useWorkspace } from '../session.ts';
import { Cta } from './Actions.tsx';

const NavAnchor = ({ item, here }: { item: NavLink; here: string }) => (
  <a href={item.href} data-cta={item.to === 'demo' ? 'header:demo' : undefined} aria-current={item.href === here ? 'page' : undefined}>
    {item.label}{item.note && <span className="draft">{item.note}</span>}
  </a>
);

export function Header({ nav, offer, here }: { nav: NavItem[]; offer: Offer; here: string }) {
  const { header: actions } = resolveActions(offer, useWorkspace(), here);
  const [open, setOpen] = useState<string | null>(null);
  const sheet = useRef<HTMLDialogElement>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    // Moving on, by pointer or by keyboard, closes the menu, so it never covers what comes next.
    const item = document.getElementById(`menu-${open}`)?.parentElement;
    const outside = (event: Event) => {
      if (!item?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  useEffect(() => {
    // The sheet belongs to narrow screens. Turning a tablet closes it instead of leaving it over the full menu.
    const wide = matchMedia('(min-width: 960px)');
    const close = () => sheet.current?.close();
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  return (
    <div className="bar">
      <a className="logo" href="/" aria-label="ThreadBuz home"><img src={logo} width={145} height={33} alt="" /></a>
      <nav className="nav" aria-label="Main">
        <ul>
          {nav.map((item) => ('items' in item ? (
            <li
              key={item.id}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || open !== item.id) return;
                setOpen(null);
                document.getElementById(`menu-${item.id}`)?.focus();
              }}
            >
              <button id={`menu-${item.id}`} type="button" aria-expanded={open === item.id} aria-controls={`links-${item.id}`} onClick={() => setOpen(open === item.id ? null : item.id)}>
                {item.label}<Icon as={ChevronDown} size={16} />
              </button>
              <ul id={`links-${item.id}`} className="menu" hidden={open !== item.id}>
                {item.items.map((link) => <li key={link.href}><NavAnchor item={link} here={here} /></li>)}
              </ul>
            </li>
          ) : <li key={item.href}><NavAnchor item={item} here={here} /></li>))}
        </ul>
      </nav>
      <div className="bar-actions">
        {actions.map((action, index) => (
          <Cta key={action.to} action={action} placement="header" className={index === actions.length - 1 ? `btn small primary lead${action.label.length > 12 ? ' long' : ''}` : 'btn small plain'} />
        ))}
        <button
          type="button"
          className="menu-button"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          onClick={() => {
            sheet.current?.showModal();
            setSheetOpen(true);
          }}
        >
          <Icon as={Menu} size={22} /><span className="sr">Menu</span>
        </button>
      </div>
      <dialog
        ref={sheet}
        className="sheet"
        aria-labelledby="sheet-title"
        onClose={() => setSheetOpen(false)}
        onClick={(event) => {
          // A press on the dimmed page lands on the dialog itself. A followed link leaves nothing open behind it.
          if (event.target === event.currentTarget || (event.target as Element).closest('a')) sheet.current?.close();
        }}
      >
        <div className="sheet-body">
          <div className="sheet-head">
            <h2 id="sheet-title">Menu</h2>
            <button type="button" className="menu-button" onClick={() => sheet.current?.close()}><Icon as={X} size={22} /><span className="sr">Close menu</span></button>
          </div>
          <nav aria-label="Menu">
            {nav.map((item) => ('items' in item ? (
              <section key={item.id}>
                <h3>{item.label}</h3>
                <ul>{item.items.map((link) => <li key={link.href}><NavAnchor item={link} here={here} /></li>)}</ul>
              </section>
            ) : <p key={item.href} className="sheet-single"><NavAnchor item={item} here={here} /></p>))}
          </nav>
          <div className="actions stacked">
            {actions.toReversed().map((action, index) => <Cta key={action.to} action={action} placement="header" className={index === 0 ? 'btn primary' : 'btn'} />)}
          </div>
        </div>
      </dialog>
    </div>
  );
}
