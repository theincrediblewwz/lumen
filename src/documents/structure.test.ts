import { describe, expect, it } from 'vitest';
import { applyMarkdownPatch, bytePatch, editSection, editorText, invertMarkdownPatch, parseDocumentOutline, sectionBody } from './structure';
import { layoutDocument, previewHeight, sectionConnections } from './documentLayout';
import { renderMarkdown } from '../reader/engine';

const paper = [
  '\uFEFF---', 'title: 论文', '# 数据说明', '---', '', '研究导言', '',
  '# 方法', '主体内容', '```md', '# 代码示例', '```', '', '> ## 引用示例', '',
  '$$', '# 数学块中的文字', '$$', '\\[', '# 另一种块公式', '\\]', '',
  '### 重名', '第一节独有。', '', '#### 补充', '子孙正文。', '', '### 重名', '第二节独有。', '',
  '结果', '====', '收尾说明。',
].join('\r\n');

describe('Markdown document section source ranges', () => {
  it('retains a 30-level chain, direct bodies and exact BOM/CRLF/title markers after editing', () => {
    const sections = Array.from({ length: 30 }, (_, i) => `${'#'.repeat(i + 1)} 第${i + 1}节  ##\r\n内容 ${i + 1}\r\n\r\n`);
    const source = '\uFEFF---\r\ntitle: deep\r\n######## 隐藏的注释\r\n---\r\n' + sections.join('') + '# 结尾';
    const outline = parseDocumentOutline(source);
    expect(outline.sections.map(section => section.level)).toEqual([0, ...sections.map((_, i) => i + 1), 1]);
    const parent = outline.sections[29];
    const leaf = outline.sections[30];
    expect(parent.children).toEqual([leaf.id]);
    expect(leaf.parent).toBe(parent.id);
    expect(sectionBody(source, parent)).toBe('内容 29\r\n\r\n');
    const patch = editSection(source, outline, leaf, '深层修订', '仍然是同一节\n\n')!;
    const updated = applyMarkdownPatch(source, patch);
    expect(updated).toBe(source.replace('第30节  ##\r\n内容 30', '深层修订  ##\r\n仍然是同一节'));
    expect(applyMarkdownPatch(updated, invertMarkdownPatch(source, patch))).toBe(source);
  });

  it('keeps direct bodies and Markdown block boundaries, skipped levels and duplicate headings', () => {
    const { sections, byId } = parseDocumentOutline(paper);
    const [root, method, a, supplement, b, results] = sections;
    expect(sections.map(section => section.level)).toEqual([0, 1, 3, 4, 3, 1]);
    expect(root.children).toEqual([method.id, results.id]);
    expect(method.children).toEqual([a.id, b.id]);
    expect(byId.get(supplement.parent!)?.id).toBe(a.id);
    expect(a.title).toBe(b.title);
    expect(a.id).not.toBe(b.id);
    expect(sectionBody(paper, root)).toContain('研究导言');
    expect(sectionBody(paper, method)).toContain('# 代码示例');
    expect(sectionBody(paper, method)).not.toContain('第一节独有');
    expect(sectionBody(paper, a)).toBe('第一节独有。\r\n\r\n');
    expect(sectionBody(paper, supplement)).toBe('子孙正文。\r\n\r\n');
    expect(results.title).toBe('结果');
  });

  it('retains BOM and CRLF exactly when the editor leaves its slice unchanged', () => {
    const outline = parseDocumentOutline(paper);
    for (const section of outline.sections) {
      expect(editSection(paper, outline, section, section.title, editorText(sectionBody(paper, section)))).toBeUndefined();
    }
  });

  it('renders a reference-style link defined in a different section', () => {
    const source = '# 方法\n\n阅读[资料][ref]。\n\n# 参考\n\n[ref]: https://example.com/source\n';
    const outline = parseDocumentOutline(source);
    const preview = renderMarkdown(sectionBody(source, outline.sections[1]), undefined, { references: outline.references });
    expect(preview.html).toContain('href="https://example.com/source"');
  });

  it('changes only the selected title and body and converts offsets to UTF-8 for storage', () => {
    const outline = parseDocumentOutline(paper);
    const section = outline.sections[2];
    const patch = editSection(paper, outline, section, '修订标题', '新的正文\n\n')!;
    const result = applyMarkdownPatch(paper, patch);
    expect(result).toBe(paper.replace('### 重名\r\n第一节独有。', '### 修订标题\r\n新的正文'));
    expect(applyMarkdownPatch(result, invertMarkdownPatch(paper, patch))).toBe(paper);
    const encoded = new TextEncoder().encode(paper);
    const bytes = bytePatch(paper, patch);
    expect(new TextDecoder().decode(encoded.slice(bytes.start, bytes.end))).toBe(paper.slice(patch.start, patch.end));
  });

  it('preserves heading delimiters when renaming ATX and Setext headings', () => {
    const source = '  ## 原标题  ##\r\n正文\r\n\r\n末节\r\n-----';
    let outline = parseDocumentOutline(source);
    const patch = editSection(source, outline, outline.sections[1], '新标题', '正文\n\n')!;
    const renamed = applyMarkdownPatch(source, patch);
    expect(renamed.startsWith('  ## 新标题  ##\r\n')).toBe(true);
    outline = parseDocumentOutline(renamed);
    expect(applyMarkdownPatch(renamed, editSection(renamed, outline, outline.sections[2], '新末节', '')!)).toContain('新末节\r\n-----');
  });

  it('detects a fence that would absorb a sibling and can add a deeper subsection to a leaf', () => {
    const outline = parseDocumentOutline(paper);
    const section = outline.sections[4];
    expect(() => editSection(paper, outline, section, section.title, '```js\n让整个后续文本落进围栏')).toThrow('相邻章节');
    const patch = editSection(paper, outline, section, section.title, '新增\n\n#### 叶子下的小节\n内容')!;
    expect(parseDocumentOutline(applyMarkdownPatch(paper, patch)).sections.some(row => row.title === '叶子下的小节')).toBe(true);
  });

  it('removes one entire branch byte for byte and reverses the operation', () => {
    const branch = parseDocumentOutline(paper).sections[2];
    const patch = { start: branch.start, end: branch.end, replacement: '' };
    const remaining = applyMarkdownPatch(paper, patch);
    expect(remaining).toBe(paper.slice(0, branch.start) + paper.slice(branch.end));
    expect(remaining).toContain('### 重名\r\n第二节独有。');
    expect(remaining).not.toContain('子孙正文。');
    expect(applyMarkdownPatch(remaining, invertMarkdownPatch(paper, patch))).toBe(paper);
  });
});

