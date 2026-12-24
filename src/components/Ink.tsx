import { useState, useLayoutEffect, useRef } from 'react';
import type { BoardNode } from '../api';
import { useInkColor } from './InkActions';
import { applyInk, type CellAnchor } from '../canvas/checklistMarks';
import type { Update } from './Checklist';
import { InkToolbar } from './InkToolbar';

type Pt = [number, number];
export type InkTips = Map<string, { x: number; y: number }>;
export type InkSides = Record<string, { x: number; y: number; width: number }[]>;
export type Mark = {
  id: string;
  color: string;
  resource?: string;
  points: Pt[][];
  cell?: CellAnchor;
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
function cellRange(mirror: HTMLElement, start: number, quote: string) {
  const text = mirror.firstChild;
  if (
    !text ||
    text.nodeType !== Node.TEXT_NODE ||
    text.textContent?.slice(start, start + quote.length) !== quote
  )
    return;
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, start + quote.length);
  return range;
}

export function cellTextMark(
  field: HTMLTextAreaElement,
  cell: CellAnchor,
  offset: number,
  quote: string,
  color: string,
  wide: boolean,
): Mark | undefined {
  const mirror = field.parentElement?.querySelector<HTMLElement>('.cl-mirror');
  const content = field.closest<HTMLElement>('.node-card');
  const range = mirror && cellRange(mirror, offset, quote);
  if (!content || !range) return;
  const points = rectangles(content, range, wide);
  if (!points.length) return;
  return { id: crypto.randomUUID(), cell, offset, quote, color, wide, points };
}

