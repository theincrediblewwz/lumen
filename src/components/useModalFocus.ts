import { useLayoutEffect, useRef } from 'react';

/** Keep Escape and Tab inside a floating panel, even when its contents change. */
export function useModalFocus(onClose: () => void) {
  const card = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    card.current?.querySelector<HTMLButtonElement>('.settings-close')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      // A native modal dialog owns keyboard focus above a portal-based panel.
      if (event.target instanceof Element && event.target.closest('dialog[open]') && !card.current?.contains(event.target)) return;
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        event.stopImmediatePropagation();
        close.current();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(card.current?.querySelectorAll<HTMLElement>(
        'button:enabled,input:enabled,summary,select:enabled,textarea:enabled,a[href]',
      ) ?? []).filter(el => el.getClientRects().length > 0);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return card;
}
