import { BookOpen, ChevronDown, ChevronRight, ExternalLink, FileDiff, FileDown, ListTree, Maximize, Pencil, Redo2, RotateCw, Send, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { api, type MarkdownBridgeReview, type MarkdownBridgeStatus, type MarkdownBridgeTarget } from '../api';
import { centerWorldPointAt, fitToBounds, visibleWorldRect, zoomByFactor, type Rect, type Vec2, type Viewport } from '../canvas/CanvasEngine';
import { useCameraMotion } from '../canvas/cameraMotion';
import { layoutDocument, previewHeight, sectionConnections, type SectionCard } from '../documents/documentLayout';
import { reconcileDocumentLayout, type DocumentChanges, type LayoutState } from '../documents/documentReview';
import { matchShortcut, shortcut } from '../canvas/shortcuts';
import { DOCUMENT_ROOT, editSection, invertMarkdownPatch, parseDocumentOutline, sectionBody, type MarkdownPatch, type Section } from '../documents/structure';
import { ConfirmAction } from './ConfirmAction';
import { ContextMenu, type ContextMenuState } from './ContextMenu';
import { MarkdownSectionEditor } from './MarkdownSectionEditor';
import { MarkdownDraftReview } from './MarkdownDraftReview';
import { MarkdownFullPreview } from './MarkdownFullPreview';
import { MarkdownView } from './MarkdownView';
import './markdownDocumentCanvas.css';

type Presentation = { view: Viewport; details: boolean; collapsed: string[]; offsets: Record<string, Vec2>; bodyHeights: Record<string, number> };
type Drag = { pointer: number; start: Vec2; view: Viewport; section?: string; offset?: Vec2; moved: boolean };
type Edit = { forward: MarkdownPatch; inverse: MarkdownPatch; layout?: { before: LayoutState; after: LayoutState } };

const historyLimit = 24;
const intersects = (a: Rect, b: Rect) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
const label = (section: Section, title: string) => section.level ? section.title || '空标题' : title;
const viewLimits = { minZoom: 0.03, maxZoom: 2.5, fitPadding: 60 };

function restorePresentation(key: string, sections: Section[]): Presentation {
  const defaults = { view: { x: 64, y: 125, zoom: 0.92 }, details: false, offsets: {}, bodyHeights: {},
    collapsed: sections.filter(section => section.level >= 2 && section.children.length > 0).map(section => section.id) };
  try {
    const state = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!state) return defaults;
    const view = state.view;
    const validView = view && Number.isFinite(view.x) && Number.isFinite(view.y) &&
      view.zoom >= viewLimits.minZoom && view.zoom <= viewLimits.maxZoom;
    const offsets = Object.fromEntries(sections.flatMap(({ id }) => {
      const point = state.offsets?.[id];
      return point && Number.isFinite(point.x) && Number.isFinite(point.y) ? [[id, point]] : [];
    }));
    const bodyHeights = Object.fromEntries(sections.flatMap(({ id }) => {
      const height = state.bodyHeights?.[id];
      return Number.isFinite(height) && height >= 56 && height <= 220 ? [[id, height]] : [];
    }));
    return { view: validView ? view : defaults.view, details: state.details === true, offsets, bodyHeights,
      collapsed: Array.isArray(state.collapsed) ? state.collapsed.filter((id: unknown) => typeof id === 'string') : defaults.collapsed };
  } catch { return defaults; }
}

function sectionAfterPatch(id: string, patch: MarkdownPatch): string | undefined {
  if (id === DOCUMENT_ROOT) return id;
  const start = Number(id.slice('section-'.length));
  if (start < patch.start) return id;
  if (start >= patch.end) return `section-${start + patch.replacement.length - (patch.end - patch.start)}`;
  if (start === patch.start && patch.replacement) return id;
  return undefined;
}

