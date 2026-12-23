import { useLayoutEffect, useRef, type RefObject, type SyntheticEvent } from 'react';

/** Opens a native dialog while it is on the page. What lies behind can't be reached, and focus returns to the opener. */
export function useModal(onClose: (() => void) | null): { ref: RefObject<HTMLDialogElement | null>; onCancel: (event: SyntheticEvent) => void } {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && !dialog.contains(active)) opener.current = active;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      const target = opener.current;
      if (target?.isConnected) target.focus();
    };
  }, []);
  return {
    ref,
    // Escape. A dialog that has to be answered stays. Leaving the browser's file window without a choice arrives here too.
    onCancel: (event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      onClose?.();
    },
  };
}
