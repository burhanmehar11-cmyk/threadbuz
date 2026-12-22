import { useEffect, useRef } from 'react';

/** Escape always closes the topmost layer: menu, popover, dialog, drawer, then thread pane. */
interface Layer {
  close: () => void;
  element: () => Element | null;
}
const layers: Layer[] = [];
let listening = false;

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  const openDialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  const top = layers.at(-1);
  if (!top) return;
  // A native dialog closes itself unless the top layer was opened inside it.
  if (openDialog && !openDialog.contains(top.element())) return;
  event.preventDefault();
  event.stopPropagation();
  top.close();
}

export function useEscapeLayer(active: boolean, close: () => void, element: () => Element | null = () => null): void {
  const latest = useRef({ close, element });
  useEffect(() => {
    latest.current = { close, element };
  });
  useEffect(() => {
    if (!active) return;
    if (!listening) {
      document.addEventListener('keydown', onKeyDown, true);
      listening = true;
    }
    const layer: Layer = { close: () => latest.current.close(), element: () => latest.current.element() };
    layers.push(layer);
    return () => {
      const index = layers.indexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    };
  }, [active]);
}
