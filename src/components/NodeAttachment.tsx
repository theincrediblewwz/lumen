import { fitDisplayMath, observeFormulaSize } from './fitDisplayMath';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DocRef } from '../api';
import { assetBytes, documentPayload } from '../documents/client';
import type { DocumentPayload } from '../documents/core';
import type { PDFDocumentProxy } from '../documents/pdf';
import { useDocumentImages } from '../documents/useDocumentImages';
import { renderRichMarkdown } from '../documents/render';
import { typesetMath } from '../reader/reader';
import { MarkdownView } from './MarkdownView';
import { StickerImage } from './StickerImage';
import { imageDoc } from '../canvas/composition';

const GAP = 24;
const ignorePageCount = () => {};
type PageLayout = { width: number; height: number; pages: number };
type PageMeasure = { inner: HTMLDivElement; finish: (layout: PageLayout, budget: number) => void };
const pendingPages = new Map<HTMLDivElement, PageMeasure>();
let pageFrame = 0;

// Allocate the requested card height between the question and the current attachment.
// Exclude the page heights themselves from chrome so a resize cannot feed back into itself.
function pageBudget(view: HTMLElement) {
  const card = view.closest<HTMLElement>('.node-card[data-preview-height]');
  const target = Number(card?.dataset.previewHeight);
  const content = card?.querySelector<HTMLElement>('.node-card-content');
  if (!card || !target || !content) return 280;
  const style = getComputedStyle(card);
  let space = target - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
    - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth) - content.offsetHeight;
  const pages = content.querySelectorAll<HTMLElement>('.node-page-viewport');
  for (const page of pages) space += page.offsetHeight;
  for (const page of pages) {
    if (page !== view) space -= Math.min(space / pages.length, Number(page.dataset.naturalHeight) || 280);
  }
  return Math.max(280, Math.floor(space));
}

function schedulePages() {
  if (pageFrame || !pendingPages.size) return;
  pageFrame = requestAnimationFrame(() => {
    pageFrame = 0;
    const batch = [];
    for (const [view, request] of pendingPages) {
      pendingPages.delete(view);
      const width = view.clientWidth;
      if (!width) continue;
      batch.push({ ...request, view, budget: pageBudget(view), width, original: request.inner.style.cssText, height: 0 });
      if (batch.length === 6) break;
    }

    // Read and write in separate phases so a group of cards only lays out twice.
    for (const { inner, width } of batch) {
      inner.style.cssText += `;column-count:auto;column-width:auto;height:auto;transform:none;width:${width}px`;
    }
    fitDisplayMath(batch.map(item => item.inner));
    for (const item of batch) {
      let atomic = 0;
      for (const block of item.inner.querySelectorAll<HTMLElement>('.math-block,.katex-display,img,tr')) {
        atomic = Math.max(atomic, block.offsetHeight);
      }
      const natural = Math.max(1, item.inner.scrollHeight) + 8;
      item.view.dataset.naturalHeight = String(natural);
      item.height = Math.ceil(Math.max(Math.min(item.budget, natural), atomic + 8));
    }
    for (const { inner, original, height, width } of batch) {
      inner.style.cssText = original;
      inner.style.height = `${height}px`;
      inner.style.width = `${width}px`;
      // WKWebView needs an explicit width, even with column-count:1.
      inner.style.columnWidth = `${width}px`;
    }
    const layouts = batch.map(({ inner, width, height }) => {
      const origin = inner.getBoundingClientRect(), scale = origin.width / width || 1;
      // Count actual fragments rather than an empty trailing column in scrollWidth.
      let pages = 1;
      for (const rect of inner.firstElementChild?.getClientRects() ?? []) {
        pages = Math.max(pages, 1 + Math.round((rect.left - origin.left) / ((width + GAP) * scale)));
      }
      return { width, height, pages };
    });
    batch.forEach((item, index) => item.finish(layouts[index], item.budget));
    schedulePages();
  });
}

