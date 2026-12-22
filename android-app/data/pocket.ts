export type Note = {
  id: string;
  text: string;
  check: boolean;
  done: boolean;
  x: number;
  y: number;
  rev: number;
};
export type Sheet = { id: string; title: string; items: Note[]; rev: number };
export type Book = { boards: Sheet[]; ack: Record<string, Record<string, number>> };
export function changes(book: Book, scope: string) {
  const receipts = book.ack[scope] ?? {};
  return book.boards
    .map((b) => ({ ...b, items: b.items.filter((i) => i.rev > (receipts[i.id] ?? 0)) }))
    .filter((b) => b.items.length || b.rev > (receipts[b.id] ?? 0));
}
export function accepted(book: Book, scope: string, sent: Sheet[]): Book {
  const receipts = { ...book.ack[scope] };
  for (const b of sent) {
    receipts[b.id] = b.rev;
    for (const n of b.items) receipts[n.id] = n.rev;
  }
  return { ...book, ack: { ...book.ack, [scope]: receipts } };
}

// Keep the encrypted message below 4 MiB even when each UTF-16 unit takes 3 bytes.
export function batch(boards: Sheet[]) {
  const out: Sheet[] = [];
  let left = 1200000;
  for (const b of boards) {
    const page: Sheet = { ...b, items: [] };
    left -= JSON.stringify(page).length + 1;
    if (left < 0 || out.length >= 256) break;
    for (const n of b.items) {
      left -= JSON.stringify(n).length + 1;
      if (left < 0) break;
      page.items.push(n);
    }
    if (!b.items.length || page.items.length) out.push(page);
    if (left < 0) break;
  }
  return out;
}