describe('document tree layout', () => {
  it('lays out vertical braces below the full body in world coordinates', () => {
    const outline = parseDocumentOutline(paper);
    const [, method, a, , b] = outline.sections;
    const cards = layoutDocument(outline, new Set(), true, section => section === method ? 1800 : 120, {}, true);
    const byId = new Map(cards.map(card => [card.section.id, card]));
    const parent = byId.get(method.id)!, first = byId.get(a.id)!, last = byId.get(b.id)!;
    expect(first.y).toBeGreaterThan(parent.y + parent.height);
    expect(first.y).toBe(last.y);
    expect(last.x).toBeGreaterThan(first.x + first.width);
    const branch = sectionConnections(cards, true).find(item => item.id === method.id)!;
    expect(branch.bounds.y).toBe(parent.y + parent.height);
    expect(branch.bounds.y + branch.bounds.height).toBe(first.y);
    expect(branch.path).toContain(' Q ');
  });

  it('uses one brace for siblings in reading order and leaves hidden descendants out', () => {
    const outline = parseDocumentOutline(paper);
    const [root, method, a, supplement, b] = outline.sections;
    const cards = layoutDocument(outline, new Set([a.id]), true, section => previewHeight(sectionBody(paper, section)), {});
    const byId = new Map(cards.map(card => [card.section.id, card]));
    expect(byId.has(supplement.id)).toBe(false);
    expect(byId.get(method.id)!.x).toBeGreaterThan(byId.get(root.id)!.x);
    expect(byId.get(b.id)!.y).toBeGreaterThan(byId.get(a.id)!.y + byId.get(a.id)!.height);
    expect(sectionConnections(cards).find(connection => connection.id === method.id)!.path).toContain(' Q ');
  });
});
