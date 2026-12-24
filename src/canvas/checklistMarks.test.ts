import { expect, it } from 'vitest';
import { applyInk, updateChecklistMarks } from './checklistMarks';
import type { Mark } from '../components/Ink';

const mark: Mark = {
  id: 'mark',
  cell: { rowId: 'b', column: 1 },
  points: [
    [
      [0.1, 0.2],
      [0.2, 0.2],
    ],
  ],
  color: '#ffc229',
  wide: true,
  quote: '目标',
  offset: 3,
};
const makeList = (text: string) => ({
  headers: ['时间', '任务'],
  widths: [100, 150],
  rows: ['a', 'b'].map((id) => ({ id, done: false, cells: [{ text: '上午' }, { text }] })),
});
const before = makeList('目标和目标');
it('keeps the second occurrence in its own cell across edits, including line breaks', () => {
  expect(updateChecklistMarks([mark], before, makeList('新增\n目标和目标'))[0]).toMatchObject({
    offset: 6,
    quote: '目标',
  });
  expect(updateChecklistMarks([mark], before, makeList('目标和目\n标'))[0]).toMatchObject({
    offset: 3,
    quote: '目\n标',
  });
  expect(updateChecklistMarks([mark], before, makeList('目标和目'))[0]).toMatchObject({
    offset: 3,
    quote: '目',
  });
  expect(updateChecklistMarks([mark], before, makeList('目标和'))).toEqual([]);
  expect(updateChecklistMarks([mark], before, makeList('目标和新文'))).toEqual([]);
  expect(mark.offset).toBe(3);
});
it('shifts surviving columns and drops only deleted cell annotations', () => {
  const after = makeList('目标和目标');
  after.rows.forEach((r) => r.cells.shift());
  const sketch = { ...mark, cell: undefined, quote: undefined, offset: undefined };
  expect(updateChecklistMarks([sketch, mark], before, after, 0)).toEqual([
    sketch,
    { ...mark, cell: { rowId: 'b', column: 0 } },
  ]);
  expect(updateChecklistMarks([sketch, mark], before, after, 1)).toEqual([sketch]);
  const remaining = { ...before, rows: before.rows.slice(0, 1) };
  expect(updateChecklistMarks([sketch, mark], before, remaining)).toEqual([sketch]);
});

it('restyles an existing cell quote across pens without breaking a linked edge', () => {
  const next = { ...mark, id: 'new', wide: false, color: '#82FF6B' };
  expect(applyInk([mark], next, before)).toEqual([{ ...next, id: mark.id }]);
  expect(applyInk([mark], { ...next, offset: 0 }, before)).toHaveLength(2);
  expect(applyInk([mark], next, makeList('changed'))).toEqual([mark]);
});
