import type { BoardFile, BoardNode } from '../api';

// Legacy Pocket stored the prefixed title in pocketText. Hand-written
// checkboxes and edited titles must remain ordinary text.
export function legacyTask(board: BoardFile, node?: BoardNode) {
  if (!board.pocketId || !node?.pocketId || !node.pocketRev || node.check !== undefined ||
      node.pocketState || node.checklist || node.sticker || node.title !== node.pocketText) return;
  const match = /^(☐|☑) ([\s\S]+)$/.exec(node.title);
  if (!match?.[2].trim()) return;
  const title = match[2], done = match[1] === '☑';
  return { title, done, check: true, pocketText: title, pocketState: { check: true, done, checklist: null } };
}
