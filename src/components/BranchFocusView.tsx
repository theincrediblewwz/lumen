import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { GitFork, LocateFixed, Maximize } from 'lucide-react';
import type { BoardEdge, BoardNode } from '../api';
import { fitToBounds, viewportToTransform, visibleWorldRect, worldToScreen, zoomByFactor, type Size, type Viewport } from '../canvas/CanvasEngine';
import { useCameraMotion } from '../canvas/cameraMotion';
import { focusBranch, layoutFocusBranch, offsetFocusBranch } from '../canvas/branchFocus';
import { EDGE_LABEL_MAX_WIDTH, layoutEdgeLayer } from '../canvas/edgeRouting';
import { namedHeatRelations } from '../canvas/heatRelations';
import type { Box, Pt } from '../canvas/geometry';
import { aggregateHeat, heatLevel, intersects, isolatedHeatLabelZoom, MIN_BOARD_ZOOM, readHeatLabel } from '../canvas/presentation';
import { matchShortcut, shortcut } from '../canvas/shortcuts';
import { EdgeLabel } from './EdgeLabel';
import { NodeCard } from './NodeCard';
import { PAN_STEP, screenTranslation, useCanvasPan } from './useCanvasPan';
import { HeatLabelText, HeatOverview } from './HeatOverview';
import { copyPreviewMemory } from './NodePreview';

const FIT = { minZoom: MIN_BOARD_ZOOM, maxZoom: 1.12, fitPadding: 52 };
const noop = () => {};
type Drag = { pointer: number; capture: Element; start: Pt; viewport: Viewport; moved: boolean; nodeId?: string; offset?: Pt };

function startViewport(scene: ReturnType<typeof layoutFocusBranch>, size: Size): Viewport {
  const overview = fitToBounds(scene.bounds, size, FIT);
  if (overview.zoom >= 0.82) return overview;
  const root = scene.cards[0].box;
  // For a long branch, start with a readable root and the beginning of the workflow.
  const step = scene.cards.find(card => card.step)?.box;
  const zoom = Math.max(MIN_BOARD_ZOOM, Math.min(1, (size.width - 104) / root.w));
  const aim = step && step.x > 0 ? (step.x + Math.min(440, step.w) / 2) / 2 : 0;
  const x = Math.max(52 - root.x * zoom, size.width / 2 - aim * zoom);
  return { x, y: 78 - root.y * zoom, zoom };
}

function recenter(box: Box, size: Size, zoom: number): Viewport {
  return { x: size.width / 2 - (box.x + box.w / 2) * zoom, y: size.height / 2 - (box.y + box.h / 2) * zoom, zoom };
}

