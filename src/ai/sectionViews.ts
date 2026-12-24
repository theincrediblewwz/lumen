import type { SectionMap } from './sections';
import type { DocumentPresentation } from '../documents/documentPresentation';

export type SectionView = { key: string; projection: SectionMap };
const undoKey = (scope: string) => 'lumen.document-ai-undo:' + scope;
type UndoView = { key: string; inverse: Record<string, string>; removed: Partial<DocumentPresentation> };

type UndoEntry = { id: string; undo: UndoView[] };
function history(scope: string): UndoEntry[] {
  const entries = JSON.parse(localStorage.getItem(undoKey(scope)) ?? '[]');
  return Array.isArray(entries) ? entries : [];
}

function transfer(
  key: string,
  ids: Record<string, string>,
  changed: string[],
  token: string,
  restore?: Partial<DocumentPresentation>,
): UndoView | undefined {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const state = JSON.parse(raw) as DocumentPresentation;
  const removed: Partial<DocumentPresentation> = {};
  const inverse = Object.fromEntries(Object.entries(ids).map(([old, id]) => [id, old]));
  const moved = { ...state, aiTransition: token };
  for (const field of ['marks', 'offsets', 'bodyHeights'] as const) {
    const values = Object.entries(state[field] ?? {});
    removed[field] = Object.fromEntries(
      values.filter(([id]) => !ids[id] || (field === 'bodyHeights' && changed.includes(id))),
    );
    moved[field] = {
      ...restore?.[field],
      ...Object.fromEntries(
        values.flatMap(([id, v]) =>
          !ids[id] || (field === 'bodyHeights' && changed.includes(id)) ? [] : [[ids[id], v]],
        ),
      ),
    };
  }
  removed.collapsed = (state.collapsed ?? []).filter((id) => !ids[id]);
  moved.collapsed = [
    ...(restore?.collapsed ?? []),
    ...(state.collapsed ?? []).flatMap((id) => (ids[id] ? [ids[id]] : [])),
  ];
  localStorage.setItem(key, JSON.stringify(moved));
  return { key, inverse, removed };
}

// Only local presentation preferences are saved here. Never store prose or board contents.
export function moveSectionViews(scope: string, id: string, views: SectionView[]) {
  try {
    const undo = views
      .map(({ key, projection }) => transfer(key, projection.ids, projection.changed, id))
      .filter(Boolean);
    // Mirror the transaction journal's depth, including interleaved edits on different boards.
    if (undo.length) localStorage.setItem(undoKey(scope), JSON.stringify([...history(scope), { id, undo }].slice(-12)));
  } catch {
    /* Saving local preferences must not turn a committed change into a failure. */
  }
}
export function undoSectionViews(scope: string, id: string) {
  try {
    const entries = history(scope);
    const last = entries.find((entry) => entry.id === id);
    if (!last) return;
    for (const entry of last.undo) {
      if (entry.key.startsWith('lumen.markdown-view.v1:'))
        transfer(entry.key, entry.inverse, [], id + '-undo', entry.removed);
    }
    const remaining = entries.filter((entry) => entry.id !== id);
    if (remaining.length) localStorage.setItem(undoKey(scope), JSON.stringify(remaining));
    else localStorage.removeItem(undoKey(scope));
  } catch {
    /* A damaged local preference cannot affect the original Markdown. */
  }
}
