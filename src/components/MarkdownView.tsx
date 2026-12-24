import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { renderMarkdown, type LinkReferences } from '../reader/engine';
import { restoreHighlightColor } from '../reader/highlight';
import { scrollToSlug, typesetMath } from '../reader/reader';

const preparedPreviews = new Map<string, string>();
const preparedTitles = new Map<string, string>();
let titleBytes = 0;
const PREPARED_LIMIT = 1_500_000;
let preparedSize = 0;

function rememberPreview(source: string, html: string) {
  const size = source.length + html.length;
  if (source.startsWith('title:')) {
    if (size > 65536 || preparedTitles.has(source)) return;
    preparedTitles.set(source, html);
    titleBytes += size * 2;
    while (preparedTitles.size > 448 || titleBytes > 4_194_304) {
      const key = preparedTitles.keys().next().value!;
      titleBytes -= 2 * (key.length + preparedTitles.get(key)!.length);
      preparedTitles.delete(key);
    }
    return;
  }
  if (size > PREPARED_LIMIT / 4) return;
  const old = preparedPreviews.get(source);
  if (old !== undefined) {
    preparedPreviews.delete(source);
    preparedSize -= source.length + old.length;
  }
  preparedPreviews.set(source, html);
  preparedSize += size;
  while (preparedSize > PREPARED_LIMIT || preparedPreviews.size > 48) {
    const oldest = preparedPreviews.keys().next().value!;
    preparedSize -= oldest.length + preparedPreviews.get(oldest)!.length;
    preparedPreviews.delete(oldest);
  }
}

function cleanMarkdown(value: string, preserveLines: boolean, references?: LinkReferences, foldHeadings = false) {
  return DOMPurify.sanitize(renderMarkdown(value, undefined, { guessMath: true, references, foldHeadings, preserveLines }).html,
      { FORBID_TAGS: ['img', 'iframe', 'style', 'script', 'input', 'form'], FORBID_ATTR: ['style'] });
}

function renderFormulas(formulas: NodeListOf<HTMLElement>) {
  formulas.forEach(el => {
    try {
      katex.render(el.dataset.tex ?? '', el, {
        displayMode: el.classList.contains('math-block'), throwOnError: false, trust: false, strict: false,
      });
    } catch { el.textContent = el.dataset.tex ?? ''; }
    el.setAttribute('data-done', '1');
  });
}

// Only prepare small math titles near the viewport. Use the same sanitizer,
// KaTeX options and bounded cache as a mounted card, with no layout reads.
export function prepareMathTitle(value: string) {
  const key = 'title:' + value;
  if (preparedTitles.has(key)) return;
  const el = document.createElement('div');
  el.innerHTML = cleanMarkdown(value, true);
  const formulas = el.querySelectorAll<HTMLElement>('.math[data-tex]:not([data-done])');
  if (formulas.length > 4) return;
  renderFormulas(formulas);
  rememberPreview(key, el.innerHTML);
}

/** Shared, offline Markdown for titles, question documents and live previews. */
export const MarkdownView = memo(function MarkdownView({value, className='', inline=false, references, foldHeadings=false, boardPreview=false, boardTitle=false, preserveLines=false}: {
  value:string; className?:string; inline?:boolean; references?:LinkReferences; foldHeadings?:boolean; boardPreview?:boolean; boardTitle?:boolean; preserveLines?:boolean;
}) {
  const ref=useRef<HTMLDivElement>(null);
  const closed = useRef(new Set<string>());
  const canReusePreview = (boardPreview || boardTitle) && !references && !foldHeadings;
  const cacheKey = canReusePreview ? boardTitle ? 'title:' + value : (preserveLines ? 'lines:' : 'md:') + value : '';
  const html = useMemo(() => (canReusePreview ? (boardTitle ? preparedTitles : preparedPreviews).get(cacheKey) : undefined) ??
    cleanMarkdown(value, preserveLines, references, foldHeadings),
  [value, references, foldHeadings, canReusePreview, boardTitle, cacheKey, preserveLines]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !foldHeadings) return;
    const slug = (details: HTMLDetailsElement) => details.firstElementChild?.querySelector('.md-heading')?.id;
    if (closed.current.size) for (const details of element.querySelectorAll<HTMLDetailsElement>('details.markdown-fold')) {
      if (closed.current.has(slug(details) ?? '')) details.open = false;
    }
    const onToggle = (event: Event) => {
      const details = event.target;
      if (!(details instanceof HTMLDetailsElement)) return;
      const id = slug(details);
      if (!id) return;
      if (details.open) closed.current.delete(id);
      else closed.current.add(id);
    };
    element.addEventListener('toggle', onToggle, true);
    return () => element.removeEventListener('toggle', onToggle, true);
  }, [html, foldHeadings]);
  useLayoutEffect(()=>{
    const element = ref.current;
    if (!element) return;
    if (html.includes('data-lumen-highlight')) element.querySelectorAll('mark[data-lumen-highlight]').forEach(restoreHighlightColor);
    const formulas = element.querySelectorAll<HTMLElement>('.math[data-tex]:not([data-done])');
    if (canReusePreview && !boardTitle) {
      if (!formulas.length) { rememberPreview(cacheKey, html); return; }
      const job = typesetMath(element, 16, formulas.length > 24 ? 'html' : 'htmlAndMathml');
      let active = true;
      // A preview is reusable once its sanitized Markdown and trusted math have both been laid out.
      void job.done.then(() => { if (active) rememberPreview(cacheKey, element.innerHTML); });
      return () => { active = false; job.cancel(); };
    }
    if (formulas.length > 24) {
      const job = typesetMath(element, 16);
      let active = true;
      void job.done.then(() => { if (active && boardTitle && cacheKey) rememberPreview(cacheKey, element.innerHTML); });
      return () => { active = false; job.cancel(); };
    }
    renderFormulas(formulas);
    if (boardTitle && cacheKey && !preparedTitles.has(cacheKey)) rememberPreview(cacheKey, formulas.length ? element.innerHTML : html);
  },[html, canReusePreview, cacheKey, boardTitle]);
  return <div ref={ref} className={`markdown-body markdown-live${preserveLines?' keep-lines':''}${inline?' is-inline':''} ${className}`} dangerouslySetInnerHTML={{__html:html}} onClick={e=>{
    const link = (e.target as HTMLElement).closest('a');
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute('href');
    if (foldHeadings && ref.current && href?.startsWith('#') && href.length > 1) {
      try { scrollToSlug(ref.current, decodeURIComponent(href.slice(1))); } catch { /* Malformed fragment. */ }
    }
  }}/>;
});