export function MarkdownDocumentCanvas({ name, source, storageKey, syncLocked, fullscreen, onEdit, onExport, bridgeTarget, bridgeTransferId, onNotice, reviewSignal }: {
  name: string;
  source: string;
  storageKey: string;
  syncLocked: boolean;
  fullscreen: boolean;
  onEdit: (patch: MarkdownPatch, reviewId?: string) => Promise<void>;
  onExport: () => void;
  bridgeTarget?: MarkdownBridgeTarget;
  bridgeTransferId?: string;
  reviewSignal?: { id: string; nonce: number };
  onNotice: (message: string) => void;
}) {
  const outline = useMemo(() => parseDocumentOutline(source), [source]);
  const [initial] = useState(() => restorePresentation(storageKey, outline.sections));
  const [view, setView] = useState(initial.view);
  const viewport = useRef(view);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [details, setDetails] = useState(initial.details);
  const [collapsed, setCollapsed] = useState(() => new Set(initial.collapsed));
  const [offsets, setOffsets] = useState(initial.offsets);
  const [bodyHeights, setBodyHeights] = useState(initial.bodyHeights);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [fullPreview, setFullPreview] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [pendingDeletion, setPendingDeletion] = useState<Section>();
  const [menu, setMenu] = useState<ContextMenuState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [bridgeStatus, setBridgeStatus] = useState<MarkdownBridgeStatus>();
  const [availableReview, setAvailableReview] = useState<MarkdownBridgeReview | null>(null);
  const [reviewing, setReviewing] = useState<MarkdownBridgeReview>();
  const [reviewError, setReviewError] = useState('');
  const autoReview = useRef<number>();
  const [sendingDraft, setSendingDraft] = useState(false);
  const sending = useRef(false);
  const [history, setHistory] = useState<{ undo: Edit[]; redo: Edit[] }>({ undo: [], redo: [] });
  const writing = useRef(false);
  const pendingWrite = useRef<Promise<void>>();
  const drag = useRef<Drag>();
  const suppressClick = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  const pendingLocate = useRef<{ id: string; read: boolean }>();
  const pendingAnchor = useRef<{ id: string; x: number; y: number }>();
  const pendingScroll = useRef<Map<string, { top: number; left: number }>>();
  const { animate, cancel } = useCameraMotion(storageKey);
  const paint = useCallback((next: Viewport) => { viewport.current = next; setView(next); }, []);
  const blocked = syncLocked || busy;
  const canSend = !!bridgeTarget && (!bridgeTransferId || !!bridgeStatus);
  const returning = bridgeStatus?.linked === true;
  const requestedReview = reviewSignal?.id, reviewNonce = reviewSignal?.nonce;

  useEffect(() => {
    setBridgeStatus(undefined);
    if (!bridgeTarget || !bridgeTransferId) return;
    let active = true;
    void api.markdownBridgeStatus(bridgeTarget).then(status => {
      if (active) setBridgeStatus(status);
    }).catch(error => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [bridgeTarget, bridgeTransferId]);

  useEffect(() => {
    if (!bridgeTarget) return;
    let active = true;
    void api.markdownBridgeReview(bridgeTarget, requestedReview).then(review => {
      if (active) setAvailableReview(review);
    }).catch(error => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [bridgeTarget, requestedReview, reviewNonce, source]);

  useEffect(() => {
    if (availableReview?.id !== requestedReview || !availableReview || availableReview.current !== source || reviewNonce === undefined || autoReview.current === reviewNonce
        || reviewing || editing || blocked || pendingDeletion || document.querySelector('[aria-modal="true"], dialog[open]')) return;
    autoReview.current = reviewNonce;
    setReviewError('');
    setReviewing(availableReview);
  }, [availableReview, requestedReview, reviewNonce, reviewing, editing, blocked, pendingDeletion, source]);

  const presentation = useRef({ details, collapsed, offsets, bodyHeights });
  presentation.current = { details, collapsed, offsets, bodyHeights };
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    const save = () => {
      const { details, collapsed, offsets, bodyHeights } = presentation.current;
      try { localStorage.setItem(storageKey, JSON.stringify({ view: viewport.current, details, collapsed: [...collapsed], offsets, bodyHeights })); }
      catch { /* Reading and editing remain available if local preferences are unavailable. */ }
    };
    window.addEventListener('pagehide', save);
    const close = (event: Event) => {
      save();
      if (pendingWrite.current) {
        const pending = (event as CustomEvent<{ pending?: Promise<void>[] }>).detail?.pending;
        if (pending) pending.push(pendingWrite.current);
        else event.preventDefault();
      }
    };
    window.addEventListener('lumen:before-window-close', close);
    return () => { save(); window.removeEventListener('pagehide', save); window.removeEventListener('lumen:before-window-close', close); };
  }, [storageKey]);

  const heights = useMemo(() => details ? new Map(outline.sections.map(section => [section.id, bodyHeights[section.id] ?? previewHeight(sectionBody(source, section))])) : new Map<string, number>(), [outline, source, details, bodyHeights]);
  const cards = useMemo(() => layoutDocument(outline, collapsed, details, section => heights.get(section.id) ?? 0, offsets), [outline, collapsed, details, heights, offsets]);
  const byId = useMemo(() => new Map(cards.map(card => [card.section.id, card])), [cards]);
  const connections = useMemo(() => sectionConnections(cards), [cards]);
  const area = visibleWorldRect(view, size);
  const padding = 96 / view.zoom;
  const visible = { x: area.x - padding, y: area.y - padding, width: area.width + 2 * padding, height: area.height + 2 * padding };

  const moveTo = useCallback((card: SectionCard, read: boolean) => {
    const zoom = read ? Math.max(0.85, Math.min(1.25, viewport.current.zoom)) : viewport.current.zoom;
    const width = host.current?.clientWidth ?? 0;
    const height = host.current?.clientHeight ?? 0;
    const target = centerWorldPointAt({ ...viewport.current, zoom }, { x: card.x + card.width / 2, y: card.y + card.height / 2 },
      { x: width * 0.52, y: height * 0.53 });
    animate(viewport.current, target, { width, height }, paint);
  }, [animate, paint]);

  useLayoutEffect(() => {
    const scroll = pendingScroll.current;
    pendingScroll.current = undefined;
    if (scroll) for (const card of host.current?.querySelectorAll<HTMLElement>('[data-section-id]') ?? []) {
      const position = scroll.get(card.dataset.sectionId ?? '');
      if (position) card.querySelector('.markdown-card-body')?.scrollTo(position);
    }
    const locate = pendingLocate.current;
    if (locate) {
      pendingLocate.current = undefined;
      const card = byId.get(locate.id);
      if (card) moveTo(card, locate.read);
      return;
    }
    const anchor = pendingAnchor.current;
    pendingAnchor.current = undefined;
    const card = anchor && byId.get(anchor.id);
    if (card && anchor) {
      const previous = viewport.current;
      paint({ ...previous, x: previous.x + (anchor.x - card.x) * previous.zoom, y: previous.y + (anchor.y - card.y) * previous.zoom });
    }
  }, [byId, moveTo, paint]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('.markdown-canvas-tools, .markdown-outline')) return;
      if (target instanceof Element && target.closest('.markdown-card-body') && !event.ctrlKey && !event.metaKey && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) return;
      event.preventDefault();
      if (drag.current) return;
      cancel();
      const bounds = element.getBoundingClientRect();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? bounds.height : 1;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY) && !event.ctrlKey) {
        paint({ ...viewport.current, x: viewport.current.x - event.deltaX * unit, y: viewport.current.y - event.deltaY * unit });
      } else {
        paint(zoomByFactor(viewport.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
          Math.exp(-event.deltaY * unit * 0.0015), viewLimits.minZoom, viewLimits.maxZoom));
      }
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [cancel, paint]);

  function preserveAnchor(id = selected ?? DOCUMENT_ROOT) {
    cancel();
    const card = byId.get(id);
    if (card) pendingAnchor.current = { id, x: card.x, y: card.y };
  }

  function jump(section: Section) {
    setSelected(section.id);
    const card = byId.get(section.id);
    if (card) { moveTo(card, true); return; }
    const next = new Set(collapsed);
    let parent = section.parent;
    while (parent) { next.delete(parent); parent = outline.byId.get(parent)?.parent; }
    pendingLocate.current = { id: section.id, read: true };
    setCollapsed(next);
  }

  function fit() {
    const bounds = cards.reduce((box, card) => ({
      left: Math.min(box.left, card.x), top: Math.min(box.top, card.y),
      right: Math.max(box.right, card.x + card.width), bottom: Math.max(box.bottom, card.y + card.height),
    }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    const target = fitToBounds({ x: bounds.left, y: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top }, size, viewLimits);
    animate(viewport.current, target, size, paint);
  }

  function fold(section: Section) {
    preserveAnchor(section.id);
    const next = new Set(collapsed);
    if (next.has(section.id)) next.delete(section.id);
    else next.add(section.id);
    setCollapsed(next);
  }

  async function commit(patch: MarkdownPatch, direction: 'edit' | 'undo' | 'redo',
    approval?: { id: string; changes: DocumentChanges }, restored?: LayoutState) {
    if (writing.current || syncLocked) throw new Error('正在保存或同步，请稍后再试');
    const inverse = invertMarkdownPatch(source, patch);
    const start = { collapsed, offsets, bodyHeights, selected };
    const planned = approval && reconcileDocumentLayout(source, patch.replacement, outline, parseDocumentOutline(patch.replacement),
      approval.changes, details, start);
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      let scroll: typeof pendingScroll.current;
      if (planned) {
        cancel();
        pendingLocate.current = undefined;
        pendingAnchor.current = undefined;
        scroll = new Map();
        for (const card of host.current?.querySelectorAll<HTMLElement>('[data-section-id]') ?? []) {
          const id = planned.sections.get(card.dataset.sectionId ?? '');
          const body = card.querySelector('.markdown-card-body');
          if (id && body) scroll.set(id, { top: body.scrollTop, left: body.scrollLeft });
        }
      }
      pendingWrite.current = onEdit(patch, approval?.id);
      await pendingWrite.current;
      pendingScroll.current = scroll;
      const layout = planned?.layout ?? restored;
      if (layout) {
        setCollapsed(layout.collapsed);
        setOffsets(layout.offsets);
        setBodyHeights(layout.bodyHeights);
        setSelected(layout.selected);
      } else {
        const remap = <T,>(items: Record<string, T>) => Object.fromEntries(Object.entries(items).flatMap(([id, value]) => {
          const next = sectionAfterPatch(id, patch);
          return next ? [[next, value]] : [];
        }));
        setCollapsed(items => new Set([...items].flatMap(id => sectionAfterPatch(id, patch) ?? [])));
        setOffsets(remap);
        setBodyHeights(remap);
        setSelected(id => id ? sectionAfterPatch(id, patch) : undefined);
      }
      setHistory(previous => {
        if (direction === 'undo') return { undo: previous.undo.slice(0, -1), redo: [...previous.redo, previous.undo.at(-1)!] };
        if (direction === 'redo') return { undo: [...previous.undo, previous.redo.at(-1)!], redo: previous.redo.slice(0, -1) };
        const edit = { forward: patch, inverse, layout: planned ? { before: start, after: planned.layout } : undefined };
        return { undo: [...previous.undo, edit].slice(-historyLimit), redo: [] };
      });
    } finally {
      pendingWrite.current = undefined;
      writing.current = false;
      setBusy(false);
    }
  }

  const report = (message: unknown) => setError(String(message).replace(/^Error:\s*/, ''));

  function finishReview(changes?: DocumentChanges) {
    if (!bridgeTarget || !reviewing || blocked || writing.current) return;
    const target = bridgeTarget, review = reviewing;
    setReviewError('');
    void (async () => {
      if (changes) {
        if (review.current !== source || review.conflict) return;
        await commit({ start: 0, end: source.length, replacement: review.text }, 'edit', { id: review.id, changes });
        onNotice('已更新原白板正文');
      } else {
        setBusy(true);
        try { await api.markdownBridgeIgnoreReview(target, review.id); }
        finally { setBusy(false); }
      }
      setReviewing(undefined);
      setAvailableReview(null);
      await api.markdownBridgeReview(target).then(setAvailableReview).catch(report);
    })().catch(error => setReviewError(String(error).replace(/^Error:\s*/, '')));
  }

  async function sendDraft(retry: boolean) {
    if (!bridgeTarget || sending.current) return;
    sending.current = true;
    setSendingDraft(true);
    setError('');
    try {
      if (!returning) {
        await api.markdownBridgeSend(bridgeTarget);
        onNotice('稿件已送到 TextCompare');
        return;
      }
      const comparison = await api.markdownBridgeReturn(bridgeTarget, retry);
      setBridgeStatus(previous => ({ linked: true, pending: previous?.pending ?? false, comparison }));
      onNotice('稿件已送回 TextCompare');
      if (!comparison.openedInDesktop) {
        await api.markdownBridgeOpenComparison(bridgeTarget).catch(() => report('稿件已回传，可点击「打开回传对比」重试打开。'));
      }
    } catch (error) { report(error); }
    finally {
      if (returning) await api.markdownBridgeStatus(bridgeTarget).then(setBridgeStatus).catch(report);
      sending.current = false;
      setSendingDraft(false);
    }
  }
  const reverse = (redo: boolean) => {
    const edit = (redo ? history.redo : history.undo).at(-1);
    if (edit) void commit(redo ? edit.forward : edit.inverse, redo ? 'redo' : 'undo', undefined,
      redo ? edit.layout?.after : edit.layout?.before).catch(report);
  };

  function openEditor(section: Section) {
    if (blocked) return;
    setSelected(section.id);
    setEditing(section.id);
  }

  function sectionMenu(event: MouseEvent, section: Section) {
    event.preventDefault();
    if (blocked) return;
    setSelected(section.id);
    setMenu({ x: event.clientX, y: event.clientY, items: [
      { type: 'item', label: '编辑章节…', onClick: () => openEditor(section) },
      ...(section.children.length ? [{ type: 'item' as const, label: collapsed.has(section.id) ? '展开子章节' : '收起子章节', onClick: () => fold(section) }] : []),
      ...(section.level ? [{ type: 'item' as const, label: '删除分支…', danger: true, onClick: () => setPendingDeletion(section) }] : []),
    ] });
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (drag.current || !event.isPrimary || event.button !== 0 && event.button !== 1) return;
    suppressClick.current = false;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('.markdown-canvas-tools, .markdown-outline, .markdown-card-action, .markdown-card-body')) return;
    cancel();
    const id = target.closest<HTMLElement>('[data-section-id]')?.dataset.sectionId;
    const section = id && id === selected && event.button === 0 && !blocked ? id : undefined;
    drag.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, section,
      offset: section ? offsets[section] : undefined, view: viewport.current, moved: false };
    target.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    const x = event.clientX - gesture.start.x, y = event.clientY - gesture.start.y;
    if (!gesture.moved && Math.hypot(x, y) < 5) return;
    gesture.moved = true;
    if (gesture.section) {
      setOffsets(old => ({ ...old, [gesture.section!]: { x: (gesture.offset?.x ?? 0) + x / gesture.view.zoom, y: (gesture.offset?.y ?? 0) + y / gesture.view.zoom } }));
    } else paint({ ...gesture.view, x: gesture.view.x + x, y: gesture.view.y + y });
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    suppressClick.current = drag.current.moved;
    drag.current = undefined;
  }

  const section = editing ? outline.byId.get(editing) : undefined;
  return <div ref={host} className="markdown-document-canvas board-canvas-live" aria-busy={busy || undefined}
    aria-label="Markdown 文档白板" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd}
    onKeyDown={event => {
      if (blocked || editing || fullPreview || menu || pendingDeletion) return;
      const undo = matchShortcut(event.nativeEvent, shortcut('undo')!);
      const redo = matchShortcut(event.nativeEvent, shortcut('redo')!);
      if (undo || redo) { event.preventDefault(); event.stopPropagation(); reverse(redo); }
    }}
    onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}
    onClickCapture={event => {
      if (!suppressClick.current || !event.detail) return;
      suppressClick.current = false;
      event.stopPropagation();
    }} onDoubleClickCapture={event => {
      if (suppressClick.current) event.stopPropagation();
    }}>
    <div className="markdown-canvas-world canvas-world" style={{ transform: `translate3d(${view.x}px,${view.y}px,0) scale(${view.zoom})` }}>
      <svg className="markdown-branch-arrows" aria-hidden="true">
        {connections.filter(connection => intersects(connection.bounds, visible)).map(connection => <path key={connection.id} d={connection.path} />)}
      </svg>
      {cards.filter(card => intersects(card, visible)).map(card => {
        const { section } = card;
        const title = label(section, name);
        const folded = collapsed.has(section.id);
        const showBody = details && !!heights.get(section.id) && view.zoom >= 0.22;
        return <article className={`markdown-section-card${section.id === selected ? ' is-selected' : ''}`} key={section.id}
          data-section-id={section.id} aria-label={title} style={{ left: card.x, top: card.y, width: card.width, height: card.height }}
          onContextMenu={event => sectionMenu(event, section)} onDoubleClick={() => openEditor(section)}>
          <header className="markdown-card-head">
            <button type="button" className="markdown-card-title" onClick={() => setSelected(section.id)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); openEditor(section); } }}>
              {section.level
                ? <span className="markdown-level-badge" title={`第 ${section.level} 级`} aria-hidden="true">{section.level}</span>
                : <span className="markdown-card-level" aria-hidden="true"><BookOpen size={17} /></span>}
              <MarkdownView value={title} inline references={outline.references} />
            </button>
            <button type="button" className="markdown-card-action markdown-edit-section" aria-label={`编辑章节 ${title}`} title="编辑章节"
              disabled={blocked} onClick={() => openEditor(section)}><Pencil size={15} /></button>
            {!!section.children.length && <button type="button" className="markdown-card-action" aria-expanded={!folded}
              aria-label={`${folded ? '展开' : '收起'}子章节 ${title}`} onClick={() => fold(section)}>
              {folded ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
            </button>}
          </header>
          {showBody && <div className="markdown-card-body" tabIndex={0} aria-label={`${title} · 本节正文`} onDoubleClick={event => event.stopPropagation()}>
            <MarkdownView value={sectionBody(source, section)} references={outline.references} />
          </div>}
        </article>;
      })}
    </div>
    {!fullscreen && <div className="markdown-canvas-tools canvas-toolbar" role="toolbar" aria-label="文档白板工具">
      <button className="tb-btn" type="button" aria-label="撤销章节修改" disabled={blocked || !history.undo.length} onClick={() => reverse(false)}><Undo2 size={16} /></button>
      <button className="tb-btn" type="button" aria-label="重做章节修改" disabled={blocked || !history.redo.length} onClick={() => reverse(true)}><Redo2 size={16} /></button>
      <span className="tb-sep" />
      <button className="tb-btn" type="button" aria-label="章节目录" aria-pressed={outlineOpen} onClick={() => setOutlineOpen(open => !open)}><ListTree size={17} /></button>
      <div className="markdown-display-mode" aria-label="预览模式">
        <button type="button" aria-pressed={!details} onClick={() => { if (details) { preserveAnchor(); setDetails(false); } }}>标题</button>
        <button type="button" aria-pressed={details} onClick={() => { if (!details) { preserveAnchor(); setDetails(true); } }}>详情</button>
      </div>
      <button className="tb-btn" type="button" title="全文预览" aria-label="全文预览" onClick={() => setFullPreview(true)}><BookOpen size={17} /></button>
      <button className="tb-btn" type="button" title="适配画布" aria-label="适配文档白板" onClick={fit}><Maximize size={16} /></button>
      <button className="tb-btn" type="button" title="合成为 Markdown" aria-label="合成为 Markdown" disabled={blocked} onClick={onExport}><FileDown size={17} /></button>
      {bridgeTarget && canSend && <>
        <span className="tb-sep" />
        <button className="tb-btn markdown-bridge-send" type="button" disabled={blocked || sendingDraft}
          title={returning ? '回传整篇 Markdown 并与原发送稿对比' : '检查 TextCompare 在线状态并发送整篇 Markdown'}
          onClick={() => void sendDraft(false)}>
          <Send size={15} />{sendingDraft ? (returning ? '正在回传…' : '正在发送…') : (returning ? '送回 TextCompare' : '送到 TextCompare')}
        </button>
        {bridgeStatus?.pending && <button className="tb-btn" type="button" disabled={blocked || sendingDraft}
          title="重试上次回传" aria-label="重试上次回传" onClick={() => void sendDraft(true)}><RotateCw size={16} /></button>}
        {bridgeStatus?.comparison && <button className="tb-btn" type="button" disabled={sendingDraft}
          title="打开回传对比" aria-label="打开回传对比" onClick={() => void api.markdownBridgeOpenComparison(bridgeTarget).catch(report)}><ExternalLink size={16} /></button>}
      </>}
      {bridgeTarget && availableReview && <button className="tb-btn markdown-bridge-send" type="button" disabled={blocked}
        onClick={() => { void api.markdownBridgeReview(bridgeTarget).then(review => {
          setAvailableReview(review);
          setReviewError('');
          setReviewing(review ?? undefined);
        }).catch(report); }}><FileDiff size={16} />审阅回传</button>}
    </div>}
    {!fullscreen && <button type="button" className="canvas-zoom-label" onClick={fit} title="适配文档白板">{Math.round(view.zoom * 100)}%</button>}
    {outlineOpen && !fullscreen && <aside className="markdown-outline" aria-label="文档目录">
      <header><strong>章节目录</strong><button type="button" onClick={() => {
        preserveAnchor();
        setCollapsed(new Set(outline.sections.filter(section => section.level > 0 && section.children.length > 0).map(section => section.id)));
      }}>收起分支</button><button type="button" onClick={() => { preserveAnchor(); setCollapsed(new Set()); }}>全部展开</button></header>
      <ol>{outline.sections.map(section => <li key={section.id} style={{ paddingInlineStart: Math.max(0, Math.min(5, section.level - 1)) * 12 }}>
        <button type="button" title={label(section, name)} aria-current={selected === section.id ? 'location' : undefined}
          onClick={() => jump(section)}>{section.level > 0 && <span className="markdown-level-badge" aria-hidden="true">{section.level}</span>}{label(section, name)}</button>
      </li>)}</ol>
    </aside>}
    {error && <div className="error-bar" role="status">{error}</div>}
    {fullPreview && createPortal(<MarkdownFullPreview name={name} source={source} onClose={() => setFullPreview(false)} />, document.body)}
    {menu && <ContextMenu state={menu} onClose={() => setMenu(undefined)} />}
    {pendingDeletion && <ConfirmAction message={`删除「${label(pendingDeletion, name)}」及其子章节？此操作可撤销。`}
      onCancel={() => setPendingDeletion(undefined)} onConfirm={() => {
        setPendingDeletion(undefined);
        void commit({ start: pendingDeletion.start, end: pendingDeletion.end, replacement: '' }, 'edit').catch(report);
      }} />}
    {reviewing && createPortal(<MarkdownDraftReview key={reviewing.id} name={name} review={reviewing}
      stale={reviewing.current !== source} busy={blocked} error={reviewError} onApply={finishReview}
      onIgnore={() => finishReview()} onClose={() => setReviewing(undefined)} />, document.body)}
    {section && createPortal(<MarkdownSectionEditor key={section.id} section={section} body={sectionBody(source, section)} references={outline.references}
      sendDraft={canSend ? { send: () => void sendDraft(false), disabled: blocked || sendingDraft, returning } : undefined}
      onClose={() => setEditing(undefined)} onCommit={async (title, body) => {
        const patch = editSection(source, outline, section, title, body);
        if (patch) await commit(patch, 'edit');
      }} />, document.body)}
  </div>;
}
