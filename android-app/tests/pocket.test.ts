import assert from 'node:assert/strict';
import test from 'node:test';
import { changes, accepted, batch, type Book } from '../data/pocket';
test('offline new boards, rename and item deltas follow the last successful device receipt', () => {
  const initial: Book = {
    ack: {},
    boards: [
      { id: 'a', rev: 1, title: '记录', items: [] },
      {
        id: 'b',
        rev: 1,
        title: '阅读',
        items: [{ id: 'c', rev: 1, text: '题目', check: false, done: false, x: 0, y: 0 }],
      },
    ],
  };
  const sent = changes(initial, 'pc');
  assert.equal(sent.length, 2);
  const after = accepted(initial, 'pc', sent);
  assert.equal(changes(after, 'pc').length, 0);
  assert.equal(changes(after, 'newPC').length, 2);
  after.boards[0].title = '新名称';
  after.boards[0].rev++;
  after.boards[1].items[0].rev++;
  assert.deepEqual(
    changes(after, 'pc').map((b) => b.items.length),
    [0, 1],
  );
});
test('sync in batches without acknowledging unsent boards', () => {
  const book: Book = {
    boards: Array.from({ length: 300 }, (_, i) => ({ id: String(i), title: '白板', items: [], rev: 1 })),
    ack: {},
  };
  const first = batch(changes(book, 'pc'));
  assert.equal(first.length, 256);
  assert.equal(changes(accepted(book, 'pc', first), 'pc').length, 44);
});
