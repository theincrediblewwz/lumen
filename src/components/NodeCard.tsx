import { TaskHeading } from './TaskHeading';
import {Ink, type InkSides, type InkTips} from './Ink';
import {Checklist,type Update} from './Checklist';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardNode } from '../api';
import { fitsTitle } from '../canvas/titleSizing';
import { motionDisabled } from '../canvas/cameraMotion';
import { useGrowingTextarea } from './useGrowingTextarea';
import { MarkdownView } from './MarkdownView';
import { NodeBackground } from './NodeBackground';
import { NodePreview, type PreviewMemory, type PreviewPresentation } from './NodePreview';
import type { StagedDocumentPreview } from './NodeAttachment';
import { contentDocs, imageDoc, nodeHeading } from '../canvas/composition';
import { flowHighlight, materialImageSize } from '../canvas/preview';
import { imageDisplay, type ImagePixels } from '../canvas/imageSizing';
import { DEFAULT_TASK_STYLE, nodeAppearanceStyle, readNodeAppearance } from '../canvas/nodeAppearance';

export type PreviewImage = { path: string; pixels?: ImagePixels };

function formulaMinimumWidth(content: HTMLElement | null): number {
  let minimum = 0;
  for (const formula of content?.querySelectorAll<HTMLElement>('.katex-html') ?? []) {
    const display = formula.parentElement?.parentElement?.classList.contains('katex-display');
    // Page displays are fitted to their usable width by the paginator.
    if (display && formula.closest('.node-page-columns')) continue;
    const unbroken = display || !!formula.closest('.node-title .math-inline');
    let width = 0, tag = 0;
    // The display wrapper spans the entire column. Measure the actual glyph runs
    // and leave room on both sides for a centered display with an equation number.
    for (const part of formula.children) {
      if (!(part instanceof HTMLElement)) continue;
      if (part.classList.contains('katex-tag')) tag = part.offsetWidth;
      else width = unbroken ? width + part.offsetWidth : Math.max(width, part.offsetWidth);
    }
    minimum = Math.max(minimum, width + (tag ? 2 * (tag + 6) : 0));
  }
  return minimum;
}