export function BranchFocusView({ rootId, nodes, edges, projectId, boardId, docVersions, size, fontStyle, zoomSensitivity, quickMove, onNodeContextMenu }: {
  rootId: string; nodes: BoardNode[]; edges: BoardEdge[]; projectId: string; boardId: string;
  docVersions: Record<string, number>; size: Size; fontStyle: CSSProperties; zoomSensitivity: number; quickMove: boolean;
  onNodeContextMenu: (event: React.MouseEvent, id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const marker = useId().replace(/:/g, '');
  useLayoutEffect(() => { host.current?.focus({ preventScroll: true }); }, []);
  const [memory] = useState(() => copyPreviewMemory(projectId, boardId));
  const [sizes, setSizes] = useState<ReadonlyMap<string, Pick<Box, 'w' | 'h'>>>(() => new Map());
  const [camera, setCamera] = useState<Viewport | null>(null);
  const [locatedHeatId, setLocatedHeatId] = useState<string | null>(null);
  const { active: cameraMotion, animate: animateCamera, cancel: cancelCamera } = useCameraMotion(rootId);
  const [selected, setSelected] = useState(rootId);
  const [dragging, setDragging] = useState(false);
  const [offsets, setOffsets] = useState<ReadonlyMap<string, Pt>>(() => new Map());
  const drag = useRef<Drag>();
  const suppressClick = useRef(false);
  const branch = useMemo(() => focusBranch(nodes, edges, rootId), [nodes, edges, rootId]);
  const layout = useMemo(() => branch && layoutFocusBranch(branch, sizes, size.width), [branch, sizes, size.width]);
  const scene = useMemo(() => layout && offsetFocusBranch(layout, offsets), [layout, offsets]);
  const viewport = camera ?? (scene ? startViewport(scene, size) : { x: 0, y: 0, zoom: 1 });
  const { layers, move: panTo, finish: finishPan } = useCanvasPan(viewport, setCamera);
  const latest = useRef(viewport);
  latest.current = viewport;
  const paintCamera = useCallback((next: Viewport) => {
    latest.current = next;
    setCamera(next);
  }, []);
  const travel = (target: Viewport, arrived?: () => void) => {
    setLocatedHeatId(null);
    animateCamera(latest.current, target, size, paintCamera, arrived);
  };
  const { zoom } = viewport;
  const detailLevel = heatLevel(zoom);
  const world = visibleWorldRect(viewport, size);
  const visible = { x: world.x, y: world.y, w: world.width, h: world.height };
  const heatNodes = useMemo(() => scene?.cards.map(({ node, box, step }) => ({
    ...node, w: box.w, h: box.h, color: step ? 'var(--focus-flow-ink)' : node.color,
  })) ?? [], [scene]);
  const heat = useMemo(() => detailLevel ? aggregateHeat(heatNodes, detailLevel) : [], [detailLevel, heatNodes]);
  const heatMode = detailLevel > 0;
  const heatRelations = useMemo(() => heatMode && scene ? namedHeatRelations(heatNodes, scene.links) : [],
    [heatMode, heatNodes, scene]);
  const boxes = useMemo(() => new Map(scene?.cards.map(card => [card.node.id, card.box])), [scene]);
  const cards = detailLevel ? [] : scene?.cards.filter(card => card.node.id === drag.current?.nodeId || intersects(card.box, visible, 100 / zoom)) ?? [];
  const edgeLayout = useMemo(() => {
    if (!scene || detailLevel) return [];
    return layoutEdgeLayer(boxes, scene.links, zoom).map(item => ({ ...item, step: scene.workflow.has(item.edge.id) }));
  }, [scene, detailLevel, boxes, zoom]);
  const edgeView = { x: -viewport.x, y: -viewport.y, w: size.width, h: size.height };
  const laid = edgeLayout.filter(({ edge, bounds }) =>
    intersects(bounds, edgeView, edge.label ? Math.max(100, EDGE_LABEL_MAX_WIDTH * zoom / 2 + PAN_STEP) : 100));

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (drag.current) return;
      cancelCamera();
      setLocatedHeatId(null);
      const rect = el.getBoundingClientRect();
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      paintCamera(zoomByFactor(latest.current, anchor, Math.exp(-delta * 0.0015 * zoomSensitivity), MIN_BOARD_ZOOM, 3));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [cancelCamera, paintCamera, zoomSensitivity]);

  const measure = useCallback((id: string, w: number, h: number) => {
    if (!w || !h) return;
    setSizes(old => {
      const prev = old.get(id);
      return prev?.w === w && prev.h === h ? old : new Map(old).set(id, { w, h });
    });
  }, []);
  const moveCard = useCallback((id: string, offset: Pt) => {
    setOffsets(previous => {
      const point = previous.get(id);
      if ((point?.x ?? 0) === offset.x && (point?.y ?? 0) === offset.y) return previous;
      const next = new Map(previous);
      if (offset.x || offset.y) next.set(id, offset);
      else next.delete(id);
      return next;
    });
  }, []);
  const finishDrag = useCallback((cancelled: boolean) => {
    const d = drag.current;
    if (!d) return;
    if (!d.nodeId) finishPan();
    drag.current = undefined;
    suppressClick.current = d.moved || cancelled;
    setDragging(false);
    if (cancelled) {
      if (d.moved && d.nodeId && d.offset) moveCard(d.nodeId, d.offset);
      const capture = host.current?.hasPointerCapture(d.pointer) ? host.current : d.capture;
      if (capture.hasPointerCapture(d.pointer)) capture.releasePointerCapture(d.pointer);
    }
  }, [finishPan, moveCard]);
  useEffect(() => {
    const interrupt = () => finishDrag(true);
    const onHidden = () => { if (document.hidden) interrupt(); };
    window.addEventListener('blur', interrupt);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('blur', interrupt);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [finishDrag]);

  if (!scene || !branch) return null;
  const firstStep = scene.cards.find(card => card.step);
  const fitAll = () => travel(fitToBounds(scene.bounds, size, FIT));
  const goToStart = () => { setSelected(rootId); travel(startViewport(scene, size)); };
  const readCard = (id: string, showHeatName = false) => {
    const box = boxes.get(id);
    if (!box) return;
    setSelected(id);
    const preferred = Math.min(1.2, (size.width - 92) / box.w, (size.height - 118) / box.h);
    travel(recenter(box, size, Math.max(0.7, preferred)), showHeatName ? () => setLocatedHeatId(id) : undefined);
  };
  const locate = (id: string, grouped: boolean) => {
    const box = boxes.get(id);
    if (!box) return;
    const isolated = grouped && isolatedHeatLabelZoom(heatNodes, id, zoom);
    if (isolated) travel(recenter(box, size, isolated));
    else readCard(id, true);
  };
  const located = !detailLevel && locatedHeatId ? scene.cards.find(card => card.node.id === locatedHeatId) : undefined;
  const locatedName = readHeatLabel(located?.node.heatLabel);
  const locatedAt = located ? worldToScreen(viewport, { x: located.box.x + located.box.w / 2, y: located.box.y }) : undefined;
  const keepCamera = () => { if (!camera) setCamera(viewport); };
  const startDrag = (event: PointerEvent, id?: string) => {
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey || drag.current) return;
    const target = event.target as Element;
    const control = target.closest('[data-canvas-pan]');
    if (control ? !event.currentTarget.contains(control) : target.closest('button, input, textarea, select, a, [contenteditable]')) return;
    cancelCamera();
    setLocatedHeatId(null);
    const nodeId = quickMove || selected === id ? id : undefined;
    if (!control) event.preventDefault();
    const capture = control ?? event.currentTarget;
    drag.current = { pointer: event.pointerId, capture, start: { x: event.clientX, y: event.clientY }, viewport: latest.current, moved: false,
      nodeId, offset: nodeId ? offsets.get(nodeId) ?? { x: 0, y: 0 } : undefined };
    capture.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    if (event.type === 'pointermove' && !(event.buttons & 1)) { finishDrag(true); return; }
    const dx = event.clientX - d.start.x, dy = event.clientY - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) <= 4) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(true);
      if (event.type === 'pointermove' && !d.nodeId && d.capture !== event.currentTarget) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }
    if (d.nodeId && d.offset) {
      const zoom = d.viewport.zoom;
      moveCard(d.nodeId, { x: d.offset.x + dx / zoom, y: d.offset.y + dy / zoom });
    } else {
      panTo({ ...d.viewport, x: d.viewport.x + dx, y: d.viewport.y + dy });
    }
  };
  const endDrag = (event: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== event.pointerId) return;
    if (event.type === 'pointerup') {
      if (event.button !== 0) return;
      moveDrag(event);
      finishDrag(false);
    } else finishDrag(true);
  };
  const onLostPointerCapture = (event: PointerEvent) => {
    const d = drag.current;
    if (d?.pointer !== event.pointerId || event.currentTarget.hasPointerCapture(d.pointer) || d.capture.hasPointerCapture(d.pointer)) return;
    finishDrag(true);
  };
  const stopDragClick = (event: React.MouseEvent) => {
    if (event.detail && suppressClick.current) { event.preventDefault(); event.stopPropagation(); }
  };

  return <div ref={host} className={`board-canvas board-branch-focus${dragging ? ' is-panning' : ''}${quickMove ? ' is-quick-move' : ''}`}
    data-detail-view={!detailLevel || undefined}
    aria-label="专注视图" role="region" data-focus-root={rootId} tabIndex={0}
    style={{ ...fontStyle, backgroundPosition: `${viewport.x}px ${viewport.y}px` }}
    onPointerDownCapture={event => {
      if (event.isPrimary && event.button === 0) {
        if (drag.current?.pointer === event.pointerId) finishDrag(true);
        suppressClick.current = false;
      }
      keepCamera();
    }} onKeyDownCapture={keepCamera}
    onPointerDown={event => startDrag(event)} onPointerMove={moveDrag}
    onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={onLostPointerCapture}
    onClickCapture={stopDragClick} onDoubleClickCapture={stopDragClick}
    onContextMenu={event => event.preventDefault()} onDragOver={event => event.preventDefault()} onDrop={event => event.preventDefault()}
    onKeyDown={event => {
      const card = (event.target as HTMLElement).closest<HTMLElement>('.node-card');
      if (card === event.target && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault(); readCard(card.dataset.nodeId!); return;
      }
      if (matchShortcut(event.nativeEvent, shortcut('fit')!)) { event.preventDefault(); fitAll(); return; }
      const factor = matchShortcut(event.nativeEvent, shortcut('zoom-in')!) ? 1.2 : matchShortcut(event.nativeEvent, shortcut('zoom-out')!) ? 1 / 1.2 : 0;
      if (factor) {
        event.preventDefault();
        const pending = cameraMotion.current?.target ?? latest.current;
        travel(zoomByFactor(pending, { x: size.width / 2, y: size.height / 2 }, factor, MIN_BOARD_ZOOM, 3));
      }
    }}>
    <div className="canvas-toolbar branch-focus-toolbar" role="toolbar" aria-label="专注视图工具">
      <button className="tb-btn" type="button" title="回到起点" aria-label="回到起点" onClick={goToStart}><LocateFixed size={16} aria-hidden="true"/></button>
      <button className="tb-btn" type="button" title="适配整个分支" aria-label="适配整个分支" onClick={fitAll}><Maximize size={16} aria-hidden="true"/></button>
      {firstStep && <button className="tb-btn focus-flow-jump" type="button" title="定位流程" onClick={() => readCard(firstStep.node.id)}><GitFork size={16} aria-hidden="true"/>流程</button>}
    </div>
    <svg className="edge-layer" aria-hidden="true">
      <defs>
        <marker id={`${marker}-arrow`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0L10 5L0 10z" fill="var(--edge-color)"/>
        </marker>
        <marker id={`${marker}-step`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0 0L10 5L0 10z" fill="var(--focus-flow-ink)"/>
        </marker>
      </defs>
      <g ref={layers.edges} transform={`translate(${viewport.x},${viewport.y})`}>
        {laid.map(({ edge, geo, step }) => <path key={edge.id} className={`edge-line${step ? ' focus-step-line' : ''}`} fill="none" d={geo.d}
          data-from={edge.from} data-to={edge.to} markerEnd={edge.directed ? `url(#${marker}-${step ? 'step' : 'arrow'})` : undefined} />)}
      </g>
    </svg>
    <div ref={layers.captions} className="edge-label-layer is-detail" style={{ transform: screenTranslation(viewport) }}>{laid.map(({ edge, geo }) => edge.label &&
      <EdgeLabel key={edge.id} label={edge.label} x={geo.labelPoint.x} y={geo.labelPoint.y} zoom={zoom} />)}</div>
    {detailLevel > 0 && <HeatOverview layers={layers} key={detailLevel} cells={heat}
      relations={heatRelations} level={detailLevel} viewport={viewport} size={size} description="专注分支概览" onLocate={locate}
      onExpand={cell => travel(recenter(cell, size, Math.min(1, (cameraMotion.current?.target.zoom ?? zoom) * 2)))} />}
    {locatedAt && locatedName && <div className="heat-label-destination" style={{ left: locatedAt.x, top: locatedAt.y }}>
      <HeatLabelText label={locatedName}/>
    </div>}
    <div ref={layers.world} className="canvas-world" style={{ transform: viewportToTransform(viewport), transformOrigin: '0 0', ['--image-pager-scale' as string]: 1 / Math.min(zoom, 1) }}>
      {cards.map(({ node, box, step }) => <div key={node.id} className={`branch-focus-card${step ? ' is-flow-step' : ''}`}
        data-focus-step={step || undefined} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} onDoubleClickCapture={event => {
          if (!(event.target as HTMLElement).closest('button')) readCard(node.id);
        }}>
        <NodeCard node={{ ...node, x: 0, y: 0 }} projectId={projectId} boardId={boardId} docVersions={docVersions}
          selected={selected === node.id} editing={false} showAnchors={false} hideHandles previewMemory={memory}
          flowStep={!!node.flowOwnerId} imageWidthLimit={step || node.flowOwnerId ? Math.max(240, size.width - 100) : undefined}
          onOpen={setSelected} onPointerDown={event => { event.stopPropagation(); startDrag(event, node.id); }} onMeasure={measure}
          onAnchorPointerDown={noop} onResizeStart={noop} onStartEdit={noop} onContextMenu={onNodeContextMenu} onCommit={noop} onEditCancel={noop} onExitEdit={noop} onHoverChange={noop}/>
        {step > 0 && <span className="flow-step-number" aria-label={`第 ${step} 步`}>{step}</span>}
      </div>)}
    </div>
    <output className="branch-focus-zoom" aria-label="专注视图缩放">{zoom < 0.01 ? (zoom * 100).toFixed(1) : Math.round(zoom * 100)}%</output>
  </div>;
}
