import type { BoardFile } from '../api';
import {
  bytePatch,
  documentText,
  editSection,
  editorText,
  parseDocumentOutline,
  sectionBody,
  DOCUMENT_ROOT,
} from '../documents/structure';

type Fields = Record<string, unknown>;
export type SectionMap = { ids: Record<string, string>; changed: string[] };

function original(board: BoardFile) {
  if (!board.markdownDocument || !board._disk_revision) throw Error('请选择已保存的 Markdown 文档白板');
  return documentText(board.markdownDocument);
}

function indexOf(value: unknown, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max)
    throw Error('章节位置超出范围');
  return value;
}

export function readSections(board: BoardFile, query: Fields, maxChars = 3600) {
  const source = original(board),
    outline = parseDocumentOutline(source);
  const revision = board._disk_revision;
  const offset = indexOf(query.offset, 0, Number.MAX_SAFE_INTEGER);
  if (query.kind === 'sections') {
    const count = Math.max(1, Math.min(16, Math.floor(maxChars / 280)));
    const rows = outline.sections.slice(offset, offset + count).map((s) => ({
      sectionId: s.id,
      title: s.title.slice(0, 180),
      level: s.level,
      parentId: s.parent,
      children: s.children.length,
      bodyLength: s.bodyEnd - s.bodyStart,
    }));
    return { revision, rows, nextOffset: offset + count < outline.sections.length ? offset + count : null };
  }
  const s = outline.byId.get(String(query.sectionId));
  if (query.kind !== 'section' || !s) throw Error('请先读 sections 取得本稿的章节 ID');
  const body = sectionBody(source, s);
  if (offset > body.length || (offset > 0 && /[\udc00-\udfff]/.test(body.charAt(offset))))
    throw Error('请按本节返回的 nextOffset 续读');
  let end = Math.min(body.length, offset + Math.max(2, Math.min(maxChars, 3600)));
  if (end < body.length && /[\ud800-\udbff]/.test(body[end - 1])) end--;
  return {
    revision,
    sectionId: s.id,
    title: s.title,
    level: s.level,
    parentId: s.parent,
    body: body.slice(offset, end),
    nextOffset: end < body.length ? end : null,
  };
}

// Keep the exact source spelling outside the changed lines, including BOM and CRLF.
function changedLines(before: string, after: string) {
  let start = 0,
    end = before.length,
    tail = after.length;
  while (start < end && before[start] === after[start]) start++;
  while (start > 0 && before[start - 1] !== '\n' && before[start - 1] !== '\r') start--;
  while (end > start && tail > start && before[end - 1] === after[tail - 1]) {
    end--;
    tail--;
  }
  while (end < before.length && end > 0 && !/[\r\n]/.test(before[end - 1])) {
    end++;
    tail++;
  }
  if (before[end - 1] === '\r' && before[end] === '\n') {
    end++;
    tail++;
  }
  return bytePatch(before, { start, end, replacement: after.slice(start, tail) });
}

// A replacement often comes back as bare prose. Keep the surrounding Markdown
// separators, without trimming indentation, hard breaks or intentional extra lines.
function spacedBody(body: string, example: string) {
  const value = editorText(body);
  const sample = editorText(example);
  if (!value.trim() || !sample.trim()) return value;
  const count = (s: string) => s.split('\n').length - 1;
  const leading = (s: string) => count(s.slice(0, s.length - s.trimStart().length));
  const trailing = (s: string) => count(s.slice(s.trimEnd().length));
  const prefix = Math.max(0, leading(sample) - leading(value));
  const suffix = Math.max(0, trailing(sample) - trailing(value));
  return '\n'.repeat(prefix) + value + '\n'.repeat(suffix);
}

function heading(input: unknown) {
  if (typeof input !== 'string' || !input.trim() || /[\r\n\0]/.test(input)) throw Error('章节标题应为单行文字');
  return input.trim();
}

