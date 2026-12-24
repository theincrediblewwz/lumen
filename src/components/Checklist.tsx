import { useRef, useState, type ReactNode } from 'react';
import { useSelectionHighlight } from './SelectionHighlight';
import { cellTextMark } from './Ink';
import { updateChecklistMarks } from '../canvas/checklistMarks';
import { Ellipsis } from 'lucide-react';
import { ContextMenu, type ContextMenuState, type MenuItem } from './ContextMenu';
import { cellEdge, listWidth } from '../canvas/checklistSizing';
import type { BoardNode } from '../api';
import './checklist.css';
export { listWidth } from '../canvas/checklistSizing';

export const skins = ['薄荷清单', '研究表格', '时间色带', '双栏看板'];
type Cell = { text: string; image?: string; hot?: boolean };
type Row = { id: string; done: boolean; cells: Cell[]; height?: number };
export type ListData = { headers: string[]; widths: number[]; rows: Row[] };
const row = (n: number): Row => ({
  id: crypto.randomUUID(),
  done: false,
  cells: Array.from({ length: n }, () => ({ text: '' })),
});
export const blankList = (): ListData => ({
  headers: ['时间', '事项', '备注'],
  widths: [88, 186, 122],
  rows: [row(3), row(3), row(3)],
});
export function fitImage(w: number, h: number) {
  const k = Math.min(1, 440 / w, 360 / h);
  return [Math.ceil(w * k) + 20, Math.ceil(h * k) + 36];
}
async function thumbnail(file: File) {
  const img = new Image(),
    url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas'),
      k = Math.min(1, 1100 / Math.max(img.width, img.height));
    c.width = Math.max(1, img.width * k);
    c.height = Math.max(1, img.height * k);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return { image: c.toDataURL('image/jpeg', 0.85), size: fitImage(img.width, img.height) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
export type Update = (id: string, change: (node: BoardNode) => Partial<BoardNode>) => void;

type Target = { column: number; rowId?: string };
const stop = (e: React.SyntheticEvent) => e.stopPropagation();
const controls = { onPointerDown: stop, onClick: stop, onDoubleClick: stop, onPaste: stop };

export function Checklist({
  node,
  title,
  update,
  marking,
  onResize,
  onTool,
}: {
  node: BoardNode;
  title: ReactNode;
  update?: Update;
  marking?: boolean;
  onTool?: (id: string, tool: 'ink' | 'appearance') => void;
  onResize: (e: React.PointerEvent, direction: string) => void;
}) {
  const data = node.checklist!,
    skin = node.appearance?.listStyle ?? 0;
  const editable = !!update && !marking;
  const [active, setActive] = useState<Target>();
  const [menu, setMenu] = useState<Omit<ContextMenuState, 'items'>>();
  const [error, warn] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const highlight = useSelectionHighlight();
  function onSelectText(
    e: React.MouseEvent<HTMLTextAreaElement> | React.KeyboardEvent<HTMLTextAreaElement>,
    rowId: string,
    column: number,
  ) {
    if (!editable) return;
    const field = e.currentTarget;
    const bounds = field.getBoundingClientRect();
    const position =
      'clientX' in e ? e : { clientX: bounds.left + bounds.width / 2, clientY: bounds.top, button: 0 };
    highlight.onMouseSelection(position, () => {
      if (!field.isConnected || document.activeElement !== field) return;
      const { selectionStart: start, selectionEnd: end, value } = field;
      const text = value.slice(start, end);
      return {
        field,
        text,
        mark: (color, wide) => {
          if (field.value !== value) return;
          const mark = cellTextMark(field, { rowId, column }, start, text, color, wide);
          if (!mark) return;
          update?.(node.id, (n) => {
            if (n.checklist?.rows.find((r) => r.id === rowId)?.cells[column]?.text !== value) return {};
            const marks = n.marks ?? [];
            const existing = marks.find(
              (m) =>
                m.cell?.rowId === rowId &&
                m.cell.column === column &&
                m.offset === start &&
                m.quote === text &&
                m.wide === wide,
            );
            return {
              marks: existing ? marks.map((m) => (m === existing ? { ...m, color } : m)) : [...marks, mark],
            };
          });
          field.setSelectionRange(end, end);
        },
      };
    });
  }

  const edit = (fn: (d: ListData) => void, removedColumn?: number) =>
    update?.(node.id, (n) => {
      if (!n.checklist) return {};
      const d = {
        headers: [...n.checklist.headers],
        widths: [...n.checklist.widths],
        rows: n.checklist.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c })) })),
      };
      fn(d);
      const style = n.appearance?.listStyle;
      const delta = listWidth(d, style) - listWidth(n.checklist, style);
      const changedStructure =
        d.rows.length !== n.checklist.rows.length || d.headers.length !== n.checklist.headers.length;
      const marks = n.marks?.some((m) => m.cell)
        ? updateChecklistMarks(n.marks, n.checklist, d, removedColumn)
        : n.marks;
      return { checklist: d, marks, w: Math.max(214, n.w + delta), h: changedStructure ? undefined : n.h };
    });

  const j = active?.column ?? -1;
  const current = data.rows.find((r) => r.id === active?.rowId);
  const cell = current?.cells[j];
  const change = (fn: (c: Cell, r: Row, d: ListData) => void) =>
    edit((d) => {
      const r = d.rows.find((r) => r.id === active?.rowId);
      if (r?.cells[j]) fn(r.cells[j], r, d);
    });
  function context(e: React.MouseEvent, target: Target) {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    setActive(target);
    setMenu({ x: e.clientX, y: e.clientY });
  }
  function actions(): MenuItem[] {
    const name = (i: number) => {
      const label = data.headers[i].trim();
      const position = '第 ' + (i + 1) + ' 列';
      if (!label) return position;
      return data.headers.filter((h) => h.trim() === label).length > 1 ? label + ' · ' + position : label;
    };
    const removeColumn = (i: number): Extract<MenuItem, { type: 'item' }> => ({
      type: 'item',
      label: '删除「' + name(i) + '」列',
      danger: true,
      disabled: data.headers.length <= 1,
      onClick: () => {
        edit((d) => {
          if (d.headers.length <= 1) return;
          d.headers.splice(i, 1);
          d.widths.splice(i, 1);
          d.rows.forEach((r) => {
            const [removed] = r.cells.splice(i, 1);
            if (removed?.image && !r.cells.some((c) => c.image)) delete r.height;
          });
        }, i);
        setActive(undefined);
      },
    });
    const items: MenuItem[] = [
      { type: 'item', label: '添加行', onClick: () => edit((d) => d.rows.push(row(d.headers.length))) },
      {
        type: 'item',
        label: '添加列',
        onClick: () =>
          edit((d) => {
            d.headers.push('新列');
            d.widths.push(128);
            d.rows.forEach((r) => r.cells.push({ text: '' }));
          }),
      },
      { type: 'separator' },
    ];
    if (onTool) {
      items.push(
        { type: 'item', label: '节点外观…', onClick: () => onTool(node.id, 'appearance') },
        { type: 'item', label: '划线与批注…', onClick: () => onTool(node.id, 'ink') },
        { type: 'separator' },
      );
    }
    if (current && cell) {
      items.push({
        type: 'item',
        label: cell.image ? '更换图片…' : '插入图片…',
        onClick: () => file.current?.click(),
      });
      if (cell.image)
        items.push({
          type: 'item',
          label: '移除图片',
          onClick: () =>
            change((c, r) => {
              delete c.image;
              if (!r.cells.some((item) => item.image)) delete r.height;
            }),
        });
      items.push({
        type: 'item',
        label: cell.hot ? '取消整格高亮' : '高亮单元格',
        onClick: () => change((c) => (c.hot = !c.hot)),
      });
      if (node.marks?.some((m) => m.cell?.rowId === current.id && m.cell.column === j)) {
        items.push({
          type: 'item',
          label: '清除本格文字标记',
          onClick: () =>
            update?.(node.id, (n) => ({
              marks: n.marks?.filter((m) => m.cell?.rowId !== current.id || m.cell.column !== j),
            })),
        });
      }
      items.push(
        { type: 'separator' },
        {
          type: 'item',
          label: '删除此行',
          danger: true,
          onClick: () => {
            edit((d) => (d.rows = d.rows.filter((r) => r.id !== current.id)));
            setActive(undefined);
          },
        },
      );
    }
    if (data.headers.length === 1) items.push({ type: 'info', text: '清单需保留至少一列' });
    items.push(
      data.headers[j] !== undefined
        ? removeColumn(j)
        : {
            type: 'group',
            label: '删除列',
            disabled: data.headers.length <= 1,
            items: data.headers.map((_, i) => removeColumn(i)),
          },
    );
    return items;
  }

  const done = data.rows.filter((r) => r.done).length;
  const grid = { gridTemplateColumns: '36px ' + data.widths.map((w) => 'minmax(0, ' + w + 'fr)').join(' ') };
  function table(state?: boolean) {
    const rows = data.rows.filter((r) => state === undefined || r.done === state);
    return (
      <div className="cl-lane" data-lane={state ? 1 : 0}>
        {state !== undefined && (
          <div className="cl-caption">
            {state ? '已完成' : '待办'}
            <span>{rows.length}</span>
          </div>
        )}
        <div className="cl-grid cl-head" style={grid}>
          <span />
          {data.headers.map((h, i) => (
            <div className="cl-head-field" key={i} onContextMenu={(e) => context(e, { column: i })}>
              <span aria-hidden="true">{h}</span>
              <input
                aria-label="列名"
                value={h}
                readOnly={!editable}
                onFocus={() => setActive({ column: i })}
                onChange={(e) => edit((d) => (d.headers[i] = e.target.value))}
              />
            </div>
          ))}
        </div>
        {rows.map((r) => (
          <div
            key={r.id}
            data-row={r.id}
            className={'cl-grid cl-row' + (r.done ? ' cl-done' : '')}
            style={{ ...grid, minHeight: r.height }}
          >
            <input
              type="checkbox"
              aria-label="完成事项"
              checked={r.done}
              disabled={!editable}
              onChange={() => edit((d) => (d.rows.find((x) => x.id === r.id)!.done = !r.done))}
            />
            {r.cells.map((c, i) => {
              const target = { rowId: r.id, column: i };
              return (
                <div
                  key={i}
                  className={'cl-cell' + (c.hot ? ' cl-hot' : '')}
                  data-column={i}
                  data-active={(menu && j === i && current?.id === r.id) || undefined}
                  onClick={() => editable && setActive(target)}
                  onContextMenu={(e) => context(e, target)}
                  onPointerMove={(e) => {
                    if (!editable || e.buttons) return;
                    const edge = cellEdge(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
                    e.currentTarget.style.setProperty('--cell-cursor', edge ? edge + '-resize' : 'text');
                  }}
                  onPointerDownCapture={(e) => {
                    if (!editable || e.button !== 0 || e.ctrlKey) return;
                    const dir = cellEdge(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY);
                    if (dir) onResize(e, dir);
                  }}
                >
                  {c.image?.startsWith('data:image/jpeg;base64,') && (
                    <img
                      draggable={false}
                      src={c.image}
                      alt="清单图片"
                      style={{ height: 'max(36px, calc(' + ((r.height ?? 130) - 16) + 'px - 1.4em))' }}
                    />
                  )}
                  <div className="cl-editor">
                    <div className="cl-mirror" style={{ visibility: marking ? 'visible' : 'hidden' }}>
                      {c.text}
                    </div>
                    {!marking && (
                      <textarea
                        rows={1}
                        aria-label={data.headers[i] || '第 ' + (i + 1) + ' 列'}
                        readOnly={!editable}
                        value={c.text}
                        onFocus={() => setActive(target)}
                        onMouseUp={(e) => onSelectText(e, r.id, i)}
                        onKeyUp={(e) => {
                          if (
                            e.nativeEvent.isComposing ||
                            e.currentTarget.selectionStart === e.currentTarget.selectionEnd
                          )
                            return;
                          if (
                            e.shiftKey ||
                            e.key === 'Shift' ||
                            (e.key.toLowerCase() === 'a' && (e.metaKey || e.ctrlKey))
                          )
                            onSelectText(e, r.id, i);
                        }}
                        onChange={(e) =>
                          edit((d) => (d.rows.find((x) => x.id === r.id)!.cells[i].text = e.target.value))
                        }
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    );
  }
  return (
    <section className={'cl-list cl-' + skin} aria-label={skins[skin]}>
      <div className="cl-heading">
        {title}
        <div className="cl-tools" {...controls}>
          <span className="cl-track" aria-hidden="true">
            <span style={{ width: (100 * done) / (data.rows.length || 1) + '%' }} />
          </span>
          <span aria-label={'已完成 ' + done + ' 项，共 ' + data.rows.length + ' 项'}>
            {done} / {data.rows.length}
          </span>
          <button
            type="button"
            title="清单操作"
            aria-label="清单操作"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            disabled={!editable}
            onClick={(e) => {
              const trigger = e.currentTarget;
              const rect = trigger.getBoundingClientRect();
              setMenu(menu ? undefined : { x: rect.left, y: rect.bottom, trigger });
            }}
          >
            <Ellipsis size={18} />
          </button>
          {editable && menu && (
            <ContextMenu state={{ ...menu, items: actions() }} onClose={() => setMenu(undefined)} />
          )}
        </div>
      </div>
      <div className="cl-tables" {...controls}>
        {skin === 3 ? (
          <>
            {table(false)}
            {table(true)}
          </>
        ) : (
          table()
        )}
      </div>
      <input
        hidden
        ref={file}
        type="file"
        accept="image/*"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          e.target.value = '';
          try {
            const { image, size } = await thumbnail(f);
            change((c, r, d) => {
              c.image = image;
              r.height = Math.max(r.height ?? 0, size[1], 80);
              d.widths[j] = Math.max(d.widths[j], size[0]);
            });
            warn('');
          } catch {
            warn('图片读取失败，请换一张图片');
          }
        }}
      />
      {editable && highlight.menu}
      {error}
    </section>
  );
}
