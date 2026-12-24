import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { PAN_STEP, screenTranslation, type HeatLayers } from './useCanvasPan';
import { useCanvasEvents } from './useCanvasEvents';
import { createPortal } from 'react-dom';
import { visibleWorldRect, type Size, type Viewport } from '../canvas/CanvasEngine';
import { edgeGeometry, segmentHitsBox, type Box } from '../canvas/geometry';
import type { HeatRelation } from '../canvas/heatRelations';
import { flowHighlight } from '../canvas/preview';
import { intersects, type HeatCell, type HeatLabel } from '../canvas/presentation';

export function HeatLabelText({ label, children, size = label.fontSize }: { label: HeatLabel; children?: ReactNode; size?: number }) {
  return <span className="heat-label-text" style={{ '--heat-label-color': label.color, fontSize: size } as CSSProperties}>
    {children ?? label.name}
  </span>;
}

type Popup = { cellId: string; trigger: HTMLButtonElement; x: number; focus: boolean };

function layoutHeatArrows(cells: HeatCell[], relations: HeatRelation[], zoom: number, maxWidth: number) {
  const byNode = new Map<string, HeatCell>();
  const anchors = new Map<HeatCell, { name: string; box: Box }>();
  for (const cell of cells) {
    if (!cell.labels.length) continue;
    for (const label of cell.labels) byNode.set(label.nodeId, cell);
    const single = cell.labels.length === 1 ? cell.labels[0] : undefined;
    const name = single?.name ?? cell.labels.length + ' 个重要节点';
    const fontSize = single?.fontSize ?? 16;
    const centerX = single ? single.x * zoom : cell.x * zoom + Math.max(8, cell.w * zoom) / 2;
    const centerY = single ? single.y * zoom : cell.y * zoom + Math.max(8, cell.h * zoom) / 2;
    const textWidth = Array.from(name).reduce((width, char) => width + (/^[\x00-\x7f]$/.test(char) ? .68 : 1.05) * fontSize, 0);
    const w = Math.min(maxWidth, textWidth + 16) + 12;
    const h = Math.ceil(textWidth / Math.max(1, maxWidth - 16)) * fontSize * 1.42 + 12;
    anchors.set(cell, { name, box: { x: centerX - w / 2, y: centerY - h / 2, w, h } });
  }

  const links = new Map<string, { from: HeatCell; to: HeatCell }>();
  for (const relation of relations) {
    const from = byNode.get(relation.from), to = byNode.get(relation.to);
    if (from && to && from !== to) links.set(from.id + ':' + to.id, { from, to });
  }
  return [...links].flatMap(([id, { from, to }]) => {
    const start = anchors.get(from)!, end = anchors.get(to)!;
    if (intersects(start.box, end.box, 6)) return [];
    const offset = links.has(to.id + ':' + from.id) ? 5 : 0;
    return [{ id, name: start.name + ' → ' + end.name, geometry: edgeGeometry(start.box, end.box, offset) }];
  });
}

function HeatArrows({ layers, cells, relations, viewport, size }: {
  layers: HeatLayers;
  cells: HeatCell[]; relations: HeatRelation[]; viewport: Viewport; size: Size;
}) {
  const marker = useId().replace(/:/g, '');
  const { x, y, zoom } = viewport;
  const maxLabelWidth = Math.min(288, window.innerWidth * .44);
  // Every endpoint stays anchored to its region, including regions outside the current viewport.
  const paths = useMemo(() => layoutHeatArrows(cells, relations, zoom, maxLabelWidth), [cells, relations, zoom, maxLabelWidth]);
  const view = { x: -x, y: -y, w: size.width, h: size.height };
  const visible = paths.filter(({ geometry }) => segmentHitsBox(geometry.start, geometry.end, view, PAN_STEP + 12));
  if (!visible.length) return null;

  return <svg className="heat-arrows" aria-label="热力区域连线" role="img">
    <defs><marker id={marker} viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0 0L10 5L0 10z" fill="currentColor" />
    </marker></defs>
    <g ref={layers.arrows} transform={'translate(' + x + ',' + y + ')'}>
      {visible.map(({ id, name, geometry }) => <path key={id} d={geometry.d} markerEnd={'url(#' + marker + ')'}>
        <title>{name}</title>
      </path>)}
    </g>
  </svg>;
}