function quoteRange(content: HTMLElement, mark: Mark) {
  if (mark.cell) {
    const { rowId, column } = mark.cell;
    const mirror = content.querySelector<HTMLElement>(
      '.cl-row[data-row="' + CSS.escape(rowId) + '"] .cl-cell[data-column="' + column + '"] .cl-mirror',
    );
    return mirror && cellRange(mirror, mark.offset ?? 0, mark.quote!);
  }
  if(mark.resource){
    const field=content.querySelector<HTMLElement>(mark.resource==='title'?'.node-title':'.node-preview[data-preview-resource="'+CSS.escape(mark.resource)+'"]');
    if(!field)return;
    content=field;
  }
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
  onTips,
}: {
  sides?: InkSides;
  onTips?: (nodeId: string, tips?: InkTips) => void;
  node: BoardNode;
  active: boolean;
  update?: Update;
  close: () => void;
  link: (e: React.PointerEvent, id: string, key: string, y: number) => void;
  remove: (key: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, choose] = useState(0),
    [page, setPage] = useState('');
  const {color, pick, refresh} = useInkColor();
  useLayoutEffect(() => { if (active) refresh(); }, [active]);
  const [stroke, setStroke] = useState<Pt[]>([]);
  const [anchors, layout] = useState<Map<string, { points: Pt[][]; width?: number }>>(new Map());
  const marks = (node.marks ?? [])
    .filter((m) => !m.cell || anchors.has(m.id))
    .map((m) => ({
      ...m,
      points: anchors.get(m.id)?.points ?? m.points,
      width: anchors.get(m.id)?.width,
    })).filter(m=>!!m.points.at(-1)?.length);
  useLayoutEffect(() => {
    const el = ref.current!,
      content = el.parentElement!.querySelector<HTMLElement>('.node-card-content')!;
    if (!content) return;
    const measure = () => {
      // Match the same outer box used by the board router, including colored borders.
      const card = getComputedStyle(el.parentElement!);
      el.style.inset = [
        card.borderTopWidth,
        card.borderRightWidth,
        card.borderBottomWidth,
        card.borderLeftWidth,
      ]
        .map((value) => `-${value}`)
        .join(' ');
      const map = new Map<string, { points: Pt[][]; width?: number }>();
      for (const m of node.marks ?? []) {
        if (!m.quote || (m.page && m.page !== page)) continue;
        const range = quoteRange(content, m);
        if (range) {
          const pts = rectangles(el, range, m.wide);
          if (pts.length) {
            // Checklist strokes live in the SVG's unit square. Their thickness
            // scales with the text even when only the board transform changes.
            const height = m.cell ? range.getClientRects()[0]?.height / el.getBoundingClientRect().height : 0;
            map.set(m.id, { points: pts, width: height ? height * (m.wide ? 0.94 : 0.13) : undefined });
          }
        }
      }
      layout(map);
      if (onTips) {
        const tips: InkTips = new Map();
        for (const mark of node.marks ?? []) {
          if (mark.page && mark.page !== page) continue;
          const points = map.get(mark.id)?.points ?? (mark.cell ? undefined : mark.points);
          const tip = points?.at(-1)?.at(-1);
          if (tip) tips.set(mark.id, { x: tip[0], y: tip[1] });
        }
        onTips(node.id, tips);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const row of content.querySelectorAll('.cl-row')) ro.observe(row);
    const observer = new MutationObserver(measure);
    observer.observe(content, { childList: true, characterData: true, subtree: true });
    // A family change can move glyphs without changing any box dimensions.
    const settings = el.closest('.board-canvas-live');
    if (node.checklist && settings)
      observer.observe(settings, { attributes: true, attributeFilter: ['style'] });
    return () => {
      ro.disconnect();
      observer.disconnect();
    };
  }, [node.id, node.marks, page, active, node.title, node.summary, node.appearance, node.checklist, onTips]);
  useLayoutEffect(() => () => onTips?.(node.id), [node.id, onTips]);
  const add = (points: Pt[][], quote?: string, onPage = true, offset?: number, cell?: CellAnchor) => {
    const m: Mark = {
      id: crypto.randomUUID(),
      color,
      cell,
      points,
      quote,
      offset,
      wide: mode === 1,
      page: onPage ? page : undefined,
    };
    update?.(node.id, (n) => ({ marks: applyInk(n.marks, m, n.checklist) }));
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
      const start = r.startContainer.parentElement?.closest<HTMLElement>('.cl-mirror');
      const end = r.endContainer.parentElement?.closest<HTMLElement>('.cl-mirror');
      if (start !== end) return;
      const cell = start
        ? {
            rowId: start.closest<HTMLElement>('.cl-row')!.dataset.row!,
            column: Number(start.closest<HTMLElement>('.cl-cell')!.dataset.column),
          }
        : undefined;
      const points = rectangles(ref.current!, r, mode === 1);
      const prefix = document.createRange();
      prefix.selectNodeContents(start ?? card.querySelector('.node-card-content')!);
      prefix.setEnd(r.startContainer, r.startOffset);
      if (points.length) {
        add(points, r.toString(), !!e.target.closest('.node-preview'), prefix.toString().length, cell);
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
        <InkToolbar anchor={ref} mode={mode} choose={choose} color={color} pick={pick} close={close} />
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
            <g
              key={m.id}
              data-cell-ink={m.cell ? m.id : undefined}
              opacity={m.wide ? 0.38 : 0.78}
              stroke={m.color}
              fill="none"
            >
              {m.points.map((p, i) => (
                <polyline
                  key={i}
                  points={p.join(' ')}
                  strokeLinecap={m.cell ? 'butt' : 'round'}
                  vectorEffect={m.cell ? undefined : 'non-scaling-stroke'}
                  strokeWidth={m.width ?? (m.wide ? 16 : 4)}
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
                className="ink-lead"
                x1={x}
                x2={side.x}
                y1={y}
                y2={side.y}
                vectorEffect="non-scaling-stroke"
                strokeWidth={side.width}
                strokeLinecap="round"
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
      {update &&
        marks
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
                  className={m.cell && !active ? 'ink-pin ink-cell-pin' : 'ink-pin'}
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
