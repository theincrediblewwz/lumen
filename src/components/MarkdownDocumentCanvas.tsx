import {relayMenu, useNodeSelection, type SendNodes} from '../relay/useNodeSelection';
import { fitDisplayMath, observeFormulaSize } from './fitDisplayMath';
import { ArrowDown, ArrowRight, Hand, BookOpen, ChevronDown, ChevronRight, ExternalLink, FileDiff, FileDown, ListTree, Maximize, Pencil, Redo2, RotateCw, Send, Undo2 } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { api, type MarkdownBridgeReview, type MarkdownBridgeStatus, type MarkdownBridgeTarget } from '../api';
import { centerWorldPointAt, fitToBounds, screenToWorld, viewportToTransform, visibleWorldRect, worldToScreen, zoomByFactor, type Rect, type Vec2, type Viewport } from '../canvas/CanvasEngine';
import { useCameraMotion } from '../canvas/cameraMotion';
import { namedHeatRelations } from '../canvas/heatRelations';
import { aggregateHeat, heatLevel, isolatedHeatLabelZoom, type HeatCell, type HeatLabel } from '../canvas/presentation';
import { layoutDocument, previewHeight, sectionConnections, SECTION_HEADER_HEIGHT, type SectionCard } from '../documents/documentLayout';
import { documentViewLimits as viewLimits, readDocumentPresentation, type DocumentPresentation, type SectionMark, type SectionMarks } from '../documents/documentPresentation';
import { reconcileDocumentLayout, type DocumentChanges, type LayoutState } from '../documents/documentReview';
import { matchShortcut, shortcut } from '../canvas/shortcuts';
import { DOCUMENT_ROOT, editSection, invertMarkdownPatch, parseDocumentOutline, sectionBody, type MarkdownPatch, type Section } from '../documents/structure';
import { SYSTEM_TAGS } from '../projectCanvas/tags';
import type { LinkReferences } from '../reader/engine';
import { ConfirmAction } from './ConfirmAction';
import { ContextMenu, type ContextMenuState } from './ContextMenu';
import { HeatLabelEditor } from './HeatLabelEditor';
import { useCanvasPan } from './useCanvasPan';
import { HeatLabelText, HeatOverview } from './HeatOverview';
import { MarkdownSectionEditor } from './MarkdownSectionEditor';
import { MarkdownDraftReview } from './MarkdownDraftReview';
import { MarkdownFullPreview } from './MarkdownFullPreview';
import { MarkdownView } from './MarkdownView';
import './markdownDocumentCanvas.css';

type Drag = { pointer: number; start: Vec2; view: Viewport; section?: string; offset?: Vec2; moved: boolean };
type Edit = {
  forward: MarkdownPatch;
  inverse: MarkdownPatch;
  layout?: { before: LayoutState; after: LayoutState; sections: Map<string, string> };
  restoreMarks: SectionMarks;
};

const historyLimit = 24;
const intersects = (a: Rect, b: Rect) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
const label = (section: Section, title: string) => section.level ? section.title || '空标题' : title;

const SectionBody = memo(function SectionBody({ body, references, observe }: {
  body: string; references?: LinkReferences; observe: (element: HTMLDivElement) => () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const stop = observe(element);
    // KaTeX can finish asynchronously. Size from untransformed glyphs, never camera pixels.
    let frame = 0;
    const fit = () => {
      frame = 0;
      fitDisplayMath([element]);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
    const stopGlyphs = observeFormulaSize(element, schedule);
    let width = 0;
    const resize = new ResizeObserver(() => {
      if (width !== element.clientWidth) {
        width = element.clientWidth;
        schedule();
      }
    });
    resize.observe(element);
    document.fonts.addEventListener('loadingdone', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      document.fonts.removeEventListener('loadingdone', schedule);
      resize.disconnect();
      stopGlyphs();
      stop();
    };
  }, [body, references, observe]);
  return <div className="markdown-card-body" ref={container} role="group" aria-label="本节正文">
    <MarkdownView value={body} references={references} boardPreview />
  </div>;
});