export function HeatOverview({ layers, cells, relations, level, viewport, size, description, onExpand, onLocate, onEdit }: {
  layers: HeatLayers; cells: HeatCell[]; relations: HeatRelation[]; level: number; viewport: Viewport; size: Size; description: string;
  onExpand: (cell: HeatCell) => void;
  onLocate: (nodeId: string, grouped: boolean) => void;
  onEdit?: (cell: HeatCell, event: MouseEvent) => void;
}) {
  const id = useId();
  const [popup, setPopup] = useState<Popup | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const view = visibleWorldRect(viewport, size);
  const visibleBox = { x: view.x, y: view.y, w: view.width, h: view.height };
  const visibleCells = cells.filter(cell => intersects(cell, visibleBox, 80 / viewport.zoom));
  const members = popup ? visibleCells.find(cell => cell.id === popup.cellId)?.labels : undefined;

  function clearClose() {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }
  function closeSoon() {
    clearClose();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      if (!list.current?.contains(document.activeElement)) setPopup(null);
    }, 200);
  }
  function open(cellId: string, trigger: HTMLButtonElement, x: number, focus = false) {
    clearClose();
    setPopup(previous => previous?.cellId === cellId && !focus ? previous : { cellId, trigger, x, focus });
  }

  useLayoutEffect(() => { setPopup(null); clearClose(); }, [viewport.x, viewport.y, viewport.zoom]);
  useEffect(() => clearClose, []);
  useLayoutEffect(() => {
    const el = list.current;
    if (!popup || !el) return;
    el.style.maxHeight = '';
    const trigger = popup.trigger.getBoundingClientRect();
    const pad = 8, gap = 6;
    const below = window.innerHeight - trigger.bottom - gap - pad;
    const above = trigger.top - gap - pad;
    const openAbove = el.offsetHeight > below && above > below;
    el.style.maxHeight = `${Math.min(el.offsetHeight, Math.max(60, openAbove ? above : below))}px`;
    el.style.left = `${Math.max(pad, Math.min(popup.x - 20, window.innerWidth - el.offsetWidth - pad))}px`;
    el.style.top = `${Math.max(pad, openAbove ? trigger.top - gap - el.offsetHeight : trigger.bottom + gap)}px`;
    if (popup.focus) el.querySelector('button')?.focus({ preventScroll: true });
  }, [popup, members]);
  useEffect(() => {
    if (!popup) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!list.current?.contains(target) && !popup.trigger.contains(target)) setPopup(null);
    };
    const close = () => setPopup(null);
    const dragged = (event: PointerEvent) => {
      if (event.buttons & 1) outside(event);
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('pointermove', dragged, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('pointermove', dragged, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [popup]);

  const { edit, ...actions } = useCanvasEvents({
    open, closeSoon, close: () => setPopup(null), onExpand, onLocate,
    edit: (cell: HeatCell, event: MouseEvent) => onEdit?.(cell, event),
  });
  return <>
    <div className="heat-layer" aria-label={description} data-level={level}>
      {relations.length > 0 && <HeatArrows layers={layers} cells={cells} relations={relations} viewport={viewport} size={size} />}
      <div ref={layers.heat} className="heat-pan" style={{ transform: screenTranslation(viewport) }}>
        {visibleCells.map(cell => <HeatRegion key={cell.id} id={id} cell={cell} zoom={viewport.zoom}
          active={popup?.cellId === cell.id && cell.labels.length > 1} {...actions} onEdit={onEdit && edit} />)}
      </div>
    </div>
    {popup && members && members.length > 1 && createPortal(<div id={id} ref={list}
      className="heat-label-list" role="dialog" aria-label="重要节点" onPointerEnter={clearClose} onPointerLeave={closeSoon}
      onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) closeSoon(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); setPopup(null); popup.trigger.focus({ preventScroll: true }); }
      }}>
      {members.map(label => <button type="button" key={label.nodeId} onClick={event => {
        event.stopPropagation(); setPopup(null); onLocate(label.nodeId, true);
      }}><HeatLabelText label={label}/></button>)}
    </div>, document.body)}
  </>;
}

