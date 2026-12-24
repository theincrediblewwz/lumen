import type { BoardNode, BoardFile } from '../api';
import { isTaskStyle, readNodeAppearance, TASK_STYLES } from '../canvas/nodeAppearance';

const text = { type: 'string' },
  flag = { type: 'boolean' };
const integer = (minimum = 0, maximum?: number) => ({ type: 'integer', minimum, maximum });
const index = integer(),
  color = { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' };
const array = (items: object, maxItems: number, minItems = 0) => ({ type: 'array', items, minItems, maxItems });
const obj = (properties: Record<string, object>, required: string[]) => ({
  type: 'object',
  properties,
  additionalProperties: false,
  required,
});
const variant = (kind: string, fields: Record<string, object>, required: string[] = []) =>
  obj({ kind: { const: kind }, ...fields }, ['kind', ...required]);
const paint = { color, wide: flag, connectTo: text, label: text };
const row = array(text, 24, 1);
const unit = { type: 'number', minimum: 0, maximum: 1 };

// One vocabulary for board writes and workspace proposals. Native code validates
// the same closed union before touching a board or loading any attachment.
export const nodeChange = {
  oneOf: [
    variant('card', { title: { ...text, maxLength: 600 }, width: { type: 'number' }, height: { type: 'number' } }),
    variant('task', { enabled: flag, done: flag }),
    variant('appearance', {
      fontFamily: { enum: ['inherit', 'system', 'serif', 'sans', 'mono'] },
      fontSize: { oneOf: [{ const: 0 }, integer(12, 48)] },
      backgroundColor: { oneOf: [color, { const: '' }] },
      backgroundEffect: { enum: ['none', 'rim', 'water', 'sand'] },
      listStyle: integer(0, 3),
      taskStyle: { enum: Object.keys(TASK_STYLES) },
      reset: flag,
    }),
    variant('heat_label', { name: { ...text, maxLength: 60 }, color, fontSize: integer(12, 32) }, ['name']),
    variant('create_list', { headers: row, widths: array(integer(48, 1600), 24, 1), rows: array(row, 512), rowKeys: array(text, 512, 1) }),
    variant(
      'row',
      {
        action: { enum: ['insert', 'update', 'remove', 'move'] },
        rowId: text,
        index,
        cells: row,
        height: integer(32, 2000),
        done: flag,
      },
      ['action'],
    ),
    variant(
      'column',
      { action: { enum: ['insert', 'update', 'remove'] }, column: index, name: text, width: integer(48, 1600) },
      ['action', 'column'],
    ),
    variant(
      'cell',
      {
        rowId: text,
        column: index,
        text,
        hot: flag,
        image: obj({ nodeId: text, docIndex: index }, ['nodeId', 'docIndex']),
        clearImage: flag,
      },
      ['rowId', 'column'],
    ),
    variant(
      'annotate',
      {
        ...paint,
        source: { enum: ['title', 'summary', 'document', 'cell'] },
        quote: { ...text, minLength: 1, maxLength: 2048 },
        occurrence: index,
        rowId: text,
        column: index,
        docIndex: index,
      },
      ['quote'],
    ),
    variant('ink_stroke', { ...paint, points: array(array(unit, 2, 2), 512, 2) }, ['points']),
    variant('mark', { ...paint, markId: text, remove: flag }, ['markId']),
  ],
};

export const NODE_INSTRUCTIONS =
  '用 edit_node 的 change.kind 操作节点。新建请先 create_node 再引用批内标识。card 可改标题和尺寸。task 用 done 勾选或取消，enabled=false 转普通记录。create_list 初始化清单，rows 每行按列填齐，已有清单用 row、column、cell 局部改。同批勾选或标注新行时给 create_list 与 rows 一一对应的 rowKeys 如 ["@r1","@r2"]，随后 row、cell、annotate 可用 rowId:"@r2"。已有清单先查真实 rowId。列和下标从 0 起。cell.image 只可引用同板已有 PNG/JPEG 单图附件。annotate 指明原文 quote、来源及必要的行列或文档号，重复处须给 occurrence，wide=true 高亮，false 下划线。connectTo 从标注连向节点，label 为箭头文字，勿重复连线。mark 可凭 markId 修改。ink_stroke 仅用于明确给定的节点内归一化坐标。heat_label 设置热力名称（空名清除）。appearance 设置字体、背景、特效和 listStyle（0 薄荷、1 研究、2 时间、3 双栏）。独立待办可用 appearance.taskStyle（mint 薄荷光环、sky 晴蓝侧光为默认、amber 暖橙微光）。移除或清空仅限用户明确要求。用户取消后停止该操作。';

export function readNodeDetails(n: BoardNode, args: Record<string, unknown>, cap = 16000): string {
  const offset = Number(args.offset ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return 'offset 需要非负整数';
  const l = n.checklist,
    h = n.heatLabel;
  const total = Math.max(l?.rows.length ?? 0, n.marks?.length ?? 0, n.docs.length);
  for (let count = 8; count > 0; count--) {
    const end = offset + count;
    const result = JSON.stringify({
      nodeId: n.id,
      title: n.title,
      check: !!n.check,
      done: !!n.done,
      color: n.color,
      appearance: readNodeAppearance(n.appearance),
      heatLabel: h && { name: h.name, color: h.color, fontSize: h.fontSize },
      documents: n.docs.slice(offset, end).map((d, i) => ({ docIndex: offset + i, title: d.title })),
      checklist: l && {
        headers: l.headers,
        widths: l.widths,
        total: l.rows.length,
        rows: l.rows.slice(offset, end).map(({ id, height, done, cells }) => ({
          id,
          height,
          done,
          cells: cells.map(({ text, hot, image }) => ({ text, hot, hasImage: !!image })),
        })),
      },
      ink: n.marks?.slice(offset, end).map(({ id, color, wide, quote, offset, cell, resource }) => ({
        id,
        color,
        wide,
        quote,
        offset,
        cell: cell && { rowId: cell.rowId, column: cell.column },
        source: cell
          ? 'cell'
          : resource === 'title'
            ? 'title'
            : resource === 'question'
              ? 'summary'
              : resource
                ? 'document'
                : undefined,
        docIndex:
          resource && n.docs.some((d) => d.path === resource)
            ? n.docs.findIndex((d) => d.path === resource)
            : undefined,
      })),
      nextOffset: end < total ? end : null,
    });
    if (result.length <= cap) return result;
  }
  return '当前单项内容超出本轮资料预算，未返回正文，请勿猜测。';
}

const names: Record<string, string> = {
  card: '卡片',
  task: '待办',
  appearance: '外观',
  heat_label: '热力名称',
  create_list: '创建清单',
  row: '行',
  column: '列',
  cell: '单元格',
  annotate: '文字标注',
  mark: '批注',
  ink_stroke: '手绘笔迹',
};
const actions: Record<string, string> = { insert: '新增', update: '修改', remove: '删除', move: '移动' };
export function describeNodeEdits(board: BoardFile, operations: Record<string, unknown>[]): string {
  const edits: string[] = [];
  for (const op of operations) {
    if (op.type !== 'edit_node') continue;
    const node = board.nodes.find((n) => n.id === op.nodeId);
    if (!node) continue;
    const c = op.change as Record<string, unknown>;
    const kind = String(c.kind);
    const action =
      c.remove || c.enabled === false || (c.name === '' && kind === 'heat_label')
        ? '移除'
        : (actions[String(c.action)] ?? '');
    const r = node.checklist?.rows.findIndex((r) => r.id === c.rowId) ?? -1;
    const column = typeof c.column === 'number' ? c.column : undefined;
    const value =
      c.title ?? c.quote ?? c.text ?? c.name ?? (Array.isArray(c.cells) ? c.cells.join(' · ') : undefined);
    const target = board.nodes.find((n) => n.id === c.connectTo);
    edits.push(
      '「' +
        node.title.slice(0, 28) +
        '」' +
        action +
        (names[kind] ?? '节点') +
        (r >= 0 ? ' 第 ' + (r + 1) + ' 行' : '') +
        (column !== undefined ? ' 第 ' + (column + 1) + ' 列' : '') +
        (typeof c.done === 'boolean' ? (c.done ? ' · 已完成' : ' · 待完成') : '') +
        (value !== undefined ? ' · ' + String(value).slice(0, 90) : '') +
        (c.clearImage ? ' · 删除图片' : c.image ? ' · 置入图片' : '') +
        (c.width ? ' · 宽 ' + Number(c.width) : '') +
        (c.height ? ' · 高 ' + Number(c.height) : '') +
        (c.fontSize ? ' · ' + Number(c.fontSize) + ' px' : '') +
        (c.backgroundColor ? ' · 背景 ' + String(c.backgroundColor) : '') +
        (c.fontFamily ? ' · ' + String(c.fontFamily) : '') +
        (c.backgroundEffect ? ' · ' + String(c.backgroundEffect) : '') +
        (isTaskStyle(c.taskStyle) ? ' · ' + TASK_STYLES[c.taskStyle] : '') +
        (typeof c.listStyle === 'number'
          ? ' · ' + ['薄荷清单', '研究表格', '时间色带', '双栏看板'][c.listStyle]
          : '') +
        (typeof c.index === 'number' ? ' · 第 ' + (c.index + 1) + ' 行' : '') +
        (Array.isArray(c.rows) ? ' · ' + c.rows.length + ' 行' : '') +
        (c.reset ? ' · 恢复默认' : '') +
        (c.color ? ' · ' + String(c.color) : '') +
        (c.wide === true ? ' · 高亮' : c.wide === false ? ' · 下划线' : '') +
        (c.connectTo ? ' → ' + (target?.title.slice(0, 25) ?? '新节点') : ''),
    );
  }
  return edits.map((s) => s.replace(/[\r\n]+/g, ' ')).join('\n');
}
