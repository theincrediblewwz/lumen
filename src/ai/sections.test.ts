import { describe, expect, it, vi } from 'vitest';
import { bindCurrent, currentTools, workspaceApi, workspaceTools } from './workspaceTools';
import { compileSections, readSections } from './sections';
import { parseDocumentOutline } from '../documents/structure';
import { moveSectionViews, undoSectionViews } from './sectionViews';
import { boardTools } from './tools';
import { requestInputTokens } from './provider';
import { CONVERSATION_TOOLS } from './conversationTools';
import type { BoardFile } from '../api';

const b = { projectId: 'p', boardId: 'b' };
const revision = 'version1';
const make = (original: string): BoardFile => ({
  version: 1,
  name: '样本',
  created_at: '',
  updated_at: '',
  projectId: b.projectId,
  id: b.boardId,
  nodes: [],
  edges: [],
  viewport: { zoom: 1, x: 0, y: 0 },
  _disk_revision: revision,
  markdownDocument: { version: 1, fileName: '样本.md', original },
});
const raw =
  '\uFEFF---\r\ntitle: 稿件\r\n---\r\n# 研究\r\n引言\r\n## 甲\r\n思路\r\n' +
  '#'.repeat(30) +
  ' 细节\r\n$x^2$\r\n```md\r\n## 伪标题\r\n```\r\n## 甲\r\n第二节';
