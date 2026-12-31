import type {BoardNode} from '../api';

// Only send the visible record text. Never traverse files, comments or linked nodes.
export function nodeRelayText(node: Pick<BoardNode, 'title' | 'checklist'>): string {
  return [node.title, ...(node.checklist?.rows ?? []).map(row => {
    const text = row.cells.map(cell => cell.text).filter(value => value.trim()).join('  ');
    return text ? (row.done ? '- [x] ' : '- [ ] ') + text : '';
  })].filter(value => value.trim()).join('\n');
}
