/**
 * 阅读内核 · DOM 排版层（M4-1 控制 + M4-8 分批排版）
 *
 * engine.ts 把公式渲染成占位元素 `<span|div class="math" data-tex="…">`。
 * 这里在内容上屏后，用 KaTeX 对这些占位元素**分批**排版：
 *  - 一次处理一小批（默认 24 个），用 requestAnimationFrame 让出主线程，
 *    保证大文档（几百条公式）滚动/首屏不卡顿。
 *  - 出错的公式就地降级为红色源码，不打断整篇。
 *
 * 依赖 KaTeX（npm），在浏览器/WebView 环境运行；不进入 engine 的纯函数单测。
 */
import katex from 'katex';

export interface TypesetHandle {
  /** 取消尚未完成的分批排版（组件卸载 / 切换文档时调用）。 */
  cancel: () => void;
  /** 排版完成的 Promise（可 await；被 cancel 时也会 resolve）。 */
  done: Promise<void>;
}

type MathOutput = 'html' | 'htmlAndMathml';
type MathJob = { nodes: HTMLElement[]; next: number; batch: number; output: MathOutput; finish: () => void };
const mathJobs = new Set<MathJob>();
let mathFrame = 0;

function renderMathElement(el: HTMLElement, output: MathOutput) {
  if (el.hasAttribute('data-done')) return;
  const tex = el.dataset.tex ?? '';
  try {
    katex.render(tex, el, { displayMode: el.classList.contains('math-block'), throwOnError: false, output, strict: false });
  } catch {
    el.textContent = tex;
    el.classList.add('math-error');
  }
  el.setAttribute('data-done', '1');
}

function scheduleMath() {
  if (mathFrame || !mathJobs.size) return;
  mathFrame = requestAnimationFrame(() => {
    mathFrame = 0;
    // The frame budget is shared by every visible document, including when several cards mount together.
    const deadline = performance.now() + 6;
    for (const job of [...mathJobs]) {
      mathJobs.delete(job);
      const end = Math.min(job.next + job.batch, job.nodes.length);
      do { renderMathElement(job.nodes[job.next++], job.output); }
      while (job.next < end && performance.now() < deadline);
      if (job.next === job.nodes.length) job.finish();
      else mathJobs.add(job);
      if (performance.now() >= deadline) break;
    }
    scheduleMath();
  });
}

/**
 * 对容器内所有 `.math[data-tex]` 占位元素做 KaTeX 排版，分批进行。
 */
export function typesetMath(root: HTMLElement, batchSize = 24, output: MathOutput = 'html'): TypesetHandle {
  const nodes = Array.from(
    root.querySelectorAll<HTMLElement>('.math[data-tex]:not([data-done])'),
  );
  let finish!: () => void;
  const done = new Promise<void>(resolve => { finish = resolve; });
  if (!nodes.length) { finish(); return { cancel: finish, done }; }
  const job: MathJob = { nodes, next: 0, batch: Math.max(1, batchSize), output, finish };
  mathJobs.add(job);
  scheduleMath();

  return {
    cancel: () => {
      mathJobs.delete(job);
      if (!mathJobs.size && mathFrame) {
        cancelAnimationFrame(mathFrame);
        mathFrame = 0;
      }
      finish();
    },
    done,
  };
}

/**
 * 平滑滚动到锚点（标题 slug），并加一段高亮闪烁（M4-5）。
 */
export function scrollToSlug(root: HTMLElement, slug: string) {
  const target = root.querySelector<HTMLElement>(`#${cssEscape(slug)}`);
  if (!target) return false;
  // A heading inside a summary stays visible when its own section is closed.
  // Expand only the ancestor sections whose bodies contain the target.
  for (let parent = target.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement && !parent.firstElementChild?.contains(target)) parent.open = true;
  }
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  target.classList.remove('anchor-flash');
  // 强制重排以重启动画
  void target.offsetWidth;
  target.classList.add('anchor-flash');
  window.setTimeout(() => target.classList.remove('anchor-flash'), 1600);
  return true;
}

/** CSS.escape 兜底（老 WebView 可能缺失）。 */
function cssEscape(s: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
  return s.replace(/[^a-zA-Z0-9_\u00a0-\uffff-]/g, (c) => `\\${c}`);
}
