import { useState, useLayoutEffect, useRef } from 'react';
import type { BoardNode } from '../api';
import type { Update } from './Checklist';

type Pt = [number, number];
export type Mark = {
  id: string;
  color: string;
  points: Pt[][];
  quote?: string;
  offset?: number;
  page?: string;
  wide: boolean;
};
function rectangles(layer: HTMLElement, r: Range, wide: boolean) {
  const box = layer.getBoundingClientRect();
  const points: Pt[][] = [];
  for (const b of Array.from(r.getClientRects())) {
    if (!b.width || !b.height || b.bottom > box.bottom + 2 || b.top < box.top - 2) continue;
    const y = ((wide ? b.top + b.height / 2 : b.bottom - 2) - box.top) / box.height;
    points.push([
      [(b.left - box.left) / box.width, y],
      [(b.right - box.left) / box.width, y],
    ]);
  }
  return points;
}
// Locate a quote again after wrapping, font changes or edits before the selection.
function quoteRange(content: HTMLElement, mark: Mark) {
  const text = content.textContent ?? '',
    q = mark.quote!;
  let start = text.indexOf(q);
  if (start < 0) return;
  const target = mark.offset ?? 0;
  for (let at = text.indexOf(q, start + 1); at >= 0; at = text.indexOf(q, at + 1)) {
    if (Math.abs(at - target) < Math.abs(start - target)) start = at;
  }
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let pos = 0;
  const range = document.createRange();
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const end = pos + (t.textContent?.length ?? 0);
    if (pos <= start && start < end) range.setStart(t, start - pos);
    if (end >= start + q.length) {
      range.setEnd(t, start + q.length - pos);
      return range;
    }
    pos = end;
  }
}
export function Ink({
  node,
  active,
  update,
  close,
  link,
  remove,
  sides,
}: {
  sides?: Record<string, number[]>;
  node: BoardNode;
  active: boolean;
  update: Update;
  close: () => void;
  link: (e: React.PointerEvent, id: string, key: string, y: number) => void;
  remove: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, choose] = useState(0),
    [color, pick] = useState('#ffc229'),
    [page, setPage] = useState('');
  const [stroke, setStroke] = useState<Pt[]>([]);
  const [anchors, layout] = useState<Map<string, Pt[][]>>(new Map());
  const marks = (node.marks ?? []).map((m) => ({ ...m, points: anchors.get(m.id) ?? m.points }));
  useLayoutEffect(() => {
    const el = ref.current!,
      content = el.parentElement!.querySelector<HTMLElement>('.node-card-content')!;
    if (!content) return;
    const measure = () => {
      const map = new Map<string, Pt[][]>();
      for (const m of node.marks ?? []) {
        if (!m.quote || (m.page && m.page !== page)) continue;
        const range = quoteRange(content, m);
        if (range) {
          const pts = rectangles(el, range, m.wide);
          if (pts.length) map.set(m.id, pts);
        }
      }
      layout(map);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const observer = new MutationObserver(measure);
    observer.observe(content, { childList: true, characterData: true, subtree: true });
    return () => {
      ro.disconnect();
      observer.disconnect();
    };
  }, [node.marks, page, node.title, node.summary, node.appearance, node.checklist]);
  const add = (points: Pt[][], quote?: string, onPage = true, offset?: number) => {
    const m: Mark = {
      id: crypto.randomUUID(),
      color,
      points,
      quote,
      offset,
      wide: mode === 1,
      page: onPage ? page : undefined,
    };
    update(node.id, (n) => ({ marks: [...(n.marks ?? []), m] }));
  };
  useLayoutEffect(() => {
    const card = ref.current!.parentElement!;
    const read = () => {
      const p = card.querySelector<HTMLElement>('.node-preview');
      setPage(p ? p.dataset.previewResource + '@' + p.dataset.previewPage : '');
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(card, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-preview-resource', 'data-preview-page'],
    });
    if (active) card.dataset.ink = mode === 2 ? 'draw' : 'select';
    function select(e: PointerEvent) {
      if (!active || mode === 2 || !(e.target instanceof Element) || e.target.closest('.ink')) return;
      const s = getSelection();
      if (!s?.rangeCount || s.isCollapsed) return;
      const r = s.getRangeAt(0);
      if (!card.contains(r.commonAncestorContainer)) return;
      const points = rectangles(ref.current!, r, mode === 1);
      const prefix = document.createRange();
      prefix.selectNodeContents(card.querySelector('.node-card-content')!);
      prefix.setEnd(r.startContainer, r.startOffset);
      if (points.length) {
        add(points, r.toString(), !!e.target.closest('.node-preview'), prefix.toString().length);
        s.removeAllRanges();
      }
    }
    card.addEventListener('pointerup', select);
    return () => {
      obs.disconnect();
      delete card.dataset.ink;
      card.removeEventListener('pointerup', select);
    };
  }, [active, mode, color, page, node.id]);
  function pt(e: React.PointerEvent): Pt {
    const r = ref.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  }
  return (
    <div
      className="ink"
      ref={ref}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {active && (
        <div className="ink-tools">
          {['下划线', '荧光底', '手绘'].map((s, i) => (
            <button key={s} aria-pressed={i === mode} onClick={() => choose(i)}>
              {s}
            </button>
          ))}
          <input type="color" aria-label="笔色" value={color} onChange={(e) => pick(e.target.value)} />
          <button onClick={close}>完成</button>
        </div>
      )}
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        style={{
          pointerEvents: active && mode === 2 ? 'auto' : 'none',
          touchAction: 'none',
          cursor: 'crosshair',
        }}
        onPointerDown={(e) => {
          if (!e.button) {
            e.currentTarget.setPointerCapture(e.pointerId);
            setStroke([pt(e)]);
          }
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) setStroke((s) => [...s, pt(e)]);
        }}
        onPointerCancel={() => setStroke([])}
        onPointerUp={() => {
          if (stroke.length > 1) add([stroke]);
          setStroke([]);
        }}
      >
        {marks
          .filter((m) => !m.page || m.page === page)
          .map((m) => (
            <g key={m.id} opacity={m.wide ? 0.38 : 0.78} stroke={m.color} fill="none">
              {m.points.map((p, i) => (
                <polyline
                  key={i}
                  points={p.join(' ')}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={m.wide ? 16 : 4}
                />
              ))}
            </g>
          ))}
        {marks
          .filter((m) => !m.page || m.page === page)
          .map((m) => {
            const [x, y] = m.points.at(-1)!.at(-1)!;
            return sides?.[m.id]?.map((side, i) => (
              <line
                key={m.id + i}
                x1={x}
                x2={side}
                y1={y}
                y2={
                  node.marks
                    ?.find((x) => x.id === m.id)
                    ?.points.at(-1)
                    ?.at(-1)?.[1] ?? y
                }
                vectorEffect="non-scaling-stroke"
                strokeWidth="1.5"
                stroke={m.color}
              />
            ));
          })}
        <polyline
          points={stroke.join(' ')}
          stroke={color}
          strokeWidth="4"
          vectorEffect="non-scaling-stroke"
          fill="none"
        />
      </svg>
      {marks
        .filter((m) => !m.page || m.page === page)
        .map((m) => {
          const [x, y] = m.points.at(-1)!.at(-1)!;
          return (
            <div
              key={m.id}
              style={{
                position: 'absolute',
                top: y * 100 + '%',
                left: x * 100 + '%',
                transform: 'translateY(-50%)',
                display: 'flex',
              }}
            >
              <button
                className="ink-pin"
                style={{ background: m.color }}
                title={'拖到节点或空白处连线 ' + (m.quote ?? '')}
                onPointerDown={(e) => link(e, node.id, m.id, y)}
              >
                ＋
              </button>
              {active && (
                <button
                  className="ink-pin"
                  title="删除此批注，连线保留为普通连线"
                  onClick={() => remove(m.id)}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
    </div>
  );
}
