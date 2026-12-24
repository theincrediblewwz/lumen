import type { ListData } from '../components/Checklist';
import type { Mark } from '../components/Ink';

export type CellAnchor = { rowId: string; column: number };

// Map a marked interval over one edit. Unchanged text on either side retains
// its formatting. Replacing the entire quote removes the old annotation.
function shiftQuote(mark: Mark, before: string, after: string): Mark | undefined {
  if (before === after || !mark.quote || mark.offset === undefined) return mark;
  let left = 0;
  while (left < before.length && before[left] === after[left]) left++;
  let right = before.length;
  const delta = after.length - before.length;
  while (right > left && right + delta > left && before[right - 1] === after[right + delta - 1]) right--;
  const start = mark.offset,
    end = start + mark.quote.length;
  if (end <= left) return mark;
  if (start >= right) return { ...mark, offset: start + delta };
  if (start >= left && end <= right) return;
  const offset = start < left ? start : right + delta;
  const quote = after.slice(offset, end > right ? end + delta : left);
  if (quote.trim()) return { ...mark, offset, quote };
}

export function updateChecklistMarks(
  marks: Mark[],
  before: ListData,
  after: ListData,
  removedColumn?: number,
) {
  const oldRows = new Map(before.rows.map((row) => [row.id, row]));
  const newRows = new Map(after.rows.map((row) => [row.id, row]));
  const result: Mark[] = [];
  for (const m of marks) {
    if (!m.cell) {
      result.push(m);
      continue;
    }
    const { rowId, column } = m.cell;
    if (column === removedColumn) continue;
    const nextColumn = removedColumn !== undefined && column > removedColumn ? column - 1 : column;
    const a = oldRows.get(rowId)?.cells[column],
      b = newRows.get(rowId)?.cells[nextColumn];
    if (!a || !b) continue;
    const moved = shiftQuote(m, a.text, b.text);
    if (moved) result.push(column === nextColumn ? moved : { ...moved, cell: { rowId, column: nextColumn } });
  }
  return result;
}
