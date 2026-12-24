import type { BoardNode } from '../api';
import type { ListData } from '../components/Checklist';

export function listWidth(data: ListData, skin = 0) {
  const lane = 36 + data.widths.reduce((a, b) => a + b, 0);
  return Math.max(214, 32 + (skin === 3 ? lane * 2 + 12 : lane));
}

// Hit testing is in screen pixels. Only use the outer strip so text remains selectable.
export function cellEdge(
  box: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>,
  x: number,
  y: number,
) {
  const dx = Math.min(x - box.left, box.right - x);
  const dy = Math.min(y - box.top, box.bottom - y);
  const radius = dx < 9 && dy < 9 ? 9 : 5;
  const horizontal = dx <= Math.min(radius, box.width / 4) ? (x - box.left < box.width / 2 ? 'w' : 'e') : '';
  const vertical = dy <= Math.min(radius, box.height / 4) ? (y - box.top < box.height / 2 ? 'n' : 's') : '';
  return vertical + horizontal;
}

export function measureListGrip(card: HTMLElement, handle: Element) {
  const cell = handle.closest<HTMLElement>('.cl-cell');
  const lanes = [...card.querySelectorAll<HTMLElement>('.cl-lane')];
  const widths = [...card.querySelectorAll<HTMLElement>('.cl-lane:first-child .cl-head input')].map(
    (el) => el.offsetWidth,
  );
  if (!widths.length || widths.some((w) => w <= 0)) return;
  return {
    widths,
    column: cell ? Number(cell.dataset.column) : undefined,
    lane: Number(cell?.closest<HTMLElement>('.cl-lane')?.dataset.lane ?? 0),
    rowId: cell?.closest<HTMLElement>('.cl-row')?.dataset.row,
    lanes: lanes.map((lane) =>
      [...lane.querySelectorAll<HTMLElement>('.cl-row')].map((row) => ({
        id: row.dataset.row!,
        height: row.offsetHeight,
        min: Math.max(
          row.querySelector('img') ? 80 : 40,
          ...[...row.querySelectorAll<HTMLElement>('.cl-mirror')].map((el) => el.offsetHeight),
        ),
      })),
    ),
  };
}
export type ListGrip = NonNullable<ReturnType<typeof measureListGrip>>;

// Rebuild from the drag baseline, never from an intermediate frame. Columns are
// shared across both lanes, but the edge under the pointer only moves once.
export function resizeChecklist(
  node: BoardNode,
  grip: ListGrip,
  dir: string,
  dx: number,
  dy: number,
): Partial<BoardNode> {
  const list = node.checklist!;
  const { column, lane, rowId, lanes } = grip;
  const west = dir.includes('w'),
    north = dir.includes('n');
  let { x, y, w } = node;
  let { widths, rows } = list;
  if (west || dir.includes('e')) {
    const base = grip.widths;
    const total = base.reduce((a, b) => a + b, 0);
    const step = (west ? -dx : dx) / (column === undefined ? lanes.length : 1);
    const minimum =
      column === undefined ? Math.max(...base.map((v) => (60 / v - 1) * total)) : 60 - base[column];
    const delta = Math.max((214 - w) / lanes.length, Math.min(0, minimum), step);
    widths = base.map((v, i) =>
      column === undefined ? v * (1 + delta / total) : i === column ? v + delta : v,
    );
    w += delta * lanes.length;
    if (column === undefined) {
      if (west) x -= delta * lanes.length;
    } else {
      x -= delta * (lane + Number(west));
    }
  }
  if (north || dir.includes('s')) {
    const heights = new Map<string, number>();
    let before = 0,
      after = 0;
    for (const group of lanes) {
      const targets = rowId ? group.filter((r) => r.id === rowId) : group;
      if (!targets.length) continue;
      let change = 0;
      for (const r of targets) {
        const height = Math.max(Math.min(r.height, r.min), r.height + (north ? -dy : dy) / targets.length);
        heights.set(r.id, height);
        change += height - r.height;
      }
      const total = targets.reduce((sum, r) => sum + r.height, 0);
      before = Math.max(before, total);
      after = Math.max(after, total + change);
    }
    if (north) y -= after - before;
    rows = list.rows.map((r) => (heights.has(r.id) ? { ...r, height: heights.get(r.id) } : r));
  }
  return { x, y, w, h: undefined, checklist: { ...list, widths, rows } };
}
