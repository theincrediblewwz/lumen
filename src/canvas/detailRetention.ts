import type { BoardNode } from '../api';

// Only one heat tier retains complete layouts. Limit both card count and
// content cost so a page of long papers can't pin the whole board.
export function retainedCards(visible: readonly BoardNode[], selected: string | null): string[] {
  const ids: string[] = [];
  let rich = 0, chars = 0;
  for (const node of visible) {
    if (node.id === selected) { ids.push(node.id); continue; }
    const complex = !!(node.docs.length || node.summary || node.checklist || node.marks?.length);
    const length = node.title.length + (node.summary?.length ?? 0);
    if (ids.length >= 360 || chars + length > 36000 || (complex && rich >= 64)) continue;
    if (complex) rich++;
    chars += length;
    ids.push(node.id);
  }
  return ids;
}