function sectionAfterPatch(id: string, patch: MarkdownPatch): string | undefined {
  if (id === DOCUMENT_ROOT) return id;
  const start = Number(id.slice('section-'.length));
  if (start < patch.start) return id;
  if (start >= patch.end) return `section-${start + patch.replacement.length - (patch.end - patch.start)}`;
  if (start === patch.start && patch.replacement) return id;
  return undefined;
}

export function MarkdownDocumentCanvas({ name, onRelay, source, storageKey, syncLocked, fullscreen, onEdit, onExport, bridgeTarget, bridgeTransferId, onNotice, reviewSignal }: {
  name: string;
  source: string;
  storageKey: string;
  syncLocked: boolean;
  fullscreen: boolean;
  onRelay: SendNodes;
  onEdit: (patch: MarkdownPatch, reviewId?: string) => Promise<void>;
  onExport: () => void;
  bridgeTarget?: MarkdownBridgeTarget;
  bridgeTransferId?: string;
  reviewSignal?: { id: string; nonce: number };
  onNotice: (message: string) => void;
}) {
  const outline = useMemo(() => parseDocumentOutline(source), [source]);
  const [initial] = useState(() => {
    try { return readDocumentPresentation(localStorage.getItem(storageKey), outline); }
    catch { return readDocumentPresentation(null, outline); }
  });
  const [view, setView] = useState(initial.view);
  const viewport = useRef(view);
  const { layers, move: panTo, finish: finishPan } = useCanvasPan(view, setView);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [details, setDetails] = useState(initial.details);
  const [vertical, setVertical] = useState(initial.vertical);
  const [panOnText, setPanOnText] = useState(initial.panOnText);
  const [collapsed, setCollapsed] = useState(() => new Set(initial.collapsed));
  const [offsets, setOffsets] = useState(initial.offsets);
  const [bodyHeights, setBodyHeights] = useState(initial.bodyHeights);
  const [marks, setMarks] = useState(initial.marks);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [fullPreview, setFullPreview] = useState(false);
  const [reading, setReading] = useState<string>();
  const {selected, setSelected, ranks, toggle, trim} = useNodeSelection(undefined);
  const [editing, setEditing] = useState<string>();
  const [pendingDeletion, setPendingDeletion] = useState<Section>();
  const [menu, setMenu] = useState<ContextMenuState>();
  const [heatEditorIds, setHeatEditorIds] = useState<string[]>([]);
  const [locatedHeatId, setLocatedHeatId] = useState<string>();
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
  const bodyObserver = useRef<ResizeObserver>();
  const { active: cameraMotion, animate, cancel } = useCameraMotion(storageKey);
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
        || reviewing || reading || fullPreview || editing || blocked || pendingDeletion || document.querySelector('[aria-modal="true"], dialog[open]')) return;
    autoReview.current = reviewNonce;
    setReviewError('');
    setReviewing(availableReview);
  }, [availableReview, requestedReview, reviewNonce, reviewing, reading, fullPreview, editing, blocked, pendingDeletion, source]);

  const presentation = useRef({ details, vertical, panOnText, collapsed, offsets, bodyHeights, marks });
  presentation.current = { details, vertical, panOnText, collapsed, offsets, bodyHeights, marks };
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  // Another window can remap offsets when an approved chapter edit moves headings.
  // The outgoing canvas must not overwrite that new map during unmount.
  const [transition]=useState<string|undefined>(()=>{
    try{return JSON.parse(localStorage.getItem(storageKey)??'null')?.aiTransition;}catch{return undefined;}
  });
  const savePresentation = useCallback(() => {
    const { collapsed, ...state } = presentation.current;
    const saved: DocumentPresentation = { version: 2, view: viewport.current, collapsed: [...collapsed], ...state };
    try {
      const raw=localStorage.getItem(storageKey);
      if(raw?.includes('"aiTransition"')&&JSON.parse(raw).aiTransition!==transition)return;
      localStorage.setItem(storageKey, JSON.stringify({...saved,aiTransition:transition}));
    }
    catch { /* Reading and editing remain available if local preferences are unavailable. */ }
  }, [storageKey,transition]);
  useLayoutEffect(()=>{if(syncLocked) savePresentation();},[syncLocked,savePresentation]);
  useEffect(() => {
    const timer = window.setTimeout(savePresentation, 220);
    return () => window.clearTimeout(timer);
  }, [marks, vertical, panOnText, details, collapsed, offsets, view, bodyHeights, savePresentation]);
  useEffect(() => {
    const save = savePresentation;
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
  }, [savePresentation]);

  const estimates = useMemo(() => new Map(details
    ? outline.sections.map(section => [section.id, previewHeight(sectionBody(source, section))] as const) : []),
  [outline, source, details]);
  const cards = useMemo(() => layoutDocument(outline, collapsed, details, section => {
    const estimate = estimates.get(section.id) ?? 0;
    return estimate ? bodyHeights[section.id] ?? estimate : 0;
  }, offsets, vertical), [outline, collapsed, details, estimates, bodyHeights, offsets, vertical]);
  const byId = useMemo(() => new Map(cards.map(card => [card.section.id, card])), [cards]);
  const level = heatLevel(view.zoom), heatMode = level > 0;
  const connections = useMemo(() => heatMode ? [] : sectionConnections(cards, vertical), [cards, heatMode, vertical]);
  const heatNodes = useMemo(() => cards.map(({ section, x, y, width, height }) => ({
    id: section.id, x, y, w: width, h: height, ...marks[section.id],
  })), [cards, marks]);
  const heatCells = useMemo(() => heatMode ? aggregateHeat(heatNodes, level) : [], [heatMode, level, heatNodes]);
  const heatRelations = useMemo(() => heatMode ? namedHeatRelations(heatNodes, cards.flatMap(({ section }) =>
    section.parent ? [{ from: section.parent, to: section.id, directed: true }] : [])) : [], [cards, heatMode, heatNodes]);
  const area = visibleWorldRect(view, size);
  const padding = 96 / view.zoom;
  const visible = { x: area.x - padding, y: area.y - padding, width: area.width + 2 * padding, height: area.height + 2 * padding };
  const visibleCards = heatMode ? [] : cards.filter(card => intersects(card, visible));
  const viewportAnchor = useRef<SectionCard>();
  useEffect(() => trim(id => byId.has(id)), [trim, byId]);
  const selectedCard = selected ? byId.get(selected) : undefined;
  viewportAnchor.current = selectedCard && intersects(selectedCard, area) ? selectedCard : visibleCards.find(card => intersects(card, area));

  const observeBody = useCallback((element: HTMLDivElement) => {
    const observer = bodyObserver.current ??= new ResizeObserver(entries => {
      const measured: Record<string, number> = {};
      for (const entry of entries) {
        const body = entry.target as HTMLElement;
        const id = body.parentElement?.dataset.sectionId;
        const height = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? body.offsetHeight);
        if (id && body.isConnected && height && height !== presentation.current.bodyHeights[id]) measured[id] = height;
      }
      if (!Object.keys(measured).length) return;
      const anchor = viewportAnchor.current;
      if (anchor && !drag.current && !cameraMotion.current && !writing.current) {
        pendingAnchor.current ??= { id: anchor.section.id, x: anchor.x, y: anchor.y };
      }
      setBodyHeights(previous => ({ ...previous, ...measured }));
    });
    observer.observe(element);
    return () => observer.unobserve(element);
  }, [cameraMotion]);
  useLayoutEffect(() => () => { bodyObserver.current?.disconnect(); bodyObserver.current = undefined; }, []);

  const moveTo = useCallback((card: SectionCard, read: boolean) => {
    const zoom = read ? Math.max(0.85, Math.min(1.25, viewport.current.zoom)) : viewport.current.zoom;
    const width = host.current?.clientWidth ?? 0;
    const height = host.current?.clientHeight ?? 0;
    const target = centerWorldPointAt({ ...viewport.current, zoom }, { x: card.x + card.width / 2, y: card.y + SECTION_HEADER_HEIGHT / 2 },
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
      if (target instanceof Element && !event.ctrlKey && !event.metaKey && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        const body = target.closest<HTMLElement>('pre, .markdown-card-body');
        if (body && body.scrollWidth > body.clientWidth) return;
      }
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
    approval?: { id: string; changes: DocumentChanges }, entry?: Edit) {
    if (writing.current || syncLocked) throw new Error('正在保存或同步，请稍后再试');
    const inverse = invertMarkdownPatch(source, patch);
    const start = { collapsed, offsets, bodyHeights, selected };
    const planned = approval && reconcileDocumentLayout(source, patch.replacement, outline, parseDocumentOutline(patch.replacement),
      approval.changes, details, start, vertical);
    const reviewed = entry?.layout;
    const sections = planned?.sections ?? (reviewed && (direction === 'redo'
      ? reviewed.sections : new Map([...reviewed.sections].map(([previous, next]) => [next, previous]))));
    const mapSection = (id: string) => sections ? sections.get(id) : sectionAfterPatch(id, patch);
    const remap = <T,>(items: Record<string, T>) => Object.fromEntries(Object.entries(items).flatMap(([id, value]) => {
      const next = mapSection(id);
      return next ? [[next, value]] : [];
    }));
    const removedMarks = Object.fromEntries(Object.entries(marks).filter(([id]) => !mapSection(id)));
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
      const layout = planned?.layout ?? (direction === 'undo' ? reviewed?.before : reviewed?.after);
      if (layout) {
        setCollapsed(layout.collapsed);
        setOffsets(layout.offsets);
        setBodyHeights(layout.bodyHeights);
        setSelected(layout.selected);
      } else {
        setCollapsed(items => new Set([...items].flatMap(id => mapSection(id) ?? [])));
        setOffsets(remap);
        setBodyHeights(remap);
        setSelected(id => id ? mapSection(id) : undefined);
      }
      setMarks({ ...entry?.restoreMarks, ...remap(marks) });
      setLocatedHeatId(id => id ? mapSection(id) : undefined);
      setHistory(previous => {
        if (direction === 'undo') return { undo: previous.undo.slice(0, -1), redo: [...previous.redo, { ...entry!, restoreMarks: removedMarks }] };
        if (direction === 'redo') return { undo: [...previous.undo, { ...entry!, restoreMarks: removedMarks }], redo: previous.redo.slice(0, -1) };
        const layout = planned ? { before: start, after: planned.layout, sections: planned.sections } : undefined;
        const edit = { forward: patch, inverse, layout, restoreMarks: removedMarks };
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
    if (edit) void commit(redo ? edit.forward : edit.inverse, redo ? 'redo' : 'undo', undefined, edit).catch(report);
  };

  function openReader(section: Section) {
    setSelected(section.id);
    setReading(section.id);
  }

  function openEditor(section: Section) {
    if (blocked) return;
    setReading(undefined);
    setSelected(section.id);
    setEditing(section.id);
  }

  function updateMark(id: string, patch: SectionMark) {
    if (blocked || !outline.byId.has(id)) return false;
    setMarks(previous => {
      const mark = { ...previous[id], ...patch };
      if (mark.color || mark.heatLabel) return { ...previous, [id]: mark };
      const next = { ...previous };
      delete next[id];
      return next;
    });
    return true;
  }

  const closeHeatEditor = useCallback(() => setHeatEditorIds([]), []);
  const saveHeatLabel = (id: string, heatLabel: HeatLabel | undefined) => updateMark(id, { heatLabel });

  function sectionMenu(event: MouseEvent, section: Section) {
    event.preventDefault();
    event.stopPropagation();
    cancel();
    // Restore focus inside the document after the transfer dialog closes,
    // so Escape still clears a multi-selection before the next branch pick.
    const trigger=event.currentTarget.querySelector<HTMLButtonElement>('.markdown-card-title');
    const transfer:SendNodes=request=>{
      trigger?.focus({preventScroll:true});
      onRelay(request);
    };
    if (ranks.has(section.id)) {
      setMenu({ x:event.clientX, y:event.clientY, items:[
        ...relayMenu([...ranks.keys()],transfer),
        {type:'item', label:'取消多选', onClick:() => setSelected(undefined)},
      ] });
      return;
    }
    setSelected(section.id);
    setMenu({ x: event.clientX, y: event.clientY, items: [
      ...relayMenu([section.id],transfer),
      { type: 'item', label: '阅读章节', onClick: () => openReader(section) },
      { type: 'item', label: '编辑章节…', disabled: blocked, onClick: () => openEditor(section) },
      ...(section.children.length ? [{ type: 'item' as const, label: collapsed.has(section.id) ? '展开子章节' : '收起子章节', onClick: () => fold(section) }] : []),
      { type: 'group', label: '节点颜色', disabled: blocked, items: [
        { type: 'item', label: '默认颜色', onClick: () => updateMark(section.id, { color: undefined }) },
        ...SYSTEM_TAGS.map(({ name, color }) => ({
          type: 'item' as const, label: name, onClick: () => updateMark(section.id, { color }),
        })),
      ] },
      { type: 'item', label: '热力名称…', disabled: blocked, onClick: () => setHeatEditorIds([section.id]) },
      ...(section.level ? [{ type: 'item' as const, label: '删除分支…', danger: true, disabled: blocked, onClick: () => setPendingDeletion(section) }] : []),
    ] });
  }

  function heatMenu(cell: HeatCell, event: MouseEvent) {
    if (blocked || drag.current) return;
    cancel();
    const bounds = host.current?.getBoundingClientRect();
    if (!bounds) return;
    const point = screenToWorld(viewport.current, { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    const marker = (event.target as Element).closest<HTMLElement>('[data-heat-node]')?.dataset.heatNode;
    const candidates = cell.nodeIds.flatMap(id => {
      const card = byId.get(id);
      return card ? [{ id, distance: id === marker ? -1 : Math.hypot(card.x + card.width / 2 - point.x, card.y + card.height / 2 - point.y) }] : [];
    }).sort((a, b) => a.distance - b.distance);
    setMenu({ x: event.clientX, y: event.clientY, items: [
      { type: 'item', label: '热力名称…', onClick: () => setHeatEditorIds(candidates.map(candidate => candidate.id)) },
    ] });
  }

  function expandHeatCell(cell: HeatCell) {
    const current = viewport.current;
    const zoom = Math.min(1, (cameraMotion.current?.target.zoom ?? current.zoom) * 2);
    const target = centerWorldPointAt({ ...current, zoom }, { x: cell.x + cell.w / 2, y: cell.y + cell.h / 2 },
      { x: size.width / 2, y: size.height / 2 });
    animate(current, target, size, paint);
  }

  function locateHeatName(id: string, grouped: boolean) {
    const card = byId.get(id);
    if (!card) return;
    const current = viewport.current;
    const isolated = grouped ? isolatedHeatLabelZoom(heatNodes, id, current.zoom) : undefined;
    if (isolated !== undefined) {
      const target = centerWorldPointAt({ ...current, zoom: isolated }, { x: card.x + card.width / 2, y: card.y + card.height / 2 },
        { x: size.width / 2, y: size.height / 2 });
      animate(current, target, size, paint);
      return;
    }
    setSelected(id);
    setLocatedHeatId(id);
    moveTo(card, true);
  }

  const finishGesture = useCallback(() => {
    const gesture = drag.current;
    if (!gesture) return;
    drag.current = undefined;
    suppressClick.current = gesture.moved;
    if (!gesture.section) finishPan();
  }, [finishPan]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) finishGesture(); };
    window.addEventListener('blur', finishGesture);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', finishGesture);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [finishGesture]);

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (drag.current || !event.isPrimary || event.button !== 0 && event.button !== 1) return;
    suppressClick.current = false;
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest('.markdown-canvas-tools, .markdown-outline, .markdown-card-action') ||
        (!panOnText && event.button === 0 && target.closest('.markdown-card-body'))) return;
    cancel();
    pendingAnchor.current = undefined;
    if (panOnText) event.preventDefault();
    const id = target.closest<HTMLElement>('[data-section-id]')?.dataset.sectionId;
    if (event.button === 0 && id && (event.metaKey || event.shiftKey)) {
      event.preventDefault();
      suppressClick.current = true;
      toggle(id);
      return;
    }
    if (!id && ranks.size) setSelected(undefined);
    const section = !panOnText && id && id === selected && event.button === 0 && !blocked ? id : undefined;
    drag.current = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, section,
      offset: section ? offsets[section] : undefined, view: viewport.current, moved: false };
    // Keep a stable capture target even when a formula finishes typesetting or a card is culled.
    (target.closest('.markdown-card-title, .markdown-section-card') ?? target).setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointer !== event.pointerId) return;
    if (!event.buttons && event.type === 'pointermove') { pointerEnd(event); return; }
    const x = event.clientX - gesture.start.x, y = event.clientY - gesture.start.y;
    if (!gesture.moved && Math.hypot(x, y) < 5) return;
    if (!gesture.moved && !gesture.section) {
      setLocatedHeatId(undefined);
      if (event.type === 'pointermove') event.currentTarget.setPointerCapture(event.pointerId);
    }
    gesture.moved = true;
    if (gesture.section) {
      setOffsets(old => ({ ...old, [gesture.section!]: { x: (gesture.offset?.x ?? 0) + x / gesture.view.zoom, y: (gesture.offset?.y ?? 0) + y / gesture.view.zoom } }));
    } else {
      viewport.current = { ...gesture.view, x: gesture.view.x + x, y: gesture.view.y + y };
      panTo(viewport.current);
    }
  }

  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    if (event.type === 'lostpointercapture' && event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (event.type === 'pointerup' && drag.current.moved) pointerMove(event);
    finishGesture();
  }

  const section = editing ? outline.byId.get(editing) : undefined;
  const readingSection = reading ? outline.byId.get(reading) : undefined;
  const heatEditorNodes = heatEditorIds.flatMap(id => {
    const section = outline.byId.get(id);
    return section ? [{ id, title: label(section, name), ...marks[id] }] : [];
  });
  const located = !heatMode && locatedHeatId === selected ? selectedCard : undefined;
  const locatedMark = located && marks[located.section.id]?.heatLabel;
  const locatedAt = located && worldToScreen(view, { x: located.x + located.width / 2, y: located.y });
  return <div ref={host} className={`markdown-document-canvas board-canvas-live${panOnText ? ' is-reading' : ''}`} aria-busy={busy || undefined}
    aria-label="Markdown 文档白板" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd}
    onKeyDown={event => {
      if (blocked || editing || reading || fullPreview || menu || pendingDeletion || heatEditorIds.length) return;
      if (event.key === 'Escape' && ranks.size) {setSelected(undefined); return;}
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
    {heatMode && <HeatOverview layers={layers} key={level} cells={heatCells} relations={heatRelations} level={level} viewport={view} size={size}
      description={`热力概览，共 ${cards.length} 个章节`} onExpand={expandHeatCell} onEdit={heatMenu} onLocate={locateHeatName} />}
    {locatedAt && locatedMark && <div className="heat-label-destination" style={{ left: locatedAt.x, top: locatedAt.y }}>
      <HeatLabelText label={locatedMark} />
    </div>}
    {!heatMode && <div ref={layers.world} className="markdown-canvas-world canvas-world" style={{ transform: viewportToTransform(view) }}>
      <svg className="markdown-branch-arrows" aria-hidden="true">
        {connections.filter(connection => intersects(connection.bounds, visible)).map(connection => <path key={connection.id} d={connection.path} transform={vertical ? 'matrix(0 1 1 0 0 0)' : undefined} />)}
      </svg>
      {visibleCards.map(card => {
        const { section } = card;
        const title = label(section, name);
        const folded = collapsed.has(section.id);
        const showBody = details && !!estimates.get(section.id);
        return <article className={`markdown-section-card${section.id === selected ? ' is-selected' : ''}`} key={section.id}
          data-section-id={section.id} data-relay-rank={ranks.get(section.id)} aria-label={title}
          style={{ left: card.x, top: card.y, width: card.width, height: showBody ? undefined : card.height,
            '--section-color': marks[section.id]?.color } as CSSProperties}
          onContextMenu={event => sectionMenu(event, section)} onDoubleClick={event => {
            if (event.target instanceof Element && !event.target.closest('.markdown-card-action, a')) openReader(section);
          }}>
          <header className="markdown-card-head">
            <button type="button" className="markdown-card-title" title="双击阅读本节" onClick={() => setSelected(section.id)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); openReader(section); } }}>
              {section.level
                ? <span className="markdown-level-badge" title={`第 ${section.level} 级`} aria-hidden="true">{section.level}</span>
                : <span className="markdown-card-level" aria-hidden="true"><BookOpen size={17} /></span>}
              <MarkdownView value={title} inline references={outline.references} />
            </button>
            {ranks.has(section.id) && <span className="relay-rank" aria-hidden="true" data-order={ranks.get(section.id)}/>}
            <button type="button" className="markdown-card-action markdown-edit-section" aria-label={`编辑章节 ${title}`} title="编辑章节"
              disabled={blocked} onClick={() => openEditor(section)}><Pencil size={15} /></button>
            {!!section.children.length && <button type="button" className="markdown-card-action" aria-expanded={!folded}
              aria-label={`${folded ? '展开' : '收起'}子章节 ${title}`} onClick={() => fold(section)}>
              {folded ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
            </button>}
          </header>
          {showBody && <SectionBody body={sectionBody(source, section)} references={outline.references} observe={observeBody} />}
        </article>;
      })}
    </div>}
    {!fullscreen && <div className="markdown-canvas-tools canvas-toolbar" role="toolbar" aria-label="文档白板工具">
      <button className="tb-btn" type="button" aria-label="撤销章节修改" disabled={blocked || !history.undo.length} onClick={() => reverse(false)}><Undo2 size={16} /></button>
      <button className="tb-btn" type="button" aria-label="重做章节修改" disabled={blocked || !history.redo.length} onClick={() => reverse(true)}><Redo2 size={16} /></button>
      <span className="tb-sep" />
      <button className="tb-btn" type="button" aria-label="章节目录" aria-pressed={outlineOpen} onClick={() => setOutlineOpen(open => !open)}><ListTree size={17} /></button>
      <div className="markdown-display-mode" aria-label="预览模式">
        <button type="button" aria-pressed={!details} onClick={() => { if (details) { preserveAnchor(); setDetails(false); } }}>标题</button>
        <button type="button" aria-pressed={details} onClick={() => { if (!details) { preserveAnchor(); setDetails(true); } }}>详情</button>
      </div>
      <button className="tb-btn" type="button" title={vertical ? '切换为从左到右展开' : '切换为从上到下展开'}
        aria-label="纵向展开" aria-pressed={vertical} disabled={busy} onClick={() => {
          preserveAnchor(viewportAnchor.current?.section.id);
          setVertical(value => !value);
        }}>{vertical ? <ArrowRight size={17} /> : <ArrowDown size={17} />}</button>
      <button className="tb-btn" type="button" title="阅读模式 · 在正文上拖动即可平移画布" aria-label="阅读模式"
        aria-pressed={panOnText} onClick={() => {
          const selection = window.getSelection();
          if (!panOnText && selection?.anchorNode && host.current?.contains(selection.anchorNode)) selection.removeAllRanges();
          setPanOnText(value => !value);
        }}><Hand size={16} /></button>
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
    {readingSection && createPortal(<MarkdownFullPreview key={readingSection.id} name={label(readingSection, name)}
      source={sectionBody(source, readingSection)} onClose={() => setReading(undefined)}
      section={{ level: readingSection.level, references: outline.references, onEdit: blocked ? undefined : () => openEditor(readingSection) }} />, document.body)}
    {menu && <ContextMenu state={menu} onClose={() => setMenu(undefined)} />}
    {heatEditorNodes.length > 0 && <HeatLabelEditor candidates={heatEditorNodes} onClose={closeHeatEditor} onSave={saveHeatLabel} />}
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