type PageProps = { page: number; onPages: (count: number) => void };
export type StagedDocumentPreview = { markdown: string; source?: { projectId: string; boardId: string } };
/** Only the current resource is loaded; source order and original bytes are untouched. */
export function NodeAttachment({ projectId, boardId, doc, refresh = 0, page = 0, onPages = ignorePageCount, onImageSize, staged, expectedScope }: {
  projectId: string; boardId: string; doc: DocRef; refresh?: number; page?: number;
  onPages?: (count: number) => void; onImageSize?: (size: { width: number; height: number }) => void;
  staged?: StagedDocumentPreview; expectedScope?: string;
}) {
  const image = imageDoc(doc);
  useEffect(() => { if (image) onPages(1); }, [image, onPages]);
  const source = staged?.source ?? { projectId, boardId };
  if (image) return <div className="node-primary-image"><StickerImage {...source} path={doc.path} onSize={onImageSize} expectedScope={expectedScope}/></div>;
  if (staged && !staged.source) return <DocumentPages markdown={staged.markdown} page={page} onPages={onPages}/>;
  return <DocumentOpening {...source} doc={doc} refresh={refresh} page={page} onPages={onPages} markdownOverride={staged?.markdown} expectedScope={expectedScope}/>;
}
function DocumentOpening({ projectId, boardId, doc, refresh, page, onPages, markdownOverride, expectedScope }: {
  projectId: string; boardId: string; doc: DocRef; refresh: number;
  markdownOverride?: string; expectedScope?: string;
} & PageProps) {
  const [payload, setPayload] = useState<DocumentPayload>(), [error, setError] = useState('');
  useEffect(() => {
    let active = true; setPayload(undefined); setError('');
    void documentPayload(projectId, boardId, doc.path, expectedScope).then(p => active && setPayload(p)).catch(e => {
      if (active) { setError(String(e)); onPages(1); }
    });
    return () => { active = false; };
  }, [projectId, boardId, doc.path, doc.bytes, refresh, onPages, expectedScope]);
  const images = useDocumentImages(projectId, boardId, doc.path, payload?.attachment, payload?.scope);
  const markdown = markdownOverride ?? payload?.markdown ?? '';
  const html = useMemo(() => payload?.attachment?.kind === 'markdown_bundle' ? renderRichMarkdown(markdown, payload.attachment, images.urls).html : undefined, [payload, images.urls, markdown]);
  if (error) return <div className="node-resource-error" data-content-status="error">文档暂时无法预览</div>;
  if (!payload) return <div className="node-resource-loading" data-content-status="loading">正在读取文档…</div>;
  if (payload.attachment?.kind === 'pdf') return <PdfPagePreview projectId={projectId} boardId={boardId} doc={doc} payload={payload} page={page} onPages={onPages}/>;
  const waiting = !!payload.attachment && Object.values(payload.attachment.images).some(a => !images.urls[a.path]) && !images.error;
  return <DocumentPages markdown={markdown} html={html} page={page} onPages={onPages} waiting={waiting} error={images.error}/>;
}