export function compileSections(board: BoardFile, operations: Fields[]) {
  const source = original(board),
    outline = parseDocumentOutline(source);
  const eol = source.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  const parts = outline.sections.map((section) => ({
    id: section.id,
    parent: section.parent,
    level: section.level,
    title: section.title,
    raw: source.slice(section.start, section.bodyEnd),
  }));
  const changes: string[] = [];
  const edited = new Set<string>();
  const changed = new Set<string>();
  let removes = false;
  function subtree(i: number) {
    let j = i + 1;
    while (j < parts.length && parts[j].level > parts[i].level) j++;
    return j;
  }
  function place(parent: string, at: unknown) {
    const i = parts.findIndex((p) => p.id === parent);
    if (i < 0) throw Error('目标父章节不存在，不能把章节放进自身或子章节');
    const siblings = parts.flatMap((p, j) => (p.parent === parent ? [j] : []));
    const idx = indexOf(at, siblings.length, siblings.length);
    return siblings[idx] ?? subtree(i);
  }
  for (const op of operations) {
    if (op.revision !== board._disk_revision) throw Error('章节版本已变化，请重新阅读目录和正文');
    const id = String(op.sectionId),
      i = parts.findIndex((p) => p.id === id);
    const item = parts[i];
    if (op.op !== 'insert_section' && !item) throw Error('没有此章节，请按目录中的 ID 操作');
    if (op.op === 'edit_section') {
      const section = outline.byId.get(id);
      if (!section || edited.has(id)) throw Error('同一章节的标题和正文请合并为一次编辑');
      if (!section.level && op.title !== undefined) throw Error('文档前言没有独立标题');
      if (op.body !== undefined && typeof op.body !== 'string') throw Error('正文必须为 Markdown 字符串');
      const title = op.title === undefined ? item.title : heading(op.title);
      const oldBody = sectionBody(source, section);
      const body = op.body === undefined ? oldBody : spacedBody(op.body, oldBody);
      const patch = editSection(source, outline, section, title, body);
      if (!patch) throw Error('本节内容没有变化');
      item.raw = patch.replacement;
      item.title = title;
      edited.add(id);
      changed.add(id);
      changes.push('改写 ' + (section.title || '前言') + (section.title !== title ? ' → ' + title : ''));
    } else if (op.op === 'insert_section') {
      const parent = String(op.parentId);
      const at = place(parent, op.index);
      const up = parts.find((p) => p.id === parent)!;
      const title = heading(op.title);
      if (op.body !== undefined && typeof op.body !== 'string') throw Error('正文必须为 Markdown 字符串');
      // A document may skip heading levels. Match the next sibling so it stays a sibling.
      const neighbor = parts[at]?.parent === parent ? parts[at] : parts.find((p) => p.parent === parent);
      const level = neighbor?.level ?? up.level + 1;
      const example = outline.byId.get(neighbor?.id ?? parent);
      const sample = example && example.level ? sectionBody(source, example) : '';
      const body = spacedBody(op.body ?? '', sample).replaceAll('\n', eol);
      parts.splice(at, 0, {
        id: 'added-' + changes.length,
        parent,
        level,
        title,
        raw: '#'.repeat(level) + ' ' + title + eol + body,
      });
      changes.push('新增 ' + title);
    } else if (op.op === 'move_section') {
      if (id === DOCUMENT_ROOT) throw Error('不能移动文档前言');
      const moved = parts.splice(i, subtree(i) - i);
      const at = place(item.parent!, op.index);
      if (op.index === undefined) throw Error('请指定同级目标位置 index');
      parts.splice(at, 0, ...moved);
      changes.push('移动 ' + item.title + ' 及其子节至同级第 ' + (Number(op.index) + 1) + ' 位');
    } else if (op.op === 'remove_section') {
      if (id === DOCUMENT_ROOT) throw Error('不能删除文档前言');
      const count = subtree(i) - i;
      if (count > 1 && op.includeChildren !== true) throw Error('移除包含子节的章节需要明确 includeChildren');
      parts.splice(i, count);
      removes = true;
      changes.push('移除 ' + item.title + ' 等 ' + count + ' 节');
    } else throw Error('未知章节操作');
  }
  let next = source.slice(0, outline.sections[0].start);
  let last = '';
  for (const part of parts) {
    if (last && !/[\r\n]$/.test(last)) next += eol;
    if (last && !/^ {0,3}#/.test(part.raw) && !/\n[ \t]*\n$/.test(editorText(next.slice(-8)))) next += eol;
    next += part.raw;
    last = part.raw;
  }
  if (next === source) throw Error('没有需要写入的改动');
  const after = parseDocumentOutline(next);
  const ids: Record<string, string> = {};
  if (after.sections.length !== parts.length)
    throw Error('章节数量不一致，请使用新增章节操作并核对代码或公式的结束标志');
  for (const [i, part] of parts.entries()) {
    const section = after.sections[i];
    if (
      section.level !== part.level ||
      section.title !== part.title ||
      section.parent !== (part.parent ? ids[part.parent] : undefined)
    )
      throw Error('操作会改变其他标题或上下级关系，请检查标题、公式和代码块');
    ids[part.id] = section.id;
  }
  for (const key of Object.keys(ids)) if (key.startsWith('added-')) delete ids[key];
  return {
    operation: {
      op: 'replace_sections',
      board: { projectId: board.projectId, boardId: board.id },
      revision: board._disk_revision,
      ...changedLines(source, next),
      summary: changes.join('、'),
      removes,
    },
    projection: { ids, changed: [...changed] },
  };
}
