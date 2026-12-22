import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import { useEscapeLayer } from '../lib/escape.ts';
import { Check, Icon } from './Icon.tsx';

export type MenuItem =
  | { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; checked?: boolean; disabled?: boolean; hint?: string }
  | 'separator'
  | { heading: string };

export interface Anchor {
  /** Element the layer is attached to and that receives focus back. */
  element: HTMLElement;
  /** Pointer position, for context menus. */
  point?: { x: number; y: number };
}

/** Keeps a floating layer inside the viewport, preferring below then above its anchor. */
export function useFloating(ref: RefObject<HTMLElement | null>, anchor: Anchor): { left: number; top: number } {
  const [position, setPosition] = useState({ left: -9999, top: -9999 });
  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    const place = () => {
      const box = anchor.point
        ? { left: anchor.point.x, right: anchor.point.x, top: anchor.point.y, bottom: anchor.point.y }
        : anchor.element.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = layer;
      const gap = 6;
      const margin = 8;
      const roomBelow = window.innerHeight - box.bottom;
      const top = roomBelow >= height + gap + margin || roomBelow >= box.top ? box.bottom + gap : box.top - height - gap;
      const left = box.left + width + margin <= window.innerWidth ? box.left : box.right - width;
      setPosition({
        left: Math.max(margin, Math.min(left, window.innerWidth - width - margin)),
        top: Math.max(margin, Math.min(top, window.innerHeight - height - margin)),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [ref, anchor]);
  return position;
}

/** Layers opened from a modal must render inside it, because everything outside is inert. */
export const layerHost = (anchor: Anchor): Element => anchor.element.closest('dialog') ?? document.body;

export function Menu({ anchor, items, onClose, label }: { anchor: Anchor; items: MenuItem[]; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const position = useFloating(ref, anchor);
  const typed = useRef({ text: '', at: 0 });

  const close = () => {
    onClose();
    if (anchor.element.isConnected) anchor.element.focus();
  };
  useEscapeLayer(true, close, () => ref.current);

  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role^=menuitem]:not(:disabled)')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target) && !anchor.element.contains(event.target)) onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
    // The menu is remounted for every opening, so the first anchor and handler are the right ones.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (event: KeyboardEvent) => {
    const options = [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role^=menuitem]:not(:disabled)') ?? [])];
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const go = (next: number) => {
      event.preventDefault();
      options[(next + options.length) % options.length]?.focus();
    };
    if (event.key === 'ArrowDown') go(index + 1);
    else if (event.key === 'ArrowUp') go(index - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(options.length - 1);
    else if (event.key === 'Tab') {
      event.preventDefault();
      close();
    } else if (event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const now = Date.now();
      typed.current = { text: now - typed.current.at < 600 ? typed.current.text + event.key : event.key, at: now };
      const query = typed.current.text.toLowerCase();
      options.find((option) => option.textContent?.trim().toLowerCase().startsWith(query))?.focus();
    }
  };

  return createPortal(
    <div ref={ref} role="menu" aria-label={label} className="menu surface" style={position} onKeyDown={onKeyDown}>
      {items.map((item, index) => {
        if (item === 'separator') return <hr key={index} />;
        if ('heading' in item) return <div key={index} className="menu-label">{item.heading}</div>;
        const checkable = item.checked !== undefined;
        return (
          <button
            key={index}
            type="button"
            tabIndex={-1}
            role={checkable ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={checkable ? item.checked : undefined}
            className={item.danger ? 'danger' : undefined}
            disabled={item.disabled}
            onClick={() => {
              close();
              item.onSelect();
            }}
          >
            {item.icon ? <Icon as={item.icon} size={17} /> : null}
            <span>{item.label}</span>
            {item.checked ? <span className="menu-check"><Icon as={Check} size={16} /></span> : null}
            {item.hint ? <kbd className="menu-check">{item.hint}</kbd> : null}
          </button>
        );
      })}
    </div>,
    layerHost(anchor),
  );
}

export function Popover({ anchor, onClose, label, className = '', children }: { anchor: Anchor; onClose: () => void; label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const position = useFloating(ref, anchor);
  useEscapeLayer(
    true,
    () => {
      onClose();
      if (anchor.element.isConnected) anchor.element.focus();
    },
    () => ref.current,
  );
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target) && !anchor.element.contains(event.target)) onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div ref={ref} role="dialog" aria-label={label} className={`popover surface ${className}`} style={position}>
      {children}
    </div>,
    layerHost(anchor),
  );
}
