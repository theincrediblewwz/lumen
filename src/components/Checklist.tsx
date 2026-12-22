import { useRef, useState } from 'react';
import type { BoardNode } from '../api';
import './checklist.css';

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
export function listWidth(data: ListData, skin = 0) {
  return (data.widths.reduce((a, b) => a + b, 0) + 64) * (skin === 3 ? 2 : 1) + 48;
}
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
export function Checklist({
  node,
  update,
  marking,
}: {
  marking?: boolean;
  node: BoardNode;
  update?: Update;
}) {
  const data = node.checklist!,
    skin = node.appearance?.listStyle ?? 0;
  const [active, set] = useState<[string, number]>();
  const [error, warn] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const edit = (fn: (d: ListData) => void) =>
    update?.(node.id, (n) => {
      if (!n.checklist) return {};
      const d = {
        headers: [...n.checklist.headers],
        widths: [...n.checklist.widths],
        rows: n.checklist.rows.map((r) => ({ ...r, cells: r.cells.map((c) => ({ ...c })) })),
      };
      fn(d);
      return {
        checklist: d,
        w:
          Math.max(0, n.w - listWidth(n.checklist, n.appearance?.listStyle)) +
          listWidth(d, n.appearance?.listStyle),
      };
    });
  const [id, j] = active ?? ['', 0],
    current = data.rows.find((r) => r.id === id),
    cell = current?.cells[j];
  const change = (fn: (c: Cell, r: Row, d: ListData) => void) =>
    edit((d) => {
      const r = d.rows.find((r) => r.id === id);
      if (r?.cells[j]) fn(r.cells[j], r, d);
    });
  const done = data.rows.filter((r) => r.done).length;
  const grid = { gridTemplateColumns: '26px ' + data.widths.map((w) => w + 'px').join(' ') + ' 26px' };
  function table(state?: boolean) {
    return (
      <div style={{ flex: 1, minWidth: 0 }}>
        {state !== undefined && <b>{state ? '已完成' : '待办'}</b>}
        <div className="cl-grid cl-head" style={grid}>
          <span />
          {data.headers.map((h, i) => (
            <input
              key={i}
              aria-label="列名"
              value={h}
              onChange={(e) => edit((d) => (d.headers[i] = e.target.value))}
            />
          ))}
        </div>
        {data.rows
          .filter((r) => state === undefined || r.done === state)
          .map((r) => (
            <div className={'cl-grid ' + (r.done ? 'cl-done' : '')} key={r.id} style={grid}>
              <input
                type="checkbox"
                aria-label="完成事项"
                checked={r.done}
                onChange={() =>
                  edit((d) => {
                    d.rows.find((x) => x.id === r.id)!.done = !r.done;
                  })
                }
              />
              {r.cells.map((c, i) => (
                <div
                  key={i}
                  className={'cl-cell ' + (c.hot ? 'cl-hot' : '')}
                  style={{ minHeight: r.height }}
                  onClick={() => !marking && set([r.id, i])}
                >
                  {c.image?.startsWith('data:image/jpeg;base64,') && (
                    <img
                      draggable={false}
                      src={c.image}
                      alt="清单图片"
                      style={{ height: (r.height ?? 130) - 32 }}
                    />
                  )}
                  <div style={{ display: 'grid' }}>
                    <div
                      className="cl-mirror"
                      style={{
                        padding: 5,
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                        lineHeight: 1.45,
                        visibility: marking ? 'visible' : 'hidden',
                      }}
                    >
                      {c.text}
                    </div>
                    {!marking && (
                      <textarea
                        rows={Math.max(
                          1,
                          c.text
                            .split('\n')
                            .reduce(
                              (a, s) => a + Math.max(1, Math.ceil((s.length * 16) / (data.widths[i] - 14))),
                              0,
                            ),
                        )}
                        placeholder={data.headers[i]}
                        aria-label={data.headers[i]}
                        value={c.text}
                        onFocus={() => set([r.id, i])}
                        onChange={(e) =>
                          edit((d) => (d.rows.find((x) => x.id === r.id)!.cells[i].text = e.target.value))
                        }
                      />
                    )}
                  </div>
                </div>
              ))}
              <button
                title="删除此行"
                onClick={() => {
                  edit((d) => (d.rows = d.rows.filter((x) => x.id !== r.id)));
                  set(undefined);
                }}
              >
                ×
              </button>
            </div>
          ))}
      </div>
    );
  }
  return (
    <section
      className={'cl-list cl-' + skin}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
    >
      <div className="cl-tools">
        <b>{skins[skin]}</b>
        <progress max={data.rows.length || 1} value={done} />
        {done} / {data.rows.length}
        <button onClick={() => edit((d) => d.rows.push(row(d.headers.length)))}>＋ 行</button>
        <button
          onClick={() =>
            edit((d) => {
              d.headers.push('新列');
              d.widths.push(128);
              d.rows.forEach((r) => r.cells.push({ text: '' }));
            })
          }
        >
          ＋ 列
        </button>
      </div>
      {!marking && cell && (
        <div className="cl-tools">
          <button onClick={() => file.current?.click()}>{cell.image ? '换图' : '插图'}</button>
          {cell.image && <button onClick={() => change((c) => delete c.image)}>移除图片</button>}
          <button onClick={() => change((c) => (c.hot = !c.hot))}>{cell.hot ? '取消高亮' : '高亮'}</button>
          <label>
            列宽
            <input
              type="range"
              min="70"
              max="640"
              value={data.widths[j]}
              onChange={(e) => change((_, __, d) => (d.widths[j] = +e.target.value))}
            />
          </label>
          <label>
            行高
            <input
              type="range"
              min="54"
              max="620"
              value={current?.height ?? 54}
              onChange={(e) => change((_, r) => (r.height = +e.target.value))}
            />
          </label>
          <button onClick={() => set(undefined)}>完成</button>
        </div>
      )}
      <div style={{ display: 'flex', gap: 10 }}>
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
      {error}
    </section>
  );
}