/** 自适应高度的文本域：随内容增减行数（修复长标题只显示尾部的问题） */
function AutoTextarea({
  value,
  placeholder,
  className,
  autoFocus,
  onCommit,
  onCancel,
}: {
  value: string;
  placeholder: string;
  className: string;
  autoFocus?: boolean;
  onCommit: (v: string, pasted?: boolean) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const skipCommit = useRef(false); // Escape 取消时跳过随之而来的 blur 提交
  useGrowingTextarea(ref, value, true);
  useEffect(() => {
    if (autoFocus) {
      const el = ref.current;
      el?.focus();
      el?.select();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <textarea
      ref={ref}
      className={className}
      defaultValue={value}
      placeholder={placeholder}
      rows={1}
      onChange={e=>onCommit(e.target.value, (e.nativeEvent as InputEvent).inputType === 'insertFromPaste')}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey && !className.includes('node-q-input')) {
          e.preventDefault();
          onCommit((e.target as HTMLTextAreaElement).value);
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onCommit((e.target as HTMLTextAreaElement).value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          skipCommit.current = true;
          onCancel();
        }
      }}
      onBlur={(e) => {
        if (skipCommit.current) {
          skipCommit.current = false;
          return;
        }
        onCommit(e.target.value);
      }}
    />
  );
}

function TitlePreview({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="node-title-preview-toggle" aria-expanded={open}
      onMouseDown={event => event.preventDefault()} onClick={() => setOpen(value => !value)}>
      {open ? '收起预览' : '预览'}
    </button>
    {open && <MarkdownView className="node-title" preserveLines value={title}/>}
  </>;
}

/** 单个连线手柄：放在节点右侧中点，按下即开始拉连线（连线几何本就从节点中心
    朝目标算、吸附到边框，故一个手柄足矣，四个是冗余）。 */

export const NodeCard = memo(function NodeCard({
  node,
  selected, relayRank,
  flash,
  editing,
  showAnchors,
  connectTarget,
  dropTarget,
  onPointerDown,
  onAnchorPointerDown,
  updateContent,marking,onEndMark,removeMark,inkSides,onInkTips,onChecklistTool,
  onOpen,
  onStartEdit,
  onContextMenu,
  onCommit,
  onEditCancel,
  onExitEdit,
  onMeasure,
  onHoverChange,
  onImageSize,
  onResizeStart, projectId, boardId, docVersions={}, measuring=false, hideHandles=false, previewCollapsed=false, pendingPreviewHeight, keepPreviewMounted=false, previewMemory, flowStep, imageWidthLimit, stagedDocuments, expectedScope,
}: {
  projectId:string; boardId:string; docVersions?:Record<string,number>; measuring?:boolean; hideHandles?:boolean; previewCollapsed?:boolean;
  previewMemory?: PreviewMemory;
  pendingPreviewHeight?: number;
  keepPreviewMounted?: boolean;
  stagedDocuments?: Record<string, StagedDocumentPreview>;
  expectedScope?: string;
  flowStep?: boolean;
  imageWidthLimit?: number;
  onResizeStart:(e:React.PointerEvent,id:string,corner:string,image?:PreviewImage)=>void;
  onImageSize?: (path: string, pixels: ImagePixels) => void;
  node: BoardNode;
  selected: boolean;
  relayRank?: number;
  flash?: boolean;
  editing: boolean;
  showAnchors: boolean;
  connectTarget?: boolean;
  /** 文件拖放（OS 拖入 .md）悬停到该节点时高亮 */
  dropTarget?: boolean;
  onPointerDown: (e: React.PointerEvent, id: string) => void;
  onChecklistTool?:(id:string,tool:'ink'|'appearance')=>void;
  updateContent?:Update;marking?:boolean;onEndMark?:()=>void;removeMark?:(id:string,key:string)=>void;inkSides?:InkSides;
  onInkTips?:(id:string,tips?:InkTips)=>void;
  onAnchorPointerDown: (e: React.PointerEvent, id: string,key?:string,y?:number) => void;
  onOpen: (id: string) => void;
  onStartEdit: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, id: string) => void;
  onCommit: (id: string, patch: { title?: string; summary?: string }, pasted?: boolean) => void;
  onEditCancel: () => void;
  onExitEdit: () => void;
  onMeasure: (id: string, w: number, h: number, minimumW?:number, minimumH?:number) => void;
  onHoverChange: (id: string, hovering: boolean, clientX: number, clientY: number) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null), contentRef=useRef<HTMLDivElement>(null);
  const [minimum,setMinimum]=useState({w:120,h:64});
  const [presentation,setPresentation]=useState<(PreviewPresentation&{baseWidth:number;baseHeight?:number})>();
  const nodeDimensions=useRef({w:node.w,h:node.h});nodeDimensions.current={w:node.w,h:node.h};
  const onPresentation = useCallback((value: PreviewPresentation) => {
    if (value.image && value.dimensions) onImageSize?.(value.resourceKey, value.dimensions);
    setPresentation(old => old?.resourceKey === value.resourceKey && old.image === value.image
      && old.navigated === value.navigated && old.title === value.title
      && old.dimensions?.width === value.dimensions?.width && old.dimensions?.height === value.dimensions?.height
      ? old : { ...value, baseWidth: nodeDimensions.current.w, baseHeight: nodeDimensions.current.h });
  }, [onImageSize]);
  const heading = nodeHeading(node), docs = useMemo(() => contentDocs(node), [node.docs]), primary = docs[0];
  const appearance = useMemo(() => readNodeAppearance(node.appearance), [node.appearance]);
  const taskStyle = node.check && !node.checklist ? appearance?.taskStyle ?? DEFAULT_TASK_STYLE : undefined;
  const backgroundEffect = measuring ? undefined : appearance?.backgroundEffect;
  const previewPending = !previewCollapsed && pendingPreviewHeight !== undefined;
  const hasQuestion = !!node.summary?.trim();
  const activeDoc = previewCollapsed ? undefined : docs.find(doc => doc.path === presentation?.resourceKey) ?? primary;
  const activeImage = imageDoc(activeDoc) ? activeDoc : undefined;
  const pureImage = !heading.trim() && !hasQuestion && !!activeImage;
  const contentOnly = !heading.trim() && !hasQuestion && !!primary;
  const stored = imageDisplay(activeImage);
  const pixels = presentation?.resourceKey === activeImage?.path ? presentation?.dimensions : undefined;
  const imagePixels = pixels ?? (stored ? { width: stored.pixelWidth, height: stored.pixelHeight } : undefined);
  const automaticView = presentation?.navigated && activeImage?.path !== primary?.path
    && presentation.baseWidth === node.w && presentation.baseHeight === node.h;
  const adaptiveImage = imageWidthLimit !== undefined && !!activeImage;
  const automaticWidth = (automaticView || adaptiveImage) && imagePixels
    ? materialImageSize(imagePixels.width, imagePixels.height).w : undefined;
  const previewWidth = adaptiveImage ? automaticWidth ?? stored?.width : stored?.width ?? automaticWidth;
  const width = previewWidth === undefined ? node.w : Math.min(previewWidth, imageWidthLimit ?? Infinity);
  const aspect = imagePixels ? imagePixels.width / imagePixels.height : node.imageAspect || node.w / (node.h || node.w);

  // DocumentPages uses node.h as the page budget. Once the whole text fits,
  // do not enforce the unused part of that budget as empty card space.
  const fitContent = fitsTitle(node) || (!!node.checklist && !node.h) || (!previewPending && !node.checklist && !activeImage && (hasQuestion || !!primary));
  const requestedHeight = measuring || automaticView || adaptiveImage || (stored && activeImage?.path !== primary?.path)
    ? 0 : node.h ?? 0;
  const minimumHeight = fitContent ? 64 : Math.max(requestedHeight, minimum.h, pendingPreviewHeight ?? 0);
  const lastLayout = useRef({ title: node.title, width });
  useLayoutEffect(() => {
    const previous = lastLayout.current;
    lastLayout.current = { title: node.title, width };
    const el = cardRef.current;
    if (!el || measuring || previous.title === node.title || width <= previous.width || motionDisabled()) return;
    // Lay out at the final width first, so the first painted frame never
    // contains a tall, narrow column and the textarea only needs one reflow.
    const animation = el.animate([
      { transform: `scaleX(${Math.max(.78, previous.width / width)})`, transformOrigin: 'left top' },
      { transform: 'scaleX(1)', transformOrigin: 'left top' },
    ], { duration: 210, easing: 'cubic-bezier(.2,.7,.25,1)' });
    return () => animation.cancel();
  }, [node.title, width, measuring]);

  // 测量真实布局尺寸（世界单位，不受 transform 缩放影响：offsetWidth/Height）
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || previewPending) return;
    const report = () => {
      const width = el.offsetWidth;
      if (!width) return;
      const content=contentRef.current,style=getComputedStyle(el),padX=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+parseFloat(style.borderLeftWidth)+parseFloat(style.borderRightWidth),padY=parseFloat(style.paddingTop)+parseFloat(style.paddingBottom)+parseFloat(style.borderTopWidth)+parseFloat(style.borderBottomWidth);
      let mathWidth = formulaMinimumWidth(content);
      if (mathWidth && node.check && content) {
        const taskTitle = content.querySelector<HTMLElement>('.task-heading .node-title');
        if (taskTitle?.firstElementChild) {
          mathWidth += content.clientWidth - taskTitle.offsetWidth
            + (parseFloat(getComputedStyle(taskTitle.firstElementChild).textIndent) || 0);
        }
      }
      // A full-width image deliberately occupies the card's bottom padding.
      // scrollHeight counts that overlap again; don't add a second blank strip.
      const trailingMargin=content?.lastElementChild?parseFloat(getComputedStyle(content.lastElementChild).marginBottom):0;
      const contentHeight=Math.max(content?.offsetHeight??0,(content?.scrollHeight??0)+Math.min(0,trailingMargin));
      const min={w:pureImage?0:Math.max(120,mathWidth+padX),h:pureImage?0:Math.max(64,contentHeight+padY)};
      setMinimum(old=>Math.abs(old.w-min.w)<1&&Math.abs(old.h-min.h)<1?old:min);
      // An enlarged page is available space, not a permanent minimum on the next resize.
      let extra = 0;
      for (const page of el.querySelectorAll<HTMLElement>('.node-page-viewport')) {
        extra += Math.max(0, page.offsetHeight - 280);
      }
      onMeasure(node.id,width,el.offsetHeight,min.w,Math.max(pureImage ? 0 : 64, min.h - extra));
    };
    // Measure visible cards together after all titles (including KaTeX) mount.
    // Only the offscreen layout probe needs synchronous dimensions.
    if (measuring || editing) report();
    const ro = new ResizeObserver(report);
    ro.observe(el);if(contentRef.current)ro.observe(contentRef.current);
    return () => ro.disconnect();
  }, [node.id, node.title, node.check, node.summary, node.docs, appearance, editing, onMeasure, pureImage, previewCollapsed, previewPending, measuring]);

  const titleView = (heading.trim() || previewCollapsed || (previewPending && !pureImage)) && <MarkdownView className="node-title" boardTitle preserveLines value={heading.trim() ? heading : primary?.title || '流程步骤'} />;
  const listHandles = node.checklist && !previewCollapsed && !editing && !measuring && !hideHandles && !marking;
  return (
    <div
      ref={cardRef}
      data-checklist={listHandles || undefined}
      data-node-id={node.id} data-relay-rank={relayRank}
      data-task-style={taskStyle}
      data-task-done={taskStyle && !!node.done}
      data-preview-height={!measuring && !automaticView && !adaptiveImage ? node.h : undefined}
      data-preview-pending={previewPending || undefined}
      data-node-background={appearance?.backgroundColor || undefined}
      data-node-effect={backgroundEffect}
      className={`node-card${pureImage?' is-sticker':contentOnly?' is-content-only':' glass-surface'}${node.flow?' has-flow':''}${measuring?' is-measuring':''}${selected ? ' is-selected' : ''}${flash ? ' is-flash' : ''}${editing ? ' is-editing' : ''}${connectTarget ? ' is-connect-target' : ''}${dropTarget ? ' is-drop-target' : ''}`}
      style={{
        left: node.x,
        top: node.y,
        width,
        height: pureImage ? width/aspect : undefined,
        minWidth: previewCollapsed?0:minimum.w,
        minHeight: pureImage || previewCollapsed ? 0 : minimumHeight,
        // 节点自定义颜色：既作左侧色条，又作为该卡片的强调色（选中框/锚点/光晕）。
        // 未设色时回退到主题强调色 var(--accent)。
        ['--node-accent' as string]: node.color || 'var(--accent)',
        ['--flow-glow' as string]: flowHighlight(node.color),
        borderLeftColor: node.color || undefined,
        ...nodeAppearanceStyle(appearance),
      }}
      onPointerDown={(e) => marking?e.stopPropagation():onPointerDown(e, node.id)}
      onPointerEnter={(e) => onHoverChange(node.id, true, e.clientX, e.clientY)}
      onPointerLeave={(e) => onHoverChange(node.id, false, e.clientX, e.clientY)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if(pureImage)onOpen(node.id);else onStartEdit(node.id);
      }}
      onClick={(e) => {
        e.stopPropagation();
        if(e.button!==0||e.ctrlKey)return;
        if (!editing&&!marking) onOpen(node.id);
      }}
      onContextMenu={(e) => onContextMenu(e, node.id)}
      role="button"
      tabIndex={0}
    >
      {!editing && !measuring && !previewCollapsed && (updateContent || node.checklist) && (marking || !!node.marks?.length) && <Ink active={!!marking} node={node} close={onEndMark!} update={updateContent} link={onAnchorPointerDown} remove={key=>removeMark!(node.id,key)} sides={inkSides} onTips={onInkTips}/>}
      {relayRank && <span className="relay-rank" aria-hidden="true" data-order={relayRank}/>}
      {backgroundEffect && <NodeBackground effect={backgroundEffect} />}
      <div ref={contentRef} className="node-card-content">
      {editing ? (
        <div
          className="node-edit"
          onKeyDown={e=>{if(node.checklist&&e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing)onExitEdit()}}
          /* 焦点移出整个编辑区（点空白 / 点别的节点 / 点别处）→ 退出编辑模式。
             各字段各自的 onBlur 已提交内容，这里只负责关闭编辑态。
             relatedTarget 仍在编辑区内（如从标题切到问题框）则不退出。 */
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              onExitEdit();
            }
          }}
        >
          <AutoTextarea
            className="node-title-input"
            value={node.title}
            placeholder="用十几个字概括这个问题…"
            autoFocus
            onCommit={(v, pasted) => onCommit(node.id, { title: v }, pasted)}
            onCancel={onEditCancel}
          />
          <TitlePreview title={node.title}/>
          <AutoTextarea
            className="node-q-input"
            value={node.summary ?? ''}
            placeholder="在这里写下完整、具体的问题（Shift/⌘+Enter 完成）"
            onCommit={(v) => onCommit(node.id, { summary: v })}
            onCancel={onEditCancel}
          />
          <div className="node-edit-hint">Enter 完成标题 · Esc 退出 · 点击别处保存并退出</div>
        </div>
      ) : (
        <>
          {node.checklist && !previewCollapsed
            ? <Checklist onTool={onChecklistTool} title={titleView} marking={marking} node={node} update={updateContent}
                onResize={(e,dir)=>onResizeStart(e,node.id,dir)}/>
            : taskStyle ? <TaskHeading done={!!node.done}
                onToggle={!updateContent || marking ? undefined : () => updateContent(node.id, n => ({done: !n.done}))}>
                {titleView}
              </TaskHeading> : titleView}
          {!previewCollapsed&&(!previewPending||keepPreviewMounted)&&<NodePreview hidden={previewPending} summary={node.summary} docs={docs} projectId={projectId} boardId={boardId} docVersions={docVersions} onPresentation={onPresentation} memory={previewMemory} stagedDocuments={stagedDocuments} expectedScope={expectedScope} viewKey={`${projectId}/${boardId}/${node.id}/${(flowStep ?? (hideHandles&&!measuring))?'flow':'board'}`}/>}
          {contentOnly&&!previewCollapsed&&<span className="sticker-info">{presentation?.title||primary?.title||node.title}</span>}
        </>
      )}

      </div>
      {listHandles && ['n','s','e','w','nw','ne','sw','se'].map(dir=>
        <span key={dir} className={'cl-edge cl-edge-'+dir} aria-hidden="true"
          onPointerDown={e=>onResizeStart(e,node.id,dir)} onClick={e=>e.stopPropagation()}
          onDoubleClick={e=>e.stopPropagation()}/>)}
      {!listHandles&&selected&&!editing&&!measuring&&!hideHandles&&(['nw','ne','sw','se'] as const).map(corner=><span key={corner} className={`node-resize-handle corner-${corner}`} role="button" aria-label={`调整节点尺寸 ${corner}`} onPointerDown={e=>onResizeStart(e,node.id,corner,activeImage ? { path: activeImage.path, pixels: imagePixels } : undefined)} onClick={e=>e.stopPropagation()}/>)}
      {/* 连线手柄（选中/悬停时出现，按下即拉线）：节点右侧中点，单个 */}
      {!editing&&!measuring&&!hideHandles && (
        <div className="node-anchors" aria-hidden={!showAnchors}>
          <span
            className="node-anchor anchor-right"
            style={{ left: listHandles ? 'calc(100% + 16px)' : '100%', top: '50%' }}
            title="拖到另一个节点建立连线"
            onPointerDown={(e) => onAnchorPointerDown(e, node.id)}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
});
