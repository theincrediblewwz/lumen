import { createEngine, headingLevel, type LinkReferences } from '../reader/engine';

export type MarkdownDocument = { version: 1; fileName: string; original: string; edited?: string };
export type Section = {
  id: string;
  level: number;
  title: string;
  start: number;
  bodyStart: number;
  bodyEnd: number;
  end: number;
  parent?: string;
  children: string[];
};

export type DocumentOutline = { sections: Section[]; byId: Map<string, Section>; references?: LinkReferences };
export type MarkdownPatch = { start: number; end: number; replacement: string };
export const DOCUMENT_ROOT = 'document';
const newline = /\r\n|\r|\n/;

export const documentText = (document: MarkdownDocument) => document.edited ?? document.original;
const sectionId = (start: number) => `section-${start}`;
export const editorText = (source: string) => source.replace(/\r\n|\r/g, '\n');

const parser = createEngine(true);

/** Mask the YAML preamble without changing any Markdown source offsets. */
export function documentPreviewSource(source: string): string {
  const opening = /^\uFEFF?---[\t ]*(?:\r\n|\r|\n)/.exec(source);
  if (!opening) return source;
  const lines = /([^\r\n]*)(?:\r\n|\r|\n|$)/g;
  lines.lastIndex = opening[0].length;
  let hasField = false;
  for (let match = lines.exec(source); match?.[0]; match = lines.exec(source)) {
    const text = match[1];
    if (/^(?:---|\.\.\.)[\t ]*$/.test(text)) {
      const end = lines.lastIndex;
      return hasField ? source.slice(0, end).replace(/[^\r\n]/g, ' ') + source.slice(end) : source;
    }
    if (/^[\w-]+:\s/.test(text)) hasField = true;
    if (/^#+[\t ]/.test(text) && !hasField) return source;
  }
  return source;
}

export function parseDocumentOutline(source: string): DocumentOutline {
  const bom = source.startsWith('\uFEFF') ? 1 : 0;
  const raw = source.slice(bom);
  const starts = [bom];
  for (const ending of raw.matchAll(/\r\n|\r|\n/g)) starts.push(bom + ending.index! + ending[0].length);
  const env: { references?: LinkReferences } = {};
  const tokens = parser.parse(documentPreviewSource(raw), env);
  const root: Section = { id: DOCUMENT_ROOT, level: 0, title: '', start: bom, bodyStart: bom, bodyEnd: source.length, end: source.length, children: [] };
  const sections = [root];
  const stack = [root];
  tokens.forEach((token, index) => {
    if (token.type !== 'heading_open' || token.level !== 0 || !token.map) return;
    const level = headingLevel(token);
    const start = starts[token.map[0]];
    const bodyStart = starts[token.map[1]] ?? source.length;
    sections[sections.length - 1].bodyEnd = start;
    while (stack[stack.length - 1].level >= level) stack.pop()!.end = start;
    const parent = stack[stack.length - 1];
    const section: Section = { id: sectionId(start), level, title: tokens[index + 1]?.content ?? '', start, bodyStart,
      bodyEnd: source.length, end: source.length, parent: parent.id, children: [] };
    parent.children.push(section.id);
    sections.push(section);
    stack.push(section);
  });
  return { sections, byId: new Map(sections.map(section => [section.id, section])), references: env.references };
}

export const sectionBody = (source: string, section: Section) => source.slice(section.bodyStart, section.bodyEnd);
export const applyMarkdownPatch = (source: string, { start, end, replacement }: MarkdownPatch) => source.slice(0, start) + replacement + source.slice(end);
export const invertMarkdownPatch = (source: string, { start, end, replacement }: MarkdownPatch): MarkdownPatch => ({
  start, end: start + replacement.length, replacement: source.slice(start, end),
});

export function bytePatch(source: string, { start, end, replacement }: MarkdownPatch): MarkdownPatch {
  const encoder = new TextEncoder();
  const startByte = encoder.encode(source.slice(0, start)).length;
  return { start: startByte, end: startByte + encoder.encode(source.slice(start, end)).length, replacement };
}

export function editSection(source: string, outline: DocumentOutline, section: Section, titleInput: string, bodyInput: string): MarkdownPatch | undefined {
  const oldBody = sectionBody(source, section);
  const oldHeader = source.slice(section.start, section.bodyStart);
  const titleChanged = section.level > 0 && titleInput !== section.title;
  const bodyChanged = editorText(oldBody) !== editorText(bodyInput);
  if (!titleChanged && !bodyChanged) return;
  const title = titleInput.trim();
  if (titleChanged && (!title || newline.test(title))) throw new Error('章节标题需要写在一行');
  const ending = newline.exec(oldHeader || oldBody)?.[0] ?? newline.exec(source)?.[0] ?? '\n';
  const separator = oldHeader.match(/(?:\r\n|\r|\n)$/)?.[0] ?? '';
  let header = oldHeader;
  if (titleChanged) {
    // Preserve the heading's spelling around the editable title when Markdown provides a literal range.
    const marker = /^ {0,3}#+(?=[\t \r\n]|$)[\t ]*/.exec(oldHeader);
    const at = section.title ? oldHeader.indexOf(section.title, marker?.[0].length ?? 0) : -1;
    header = at >= 0 ? oldHeader.slice(0, at) + title + oldHeader.slice(at + section.title.length)
      : '#'.repeat(section.level) + ' ' + title + separator;
  }
  let body = bodyChanged ? editorText(bodyInput).replaceAll('\n', ending) : oldBody;
  if (body && header && !/(?:\r\n|\r|\n)$/.test(header)) header += ending;
  const successor = outline.byId.get(sectionId(section.bodyEnd));
  if (body && successor) {
    if (!/(?:\r\n|\r|\n)$/.test(body)) body += ending;
    const atx = /^ {0,3}#+(?=[\t \r\n]|$)/.test(source.slice(successor.start, successor.bodyStart));
    // Without a blank line a Setext heading can absorb the last line of the preceding section.
    if (!atx && editorText(body).split('\n').at(-2)?.trim()) body += ending;
  }
  const patch = { start: section.start, end: section.bodyEnd, replacement: header + body };
  const next = parseDocumentOutline(applyMarkdownPatch(source, patch));
  const shift = patch.replacement.length - (patch.end - patch.start);
  if (section.level && next.byId.get(section.id)?.level !== section.level) throw new Error('请保持章节的标题层级');
  for (const other of outline.sections) {
    if (!other.level || other.id === section.id) continue;
    const start = other.start >= patch.end ? other.start + shift : other.start;
    const found = next.byId.get(sectionId(start));
    const oldParent = other.parent && outline.byId.get(other.parent);
    const parent = oldParent && oldParent.level && oldParent.start >= patch.end ? sectionId(oldParent.start + shift) : other.parent;
    if (!found || found.level !== other.level || found.title !== other.title || found.parent !== parent) {
      throw new Error('这次修改会改变相邻章节的边界，请检查标题层级及代码或公式块的结束标记');
    }
  }
  if (next.sections.some(other => other.level > 0 && other.start > patch.start &&
    other.start < patch.start + patch.replacement.length && other.level <= section.level)) {
    throw new Error('请在本节正文内使用更深一级的小节标题');
  }
  return patch;
}
