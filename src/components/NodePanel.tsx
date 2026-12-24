import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { BoardNode } from '../api';
import { DocPreview } from './DocPreview';
import { ChevronDown, MessageCircle, Minus } from 'lucide-react';
import { openAiWindow } from '../ai/aiWindow';
import { MarkdownView } from './MarkdownView';
import { motionDisabled } from '../canvas/cameraMotion';
import { isQuestionDoc } from '../canvas/presentation';
import { TagDots } from './CatalogTags';
import { SYSTEM_TAGS, type CatalogTag } from '../projectCanvas/tags';
import { useSelectionHighlight } from './SelectionHighlight';
import { useGrowingTextarea } from './useGrowingTextarea';

const COLLAPSED_KEY = 'lumen.nodePanel.collapsed.v1';
const nativeTitleSizing = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');

/** 可选的节点颜色标记（左边框色条），null = 默认（用主题强调色） */
const COLOR_SWATCHES: { id: string | null; label: string; color: string }[] = [
  { id: null, label: '默认', color: 'var(--accent)' },
  ...SYSTEM_TAGS.map(tag => ({ id: tag.color, label: tag.name.slice(0, 1), color: tag.color })),
];

/** 自适应高度文本域（面板内编辑用） */
function GrowArea({
  value,
  scrollContainer,
  placeholder,
  className,
  onCommit,
}: {
  value: string;
  scrollContainer: RefObject<HTMLDivElement>;
  placeholder: string;
  className: string;
  onCommit: (v: string, pasted?: boolean) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [draft,setDraft]=useState(value);
  const change = (text: string, pasted?: boolean) => { setDraft(text); onCommit(text, pasted); };
  const highlight = useSelectionHighlight(change);
  useGrowingTextarea(ref, draft, !nativeTitleSizing, scrollContainer);
  useEffect(()=>{if(document.activeElement!==ref.current)setDraft(value);},[value]);
  return <>
    <textarea
      ref={ref}
      className={className}
      value={draft}
      onChange={e=>change(e.target.value, (e.nativeEvent as InputEvent).inputType === 'insertFromPaste')}
      onMouseUp={highlight.onMouseUp}
      placeholder={placeholder}
      rows={1}
      onBlur={(e) => {onCommit(e.target.value);setDraft(value);}}
      onKeyDown={(e) => {
        if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
      }}
    />
    {highlight.menu}
  </>;
}

/**
 * 节点内容面板（M2-7）：选中节点后停靠在画布右侧。
 * - 查看/编辑：概括标题、完整问题
 * - 颜色标记（左边框色条）
 * - 关联 Markdown 文档列表（导入在 M4）
 * - 删除节点
 */
export function NodePanel({
  node, docVersions={}, tags, onEditTags, fullscreen,
  onCommit,
  onColor,
  onDelete,
  onClose,
  onOpenDoc,
  onImportDocs,
  onRemoveDoc,
  onEditMarkdown, onOpenFlow, onPromoteDoc,
  projectId,
  boardId,
  guessMath = false,
}: {
  onEditMarkdown:()=>void;onOpenFlow:()=>void;onPromoteDoc:(id:string,path:string)=>void;
  docVersions?:Record<string,number>;
  fullscreen: boolean;
  node: BoardNode;
  tags: CatalogTag[];
  onEditTags: () => void;
  onCommit: (id: string, patch: { title?: string; summary?: string }, pasted?: boolean) => void;
  onColor: (id: string, color: string | null) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  /** 打开某关联文档进入阅读器（M4-4） */
  onOpenDoc: (nodeId: string, path: string, title: string) => void;
  /** 导入 md 文档并关联到此节点（M4-3） */
  onImportDocs: (nodeId: string) => void;
  /** 从此节点解除某文档关联并删除文件 */
  onRemoveDoc: (nodeId: string, path: string) => void;
  /** 用于文档预览拉取内容 */
  projectId: string;
  boardId: string;
  guessMath?: boolean;
}) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [actionStatus,setActionStatus]=useState('');
  const [importing, setImporting] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSED_KEY) === 'true'; } catch { return false; }
  });
  useEffect(() => setConfirmDel(false), [node.id]);

  /* ── 面板位置与尺寸（可拖动 + 可四边/四角拉伸），持久化到 localStorage ── */
  const asideRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const docsRef = useRef<HTMLDivElement>(null);
  const heightBeforeToggle = useRef<number>();
  const heightAnimation = useRef<Animation>();
  const MIN_W = 280;
  const MIN_H = 240;
  const RECT_KEY = 'lumen.nodePanel.rect.v1';
  type Rect = { left: number; top: number; width: number; height: number };
  const [rect, setRect] = useState<Rect | null>(() => {
    try {
      const raw = localStorage.getItem(RECT_KEY);
      return raw ? (JSON.parse(raw) as Rect) : null;
    } catch {
      return null;
    }
  });

  useLayoutEffect(() => {
    const body = bodyRef.current, top = topRef.current, docs = docsRef.current;
    if (!body || !top || !docs) return;
    const updateScroll = () => {
      const available = body.getBoundingClientRect().bottom - docs.getBoundingClientRect().top - body.scrollTop;
      const minimum = Number.parseFloat(getComputedStyle(docs).minHeight);
      body.classList.toggle('is-content-scroll', available < minimum - 1);
    };
    updateScroll();
    const observer = new ResizeObserver(updateScroll);
    observer.observe(body);
    observer.observe(top);
    return () => observer.disconnect();
  }, [collapsed]);

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [node.id]);

  /** 夹紧到可视区内。
   *  坐标系统一为「视口坐标」：与 getBoundingClientRect() 同口径，配合
   *  .is-floating 的 position:fixed，写进 style 的 left/top 就是最终位置，
   *  无需再叠加画布容器的偏移（ADR-041）。 */
  const topLimit = useRef(8);
  function clamp(r: Rect): Rect {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.round(Math.min(Math.max(r.width, MIN_W), vw - 16));
    const height = Math.round(Math.min(Math.max(r.height, MIN_H), vh - topLimit.current - 8));
    const left = Math.round(Math.min(Math.max(r.left, 8), Math.max(8, vw - width - 8)));
    const top = Math.round(Math.min(Math.max(r.top, topLimit.current), Math.max(topLimit.current, vh - height - 8)));
    return { left, top, width, height };
  }

  // The floating panel uses window coordinates, including when restoring an
  // old position. Reserve the title bar on first open and on leaving fullscreen.
  useLayoutEffect(() => {
    const fit = () => {
      const panel = asideRef.current;
      if (!panel) return;
      const overlap = parseFloat(getComputedStyle(panel).getPropertyValue('--titlebar-overlap')) || 0;
      topLimit.current = 8 + (fullscreen ? 0 : overlap);
      heightAnimation.current?.cancel();
      setRect(prev => prev && clamp(prev));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fullscreen]);

  // 首次挂载（或双击标题栏复位后）：以默认停靠位（画布右侧）初始化为具体像素，方便后续拖拽。
  // 依赖里带 rect：rect 被置回 null 时会重新量一次，用于「复位到默认位置」。
  useLayoutEffect(() => {
    const panel = asideRef.current;
    if (rect || !panel) return;
    const r = panel.getBoundingClientRect();
    const height = collapsed ? (panel.parentElement?.clientHeight ?? window.innerHeight) - 24 : r.height;
    setRect(clamp({ left: r.left, top: r.top, width: r.width, height }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rect, collapsed]);

  useLayoutEffect(() => {
    const from = heightBeforeToggle.current;
    heightBeforeToggle.current = undefined;
    const panel = asideRef.current;
    if (!panel || from === undefined || motionDisabled()) return;
    const to = panel.getBoundingClientRect().height;
    if (Math.abs(to - from) < 1) return;

    // Animate the visible height. The expanded rectangle remains the saved size.
    const animation = panel.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: 240, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'backwards',
    });
    heightAnimation.current = animation;
    return () => { animation.cancel(); heightAnimation.current = undefined; };
  }, [collapsed]);

  // 保存位置，下次打开面板时恢复。
  useEffect(() => {
    if (!rect) return;
    try {
      localStorage.setItem(RECT_KEY, JSON.stringify(rect));
    } catch {
      /* 忽略 */
    }
  }, [rect]);

  /** 双击标题栏：复位到默认停靠位（位置记错 / 被挤出屏幕时的逃生口） */
  const resetDock = () => {
    heightAnimation.current?.cancel();
    try {
      localStorage.removeItem(RECT_KEY);
    } catch {
      /* 忽略 */
    }
    setRect(null);
  };
  const toggleCollapsed = () => {
    heightBeforeToggle.current = asideRef.current?.getBoundingClientRect().height;
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(COLLAPSED_KEY, String(next)); } catch { /* Storage may be unavailable. */ }
  };

  // 拖动标题栏移动整个面板。
  // base 取自 getBoundingClientRect()（视口坐标），与 .is-floating(fixed) 下
  // style.left/top 的口径一致，所以起拖瞬间不会再跳位。
  const startMove = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, a')) return;
    e.preventDefault();
    const base = asideRef.current!.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, left: base.left, top: base.top };
    const onMove = (ev: PointerEvent) => {
      setRect((prev) =>
        clamp({
          left: start.left + (ev.clientX - start.x),
          top: start.top + (ev.clientY - start.y),
          width: prev?.width ?? base.width,
          height: prev?.height ?? base.height,
        }),
      );
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // 从某条边/角开始拉伸；dir 含 n/s/e/w 任意组合
  const startResize = (dir: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    heightAnimation.current?.cancel();
    const base = asideRef.current!.getBoundingClientRect();
    const start = {
      x: e.clientX,
      y: e.clientY,
      left: base.left,
      top: base.top,
      width: base.width,
      height: base.height,
    };
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      let { left, top, width, height } = start;
      if (dir.includes('e')) width = start.width + dx;
      if (dir.includes('s')) height = start.height + dy;
      if (dir.includes('w')) {
        width = start.width - dx;
        left = start.left + dx;
      }
      if (dir.includes('n')) {
        height = start.height - dy;
        top = start.top + dy;
      }
      // 触底最小值时锁住对应边，避免继续拖时位置漂移
      if (width < MIN_W) {
        if (dir.includes('w')) left = start.left + (start.width - MIN_W);
        width = MIN_W;
      }
      if (height < MIN_H) {
        if (dir.includes('n')) top = start.top + (start.height - MIN_H);
        height = MIN_H;
      }
      setRect(clamp({ left, top, width, height }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const rectStyle: React.CSSProperties | undefined = rect
    ? { left: rect.left, top: rect.top, width: rect.width, height: collapsed ? undefined : rect.height, right: 'auto', bottom: 'auto' }
    : undefined;

  const doImport = async () => {
    setImporting(true);
    try {
      await onImportDocs(node.id);
    } finally {
      setImporting(false);
    }
  };

  const docCount = node.docs.filter(d=>!isQuestionDoc(d.path)).length;
  const updated = new Date(node.updated_at);
  const updatedStr = Number.isNaN(updated.getTime())
    ? ''
    : `${updated.getFullYear()}-${String(updated.getMonth() + 1).padStart(2, '0')}-${String(updated.getDate()).padStart(2, '0')} ${String(updated.getHours()).padStart(2, '0')}:${String(updated.getMinutes()).padStart(2, '0')}`;

  return (
    <aside
      ref={asideRef}
      className={`node-panel glass-surface${rect ? ' is-floating' : ''}${collapsed ? ' is-collapsed' : ''}`}
      style={rectStyle}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {!collapsed && <>
      <span className="np-resize np-resize-n" onPointerDown={startResize('n')} />
      <span className="np-resize np-resize-s" onPointerDown={startResize('s')} />
      <span className="np-resize np-resize-e" onPointerDown={startResize('e')} />
      <span className="np-resize np-resize-w" onPointerDown={startResize('w')} />
      <span className="np-resize np-resize-ne" onPointerDown={startResize('ne')} />
      <span className="np-resize np-resize-nw" onPointerDown={startResize('nw')} />
      <span className="np-resize np-resize-se" onPointerDown={startResize('se')} />
      <span className="np-resize np-resize-sw" onPointerDown={startResize('sw')} />
      </>}

      <div
        className="np-head"
        onPointerDown={startMove}
        onDoubleClick={event => { if (!(event.target as Element).closest('button, a')) resetDock(); }}
        title="按住此处拖动面板 · 双击复位到默认位置"
      >
        {collapsed
          ? <MarkdownView className="np-compact-title" inline value={node.title?.replace(/\s+/g, ' ') || (node.sticker ? '贴图' : '问题节点')}/>
          : <span className="np-kicker">{node.sticker?'贴图':'问题节点'}</span>}
        <div className="np-head-actions">
          <button type="button" className="np-toggle" title={collapsed ? '展开问题面板' : '缩小问题面板'}
            aria-label={collapsed ? '展开问题面板' : '缩小问题面板'} aria-expanded={!collapsed} onClick={toggleCollapsed}>
            {collapsed ? <ChevronDown size={16} aria-hidden="true"/> : <Minus size={16} aria-hidden="true"/>}
          </button>
          <button type="button" className="np-close" title="关闭面板 (Esc)" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      {!collapsed && <>
      <div className="np-body" ref={bodyRef}>
        <div className="np-top" ref={topRef}>
        <button type="button" className="btn np-ask" onClick={()=>void openAiWindow({projectId,boardId,boardName:node.title,nodeId:node.id}).catch(e=>setActionStatus(String(e)))}><MessageCircle size={16} strokeWidth={1.7}/> 与 AI 对话</button>
        {actionStatus && <p className="np-empty" role="status">{actionStatus}</p>}
        <label className="np-label">概括标题</label>
        <GrowArea
          key={node.id}
          scrollContainer={bodyRef}
          className="np-title"
          value={node.title}
          placeholder="用十几个字概括这个问题…"
          onCommit={(v, pasted) => onCommit(node.id, { title: v }, pasted)}
        />

        {node.summary?<MarkdownView preserveLines className="np-question-preview" value={node.summary.slice(0,1200)}/>:<p className="np-empty">为这个节点写下完整问题，或新建一篇文档。</p>}
        <button type="button" className="np-markdown-open" onClick={onEditMarkdown}><span aria-hidden="true">✎</span> Markdown 编辑器 <span aria-hidden="true">↗</span></button>


        {!node.flowOwnerId&&<section className="np-flow-attachment"><span className="np-label">子白板 · 线性流程</span><button className="btn" onClick={onOpenFlow}>{node.flow?`展开子流程 · ${node.flow.nodeIds.length} 个步骤`:'创建子流程'}</button></section>}
        <div className="np-color-heading">
          <span className="np-label">颜色标记</span>
          <button className="node-tag-edit" type="button" onClick={onEditTags}>
            编辑标签 <TagDots tags={tags} />
          </button>
        </div>
        <div className="np-swatches">
          {COLOR_SWATCHES.map((s) => {
            const active = (node.color ?? null) === s.id;
            return (
              <button
                key={s.id ?? 'default'}
                type="button"
                className={`np-swatch${active ? ' is-active' : ''}`}
                title={s.label}
                style={{ background: s.color }}
                onClick={() => onColor(node.id, s.id)}
              >
                {active && (
                  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
        </div>

        <div className="np-docs-section" ref={docsRef}>
        <label className="np-label">
          关联文档 {docCount > 0 && <span className="np-count">{docCount}</span>}
          <button
            type="button"
            className="np-doc-add"
            title="导入 Markdown、PDF 或 Markdown 图片 ZIP"
            disabled={importing}
            onClick={doImport}
          >
            {importing ? '导入中…' : '＋ 导入'}
          </button>
        </label>
        {docCount === 0 ? (
          <p className="np-empty">将 Markdown、PDF 或含图片的 Markdown ZIP 拖到节点，也可以点「＋ 导入」。</p>
        ) : (
          <div className="np-doc-grid">
            {node.docs.filter(d=>!isQuestionDoc(d.path)).map((d) => (
              <DocPreview
                key={d.path}
                doc={d} refresh={docVersions[d.path]??0} onFirst={()=>onPromoteDoc(node.id,d.path)}
                projectId={projectId}
                boardId={boardId}
                guessMath={guessMath}
                onOpen={() => onOpenDoc(node.id, d.path, d.title || d.path)}
                onRemove={() => onRemoveDoc(node.id, d.path)}
              />
            ))}
          </div>
        )}
        </div>
      </div>

      <div className="np-foot">
        {updatedStr && <span className="np-updated">更新于 {updatedStr}</span>}
        {confirmDel ? (
          <span className="np-confirm">
            确定删除？
            <button type="button" className="np-del-yes" onClick={() => onDelete(node.id)}>删除</button>
            <button type="button" className="np-del-no" onClick={() => setConfirmDel(false)}>取消</button>
          </span>
        ) : (
          <button type="button" className="np-del" onClick={() => setConfirmDel(true)}>
            删除节点
          </button>
        )}
      </div>
      </>}
    </aside>
  );
}