const HeatRegion = memo(function HeatRegion({ cell, zoom, id, active, open, close, closeSoon, onExpand, onLocate, onEdit }: {
  cell: HeatCell; zoom: number; id: string; active: boolean;
  open: (cellId: string, trigger: HTMLButtonElement, x: number, focus?: boolean) => void;
  close: () => void; closeSoon: () => void;
  onExpand: (cell: HeatCell) => void;
  onLocate: (nodeId: string, grouped: boolean) => void;
  onEdit?: (cell: HeatCell, event: MouseEvent) => void;
}) {
  const single = cell.labels.length === 1 ? cell.labels[0] : undefined;
  const named = cell.labels.length > 0;
  const counts = `${cell.count} 个节点${cell.flowCount ? ` · ${cell.flowCount} 个含子流程` : ''}`;
  return <div className={`heat-region${active ? ' is-active' : ''}`}
    style={{ left: cell.x * zoom, top: cell.y * zoom, width: Math.max(8, cell.w * zoom), height: Math.max(8, cell.h * zoom) }}
    onDoubleClick={event => event.stopPropagation()}
    onContextMenu={event => {
      event.preventDefault(); event.stopPropagation(); close(); onEdit?.(cell, event);
    }}>
    <button type="button" className={`heat-cell${cell.flowCount ? ' has-flow' : ''}${named ? ' has-heat-name' : ''}`}
      data-canvas-pan=""
      data-count={cell.count} data-flow-count={cell.flowCount} title={`${counts} · 点击逐级放大`}
      aria-label={`放大包含 ${counts} 的热力区域`} style={{
        opacity: cell.flowCount ? 1 : Math.min(.95, .45 + Math.log2(cell.count + 1) * .08),
        '--heat-color': cell.color || 'var(--accent)', '--flow-glow': flowHighlight(cell.flowColor),
      } as CSSProperties} onClick={event => { event.stopPropagation(); onExpand(cell); }}
      onKeyDown={event => {
        if (onEdit && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
        }
      }}>
      {cell.count > 1 && <span className="heat-cell-count">{cell.count}</span>}
    </button>
    {single && <button type="button" className="heat-label-anchor" data-heat-node={single.nodeId} data-canvas-pan=""
      title={`定位到 ${single.name}`} style={{ left: (single.x - cell.x) * zoom, top: (single.y - cell.y) * zoom }}
      onClick={event => { event.stopPropagation(); onLocate(single.nodeId, false); }}>
      <HeatLabelText label={single}/>
    </button>}
    {cell.labels.length > 1 && <button type="button" className="heat-label-anchor heat-label-summary" data-canvas-pan=""
      aria-haspopup="dialog" aria-expanded={active} aria-controls={active ? id : undefined}
      onPointerEnter={event => open(cell.id, event.currentTarget, event.clientX)} onPointerLeave={closeSoon}
      onClick={event => {
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        open(cell.id, event.currentTarget, event.detail ? event.clientX : box.left + box.width / 2, !event.detail);
      }} onKeyDown={event => { if (event.key === 'Escape' && active) { event.stopPropagation(); close(); } }}>
      <HeatLabelText label={cell.labels[0]} size={16}>{cell.labels.length} 个重要节点</HeatLabelText>
    </button>}
  </div>;
});