/** Native column fragmentation preserves text, links, lists and formula markup across pages. */
export function DocumentPages({ markdown, html, page, onPages, waiting = false, error = '', question = false }: {
  markdown: string; html?: string; waiting?: boolean; error?: string; question?: boolean;
} & PageProps) {
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<PageLayout>({ width: 0, height: 280, pages: 1 });
  useLayoutEffect(() => {
    if (content.current && html !== undefined) { const job = typesetMath(content.current, 24); return () => job.cancel(); }
  }, [html]);
  useLayoutEffect(() => {
    const view = viewport.current, inner = content.current; if (!view || !inner) return;
    let alive = true, measuredWidth = 0, measuredBudget = 0, needsMeasure = true;
    const finish = (next: PageLayout, budget: number) => {
      measuredWidth = next.width;
      measuredBudget = budget;
      needsMeasure = false;
      setLayout(old => old.width === next.width && old.height === next.height && old.pages === next.pages ? old : next);
      if (!waiting && !inner.querySelector('.math[data-tex]:not([data-done])')) onPages(next.pages);
    };
    const schedule = () => {
      if (!alive) return;
      needsMeasure = true;
      pendingPages.set(view, { inner, finish });
      schedulePages();
    };
    const resize = new ResizeObserver(() => {
      if (view.clientWidth && (needsMeasure || view.clientWidth !== measuredWidth || measuredBudget !== pageBudget(view))) schedule();
    });
    resize.observe(view);
    const card = view.closest('.node-card');
    const cardContent = view.closest('.node-card-content');
    if (cardContent) resize.observe(cardContent);
    const stopGlyphs = observeFormulaSize(inner, schedule);
    const heightChange = new MutationObserver(schedule);
    if (card) heightChange.observe(card, { attributes: true, attributeFilter: ['data-preview-height'] });
    const mutations = new MutationObserver(records => {
      if (!records.some(record => record.attributeName === 'data-done') || !inner.querySelector('.math[data-tex]:not([data-done])')) schedule();
    });
    mutations.observe(inner, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-done', 'src'] });
    const appearance = new MutationObserver(schedule), board = view.closest('.board-canvas-live');
    if (board) appearance.observe(board, { attributes:true, attributeFilter:['style'] });
    inner.addEventListener('load', schedule, true); document.fonts.addEventListener('loadingdone', schedule); void document.fonts.ready.then(schedule); schedule();
    return () => { alive = false; pendingPages.delete(view); resize.disconnect(); heightChange.disconnect(); stopGlyphs(); mutations.disconnect(); appearance.disconnect(); inner.removeEventListener('load', schedule, true); document.fonts.removeEventListener('loadingdone', schedule); };
  }, [markdown, html, onPages, waiting]);
  const current = Math.min(page, layout.pages - 1);
  return <div ref={viewport} className={`node-document-opening node-page-viewport${question ? ' node-question' : ''}`} data-content-status={error ? 'error' : waiting || !layout.width ? 'loading' : 'ready'} style={{ height: layout.height }}>
    <div ref={content} className="node-page-columns" style={{ width: layout.width || undefined, columnWidth: layout.width || undefined, height: layout.height, transform: `translateX(${-current * (layout.width + GAP)}px)` }}>
      {html !== undefined ? <div className="markdown-body markdown-live" dangerouslySetInnerHTML={{ __html: html }} onClick={e => { if ((e.target as HTMLElement).closest('a')) e.preventDefault(); }}/>
        : <MarkdownView value={markdown} boardPreview preserveLines/>}
    </div>
    {error && <span className="node-resource-error">部分图片暂时无法读取</span>}
  </div>;
}

function PdfPagePreview({ projectId, boardId, doc, payload, page, onPages }: {
  projectId: string; boardId: string; doc: DocRef; payload: DocumentPayload;
} & PageProps) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>(), [error, setError] = useState(''), [renderedPage, setRenderedPage] = useState<number>();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true, task: ReturnType<typeof import('../documents/pdf')['loadPdf']> | undefined;
    void Promise.all([import('../documents/pdf'), assetBytes(projectId, boardId, doc.path, payload.attachment!.original, payload.scope)])
      .then(async ([module, bytes]) => { if (!alive) return; task = module.loadPdf(bytes); const value = await task.promise; if (alive) { setPdf(value); onPages(value.numPages); } })
      .catch(e => { if (alive) { setError(String(e)); onPages(1); } });
    return () => { alive = false; void task?.destroy(); };
  }, [projectId, boardId, doc.path, payload, onPages]);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let alive = true, render: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    void pdf.getPage(Math.min(page + 1, pdf.numPages)).then(async value => {
      if (!alive || !canvas.current) return;
      const base = value.getViewport({ scale: 1 }), viewport = value.getViewport({ scale: Math.min(2, 1200 / base.width) });
      const el = canvas.current; el.width = Math.ceil(viewport.width); el.height = Math.ceil(viewport.height);
      render = value.render({ canvas: el, canvasContext: el.getContext('2d')!, viewport });
      try { await render.promise; if (alive) setRenderedPage(page); } finally { value.cleanup(); }
    }).catch(e => alive && setError(String(e)));
    return () => { alive = false; render?.cancel(); };
  }, [pdf, page]);
  if (error) return <div className="node-resource-error" data-content-status="error">PDF 暂时无法预览，请在阅读器打开</div>;
  return <div className="node-pdf-page" data-content-status={renderedPage===page ? 'ready' : 'loading'}><canvas ref={canvas} aria-label={`PDF 第${page + 1}页`} style={{visibility:renderedPage===page?'visible':'hidden'}}/></div>;
}
