import { useCallback, useLayoutEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { motionDisabled } from '../canvas/cameraMotion';
import type { CanvasTab } from '../canvasTabs';

type TabPosition = { element: HTMLElement; key: string; left: number; width: number };

type Drag = {
  list: HTMLDivElement;
  items: TabPosition[];
  pointerId: number;
  startX: number;
  startScroll: number;
  x: number;
  from: number;
  to: number;
  gap: number;
  active: boolean;
  frame: number;
};

function paint(drag: Drag) {
  const { items, from } = drag;
  const source = items[from];
  const last = items[items.length - 1];
  const dx = drag.x - drag.startX + drag.list.scrollLeft - drag.startScroll;
  const offset = Math.max(items[0].left - source.left, Math.min(dx, last.left + last.width - source.left - source.width));
  source.element.style.transform = `translateX(${offset}px)`;

  // Using the leading edge also lets wide tabs move past narrow tabs at either end.
  const leadingEdge = source.left + offset + (offset > 0 ? source.width : 0);
  let to = from;
  if (offset < 0) {
    while (to > 0 && leadingEdge < items[to - 1].left + items[to - 1].width / 2) to--;
  } else {
    while (to < items.length - 1 && leadingEdge > items[to + 1].left + items[to + 1].width / 2) to++;
  }

  if (drag.to === to) return;
  const step = source.width + drag.gap;
  items.forEach(({ element }, index) => {
    if (index === from) return;
    const shift = index >= to && index < from ? step : index > from && index <= to ? -step : 0;
    element.style.transform = shift ? `translateX(${shift}px)` : '';
  });
  drag.to = to;
}

function scrollNearEdge(drag: Drag) {
  const { list, x } = drag;
  const { left, right } = list.getBoundingClientRect();
  const margin = Math.min(34, list.clientWidth / 4);
  const distance = x < left + margin ? x - left - margin : Math.max(0, x - right + margin);
  const previous = list.scrollLeft;
  if (distance) list.scrollLeft += Math.sign(distance) * Math.min(14, Math.max(1, Math.abs(distance) * 0.33));
  return list.scrollLeft !== previous;
}

export function useCanvasTabDrag(tabs: CanvasTab[], onReorder: (from: string, to: string) => void) {
  const current = useRef<Drag>();
  const suppressClick = useRef(false);
  const settling = useRef<Animation[]>([]);

  const clear = useCallback(() => {
    const drag = current.current;
    current.current = undefined;
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.list.classList.remove('is-reordering', 'animates-reorder');
    drag.items[drag.from].element.classList.remove('is-dragged');
    drag.items.forEach(({ element }) => { element.style.transform = ''; });
  }, []);

  useLayoutEffect(() => { clear(); }, [tabs, clear]);
  useLayoutEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !current.current?.active) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
    };
    window.addEventListener('keydown', cancel, true);
    window.addEventListener('blur', clear);
    return () => {
      clear();
      settling.current.forEach(animation => animation.cancel());
      window.removeEventListener('keydown', cancel, true);
      window.removeEventListener('blur', clear);
    };
  }, [clear]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (current.current || event.button !== 0 || !event.isPrimary) return;
    suppressClick.current = false;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('.canvas-tab-close') || tabs.length < 2) return;
    const tab = target.closest('.canvas-tab');
    const list = event.currentTarget;
    if (tab?.parentElement !== list) return;
    settling.current.forEach(animation => animation.cancel());
    settling.current = [];
    const items = [...list.querySelectorAll<HTMLElement>('.canvas-tab')].map(element => {
      const { left, width } = element.getBoundingClientRect();
      return { element, left, width, key: element.dataset.tabKey! };
    });
    const from = items.findIndex(item => item.element === tab);
    current.current = { list, items, from, to: from, pointerId: event.pointerId, startX: event.clientX, x: event.clientX,
      startScroll: list.scrollLeft, gap: parseFloat(getComputedStyle(list).columnGap) || 0, active: false, frame: 0 };
    target.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = current.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    drag.x = event.clientX;
    if (!drag.active) {
      if (Math.abs(drag.x - drag.startX) < 6) return;
      drag.active = true;
      suppressClick.current = true;
      drag.list.classList.add('is-reordering');
      if (!motionDisabled()) drag.list.classList.add('animates-reorder');
      drag.items[drag.from].element.classList.add('is-dragged');
    }
    paint(drag);
    const scroll = () => {
      drag.frame = 0;
      if (current.current !== drag || !scrollNearEdge(drag)) return;
      paint(drag);
      drag.frame = requestAnimationFrame(scroll);
    };
    if (!drag.frame) drag.frame = requestAnimationFrame(scroll);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const drag = current.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) { clear(); return; }
    drag.x = event.clientX;
    paint(drag);
    const animate = !motionDisabled();
    // Measure the live positions before dropping so the final layout settles from where the tabs were dragged.
    const previous = animate ? drag.items.map(({ element }) => element.getBoundingClientRect().left) : [];
    clear();
    if (drag.to !== drag.from) flushSync(() => onReorder(drag.items[drag.from].key, drag.items[drag.to].key));
    if (!animate) return;
    settling.current = drag.items.flatMap(({ element }, index) => {
      const dx = previous[index] - element.getBoundingClientRect().left;
      if (Math.abs(dx) < 0.5) return [];
      return [element.animate([{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0px)' }],
        { duration: 190, easing: 'cubic-bezier(0.2, 0, 0, 1)' })];
    });
  }

  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    if (current.current?.pointerId === event.pointerId) clear();
  }

  return {
    onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancelPointer, onLostPointerCapture: cancelPointer,
    onClickCapture(event: MouseEvent) {
      if (!suppressClick.current || !event.detail) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