const board = make(raw);
const [root, first, a, deep, second] = parseDocumentOutline(raw).sections;
function apply(source: string, ops: Record<string, unknown>[]) {
  const { operation, projection } = compileSections(make(source), ops);
  const bytes = new TextEncoder().encode(source);
  const before = bytes.slice(0, operation.start),
    after = bytes.slice(operation.end);
  return {
    projection,
    value: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      new Uint8Array([...before, ...new TextEncoder().encode(operation.replacement), ...after]),
    ),
  };
}
describe('文档白板 AI 章节', () => {
  it('替换与插入沿用章节空行，保留行内硬换行和用户额外空行', () => {
    const source = '\uFEFF# 夜间\r\n\r\n## 记录\r\n\r\n原文\r\n\r\n# 日间\r\n';
    const [, parent, section] = parseDocumentOutline(source).sections;
    const { value } = apply(source, [
      { op: 'edit_section', revision, sectionId: section.id, body: '声纹  \n记录' },
      { op: 'insert_section', revision, parentId: parent.id, body: '\n结伴。\n\n\n', title: '回程' },
    ]);
    expect(value).toBe(source.replace('原文\r\n\r\n', '声纹  \r\n记录\r\n\r\n## 回程\r\n\r\n结伴。\r\n\r\n\r\n'));
  });

  it('按层列目录，只读本节正文，排除代码块标题，支持深层和分页', () => {
    const directory = readSections(board, { kind: 'sections' });
    expect(directory.rows?.map((s) => s.level)).toEqual([0, 1, 2, 30, 2]);
    expect(readSections(board, { kind: 'section', sectionId: a.id }).body).toEqual('思路\r\n');
    const page = readSections(board, { kind: 'section', sectionId: deep.id }, 3);
    expect(page.body).toBe('$x^');
    expect(page.nextOffset).toBe(3);
    expect(JSON.stringify(directory)).not.toContain('第二节');
  });
  it('同批改写和移动重名节，连同 30 级子节，保留 BOM、CRLF、前言和公式', () => {
    const { value, projection } = apply(raw, [
      { op: 'edit_section', revision, sectionId: a.id, title: '修改', body: '第一行\n\n第二行' },
      { op: 'move_section', revision, sectionId: a.id, index: 1 },
    ]);
    expect(value).toEqual(
      raw.slice(0, a.start) +
        '## 甲\r\n第二节\r\n## 修改\r\n第一行\r\n\r\n第二行\r\n' +
        raw.slice(deep.start, deep.end),
    );
    const next = parseDocumentOutline(value);
    expect(next.byId.get(projection.ids[deep.id])?.parent).toBe(projection.ids[a.id]);
    expect(next.byId.get(projection.ids[second.id])?.title).toBe('甲');
    expect(next.byId.get(projection.ids[second.id])?.start).toBe(a.start);
  });
  it('新增和删除章节，保留相邻结构，不允许意外删除子节或越级插入', () => {
    expect(() => apply(raw, [{ op: 'remove_section', revision, sectionId: a.id }])).toThrow(/子节/);
    expect(() => apply(raw, [{ op: 'remove_section', revision, sectionId: root.id }])).toThrow();
    expect(() => apply(raw, [{ op: 'edit_section', revision: 'old', sectionId: a.id, body: 'x' }])).toThrow(/版本/);
    expect(() => apply(raw, [{ op: 'edit_section', revision, sectionId: a.id, body: '## 不应覆盖\n文字' }])).toThrow();
    expect(() =>
      apply(raw, [{ op: 'insert_section', revision, parentId: first.id, index: 0, title: '新节', body: '```' }]),
    ).toThrow();
    const update = apply(raw, [
      { op: 'remove_section', revision, sectionId: a.id, includeChildren: true },
      { op: 'insert_section', revision, parentId: first.id, index: 0, title: '新节', body: '要点' },
    ]);
    expect(update.value).toBe(raw.slice(0, a.start) + '## 新节\r\n要点\r\n' + raw.slice(second.start));
  });
  it('换行敏感的 Setext 和没有小节的普通原稿可以局部编辑', () => {
    const src = '概要\n===\n旧正文\n\n其他\n---\n保留';
    expect(
      apply(src, [{ op: 'edit_section', revision, sectionId: 'section-0', title: '题目', body: '新正文' }]).value,
    ).toEqual('题目\n===\n新正文\n\n其他\n---\n保留');
    expect(apply('无标题', [{ op: 'insert_section', revision, parentId: 'document', title: '标题' }]).value).toBe(
      '无标题\n# 标题\n',
    );
  });
  it('插入同级时保留原有跳级层数，分页不切断 emoji', () => {
    const src = '# 标题\n#### 原节\n猫🐾甲';
    const { value } = apply(src, [{ op: 'insert_section', revision, parentId: 'section-0', index: 0, title: '新节' }]);
    expect(value).toBe('# 标题\n#### 新节\n#### 原节\n猫🐾甲');
    const sectionId = parseDocumentOutline(src).sections[2].id;
    expect(readSections(make(src), { kind: 'section', sectionId }, 2)).toMatchObject({ body: '猫', nextOffset: 1 });
    expect(readSections(make(src), { kind: 'section', sectionId, offset: 1 }, 2)).toMatchObject({
      body: '🐾',
      nextOffset: 3,
    });
    expect(() => readSections(make(src), { kind: 'section', sectionId, offset: 2 }, 2)).toThrow(/nextOffset/);
  });
  it('折叠、配色、热力名称和阅读位置跟随改名或移动，撤销恢复被删除节', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      setItem: (k: string, v: string) => storage.set(k, v),
      getItem: (k: string) => storage.get(k),
      removeItem: (k: string) => storage.delete(k),
    });
    try {
      const key = 'lumen.markdown-view.v1:board';
      const old = {
        collapsed: ['a'],
        marks: { a: { color: 'red' }, c: { heatLabel: { name: '细节' } } },
        offsets: { c: { x: 7, y: 2 } },
        bodyHeights: { a: 22 },
        view: { zoom: 0.8, x: 109, y: 23 },
      };
      storage.set(key, JSON.stringify(old));
      moveSectionViews('scope', 'p', [{ key, projection: { ids: { a: 'b' }, changed: ['a'] } }]);
      expect(JSON.parse(storage.get(key)!)).toMatchObject({
        view: old.view,
        marks: { b: { color: 'red' } },
        collapsed: ['b'],
      });
      moveSectionViews('scope', 'q', [{ key, projection: { ids: { b: 'd' }, changed: [] } }]);
      expect(JSON.parse(storage.get(key)!)).toMatchObject({ marks: { d: { color: 'red' } }, collapsed: ['d'] });
      undoSectionViews('scope', 'q');
      expect(JSON.parse(storage.get(key)!)).toMatchObject({ marks: { b: { color: 'red' } }, collapsed: ['b'] });
      undoSectionViews('scope', 'p');
      expect(JSON.parse(storage.get(key)!)).toMatchObject(old);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
describe('当前板方案权限', () => {
  it('固定白板、附件来源和标签目标，排除项目和其他白板', () => {
    const bind = (operation: object) => bindCurrent({ operations: [operation] }, b, false, true);
    expect(bind({ op: 'assign_tags', target: { kind: 'node', nodeId: 'a' } }).operations).toMatchObject([
      { target: { board: b } },
    ]);
    expect(bind({ op: 'copy_branch', nodeId: 'n' }).operations).toMatchObject([{ board: b, sourceBoard: b }]);
    for (const bad of [
      { op: 'remove_board' },
      { op: 'edit_tag' },
      { op: 'assign_tags', target: { kind: 'project' } },
      { op: 'attach_document', sourceBoard: { boardId: 'other' } },
      { op: 'replace_sections' },
      { op: 'remove_node', board: {} },
    ])
      expect(() => bind(bad)).toThrow();
    expect(() => bindCurrent({ query: { kind: 'projects' } }, b, false, false)).toThrow();
    expect(() => bindCurrent({ operations: [{ op: 'remove_node' }] }, b, true, true)).toThrow();
  });
  it('不共享不开放章节查询、跨板复制或底层改写', async () => {
    expect(JSON.stringify(workspaceTools(false))).not.toContain('copy_branch');
    expect(JSON.stringify(workspaceTools(true))).toContain('move_section');
    await expect(workspaceApi.read({ kind: 'section', board: b }, 'scope', false)).rejects.toThrow();
    await expect(
      workspaceApi.prepare({ operations: [{ op: 'replace_sections' }] }, 'scope', {}, true),
    ).rejects.toThrow();
    await expect(workspaceApi.prepare({ operations: [{ op: 'copy_branch' }] }, 'scope', {}, false)).rejects.toThrow();
  });
  it('低预算模型保留读取和写入入口，给消息和回执留空间', () => {
    const defs = boardTools(5700, true, true, [...CONVERSATION_TOOLS, ...currentTools(false, true, 5700)]);
    expect(requestInputTokens([], defs)).toBeLessThan(3500);
    expect(JSON.stringify(currentTools(false, false, 8000))).not.toContain('propose_board_changes');
    expect(JSON.stringify(currentTools(true, true, 8000))).not.toContain('remove_node');
  });
});
