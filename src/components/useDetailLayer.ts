import { useLayoutEffect, useRef } from 'react';

const focusable = '[tabindex], a[href], button, input, textarea, select, [contenteditable="true"]';

// Observe the committed world, including rapid crossings where the card set
// can change between two zoom frames. Avoid inherited inert/visibility here:
// they force WebKit to restyle every retained KaTeX glyph.
export function useDetailLayer() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    let original = new WeakMap<HTMLElement, string | null>();
    let hidden = false;
    const suspend = (el: HTMLElement) => {
      if (el.tabIndex < 0) return;
      if (!original.has(el)) original.set(el, el.getAttribute('tabindex'));
      el.tabIndex = -1;
    };
    const cards = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof HTMLElement) {
          suspend(record.target);
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.matches(focusable)) suspend(node);
          node.querySelectorAll<HTMLElement>(focusable).forEach(suspend);
        }
      }
    });
    function restore() {
      cards.disconnect();
      layer?.querySelectorAll<HTMLElement>('[tabindex="-1"]').forEach(el => {
        const value = original.get(el);
        if (value === null) el.removeAttribute('tabindex');
        else if (value !== undefined) el.setAttribute('tabindex', value);
      });
      original = new WeakMap();
    }
    const sync = () => {
      const next = layer.getAttribute('aria-hidden') === 'true';
      if (hidden === next) return;
      hidden = next;
      if (!hidden) return restore();
      const active = document.activeElement;
      if (active instanceof HTMLElement && layer.contains(active)) active.blur();
      layer.querySelectorAll<HTMLElement>(focusable).forEach(suspend);
      cards.observe(layer, { childList: true, subtree: true, attributeFilter: ['tabindex'] });
    };
    const world = new MutationObserver(sync);
    world.observe(layer, { attributeFilter: ['aria-hidden'] });
    sync();
    return () => {
      world.disconnect();
      if (hidden) restore();
    };
  }, []);
  return ref;
}
