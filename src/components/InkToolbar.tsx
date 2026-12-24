import { useState, useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, PencilLine } from 'lucide-react';
import { InkActions, InkPalette } from './InkActions';

export function InkToolbar({
  anchor,
  mode,
  choose,
  color,
  pick,
  close,
}: {
  anchor: RefObject<HTMLElement>;
  mode: number;
  choose: (mode: number) => void;
  color: string;
  pick: (color: string) => void;
  close: () => void;
}) {
  const [palette, setPalette] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current!;
    const node = anchor.current;
    if (!node) return;
    const canvas = node.closest('.board-canvas-live');
    const titlebar = document.querySelector('.titlebar');

    // Board zoom is a CSS transform. Only the active tool follows it, in screen pixels.
    const follow = () => {
      const box = node.getBoundingClientRect();
      const bounds = canvas?.getBoundingClientRect();
      const left = (bounds?.left ?? 0) + 10,
        right = (bounds?.right ?? window.innerWidth) - 10;
      const top = Math.max(bounds?.top ?? 0, titlebar?.getBoundingClientRect().bottom ?? 0) + 10;
      const bottom = (bounds?.bottom ?? window.innerHeight) - 10;
      const { offsetWidth: w, offsetHeight: h } = el;
      const center = (Math.max(left, box.left) + Math.min(right, box.right)) / 2;
      const x = Math.max(left, Math.min(right - w, center - w / 2));
      const y =
        box.top >= top + h + 10
          ? box.top - h - 10
          : box.bottom + h + 10 <= bottom
            ? box.bottom + 10
            : bottom - h;
      const clampedY = Math.max(top, Math.min(bottom - h, y));
      el.classList.toggle('is-above', bottom - clampedY - h < 108 && clampedY - top > 108);
      el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(clampedY)}px, 0)`;
      el.style.visibility = 'visible';
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    const observer = new ResizeObserver(follow);
    observer.observe(node);
    observer.observe(el);
    if (canvas) observer.observe(canvas);
    const movement = new MutationObserver(follow);
    for (const target of [node.parentElement, node.closest('.canvas-world')]) {
      if (target) movement.observe(target, { attributes: true, attributeFilter: ['style'] });
    }
    follow();
    window.addEventListener('keydown', escape, true);
    return () => {
      observer.disconnect();
      movement.disconnect();
      window.removeEventListener('keydown', escape, true);
    };
  }, [anchor, close]);
  return createPortal(
    <div ref={bar} className="ink-tools" role="group" aria-label="划线与批注">
      <InkActions mode={mode} onChoose={id => { setPalette(false); choose(id); }} />
      <button type="button" aria-pressed={mode === 2} onClick={() => { setPalette(false); choose(2); }}>
        <PencilLine size={15} aria-hidden="true"/>手绘
      </button>
      <InkPalette color={color} pick={pick} open={palette} toggle={setPalette}/>
      <button type="button" className="ink-done" title="完成批注 (Esc)" onClick={close}>
        <Check size={15} aria-hidden="true" />
        完成
      </button>
    </div>,
    document.body,
  );
}
