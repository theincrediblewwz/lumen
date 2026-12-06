import katex from 'katex';
import { createEngine, renderMarkdown } from '../reader/engine';
import headingStyles from '../reader/headingSections.css?raw';
import { documentPreviewSource } from './structure';

export function exportMarkdownDocumentHtml(title: string, source: string): string {
  const engine = createEngine('escaped');
  const formula = (tex: string, displayMode: boolean) => {
    try {
      return katex.renderToString(tex, { displayMode, output: 'mathml', trust: false, strict: false, throwOnError: false });
    } catch {
      return engine.utils.escapeHtml(tex);
    }
  };
  engine.renderer.rules.math_inline = (tokens, index) => formula(tokens[index].content, false);
  engine.renderer.rules.math_block = (tokens, index) => `<div class="math-block">${formula(tokens[index].content, true)}</div>\n`;
  const { html } = renderMarkdown(documentPreviewSource(source), engine, { foldHeadings: true, guessMath: true });

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${engine.utils.escapeHtml(title)}</title>
<style>
:root { color-scheme: light dark; --text-secondary: #536f65; }
@media (prefers-color-scheme: dark) { :root { --text-secondary: #a5c6ba; } }
body { max-width: 64rem; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.65 system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; }
pre, .math-block { overflow-x: auto; }
pre { padding: 0.8em; background: rgba(127, 127, 127, 0.12); border-radius: 6px; }
table { border-collapse: collapse; }
th, td { border: 1px solid rgba(127, 127, 127, 0.4); padding: 0.3em 0.55em; }
blockquote { margin-inline: 0; padding-inline-start: 1em; border-inline-start: 2px solid rgba(127, 127, 127, 0.5); }
${headingStyles}
</style></head><body><main class="markdown-body">
${html}
</main></body></html>`;
}
