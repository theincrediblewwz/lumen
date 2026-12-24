import { expect, it } from 'vitest';
import type { BoardFile } from '../api';
import { nodeChange, describeNodeEdits } from './nodeTools';
import { boardTools, executeTool, WRITE_TOOL } from './tools';
import { workspaceTools } from './workspaceTools';

const board: BoardFile = {
  version: 1,
  id: 'b',
  name: '验收',
  projectId: 'p',
  created_at: '',
  updated_at: '',
  viewport: { x: 0, y: 0, zoom: 1 },
  edges: [],
  nodes: [
    {
      id: 'n',
      title: '活动',
      x: 0,
      y: 0,
      w: 230,
      created_at: '',
      updated_at: '',
      docs: [{ path: 'private.md', title: '参考' }],
      checklist: {
        headers: ['事项'],
        widths: [120],
        rows: Array.from({ length: 9 }, (_, i) => ({
          id: 'r' + i,
          done: false,
          cells: [{ text: '买花' + i, hot: true, image: 'private image' }],
        })),
      },
      marks: [
        { id: 'm', wide: true, resource: 'private.md', quote: '提前', offset: 2, color: '#cc00ee', points: [] },
      ],
      heatLabel: { name: '下周', color: '#00cc11', fontSize: 14 },
    },
  ],
};
const ctx = { board, readDoc: async () => '' };

it('两种入口提供同样的闭合写入参数，并尊重资料分享', async () => {
  for (const tool of [WRITE_TOOL, workspaceTools(true)[1]])
    expect(JSON.stringify(tool)).toContain(JSON.stringify(nodeChange));
  expect(JSON.stringify(boardTools(5700, true, true))).toContain('annotate(');
  expect(JSON.stringify(boardTools(5700, true, false))).not.toContain('edit_node');
  expect(JSON.stringify(workspaceTools(false)[0])).not.toContain('node_details');
  expect(JSON.stringify(workspaceTools(true)[0])).toContain('node_details');
  for (const denied of [{ shareBoard: false }, { allowBoard: () => false }]) {
    expect(await executeTool('read_node_details', { nodeId: 'n' }, { ...ctx, ...denied })).toContain('没有分享');
  }
});

it('分页只给模型行 ID、标记与图片状态，隐藏路径及图片字节', async () => {
  const text = await executeTool('read_node_details', { nodeId: 'n' }, ctx);
  expect(text).not.toContain('private');
  const result = JSON.parse(text);
  expect(result.nextOffset).toBe(8);
  expect(result.ink[0]).toMatchObject({ id: 'm', quote: '提前', docIndex: 0 });
  expect(result.checklist.rows[0]).toMatchObject({
    id: 'r0',
    cells: [{ hot: true, hasImage: true, text: '买花0' }],
  });
  const last = JSON.parse(await executeTool('read_node_details', { nodeId: 'n', offset: 8 }, ctx));
  expect(last.checklist.rows[0].id).toBe('r8');
  expect(last.nextOffset).toBeNull();
});

it('能按备注、批注和热力名称交叉查找清单', async () => {
  const text = await executeTool('search_board', { keywords: ['买花', '提前', '下周'], mode: 'all' }, ctx);
  expect(JSON.parse(text).total).toBe(1);
  expect(text).not.toContain('private');
});

it('区分已有节点与新节点，并列出受影响的行、列和删除动作', () => {
  const op = {
    type: 'edit_node',
    nodeId: 'n',
    change: { kind: 'cell', rowId: 'r2', column: 0, clearImage: true },
  };
  expect(describeNodeEdits(board, [{ ...op, nodeId: 'new' }])).toEqual('');
  expect(describeNodeEdits(board, [op])).toMatch(/活动.*第 3 行.*第 1 列.*删除图片/);
});

it('两个 AI 入口使用相同的待办样式，并在确认时展示样式名称', () => {
  const appearance = nodeChange.oneOf.find(v => (v.properties.kind as { const: string }).const === 'appearance');
  expect(appearance?.properties.taskStyle).toEqual({ enum: ['mint', 'sky', 'amber'] });
  const edit = { type: 'edit_node', nodeId: 'n', change: { kind: 'appearance', taskStyle: 'amber' } };
  expect(describeNodeEdits(board, [edit])).toContain('暖橙微光');
});
