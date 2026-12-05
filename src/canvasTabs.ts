export type CanvasDestination = { projectId: string; boardId?: string };
export type CanvasTab = CanvasDestination & { name: string; locked: boolean };

export const canvasTabKey = ({ projectId, boardId }: CanvasDestination) => JSON.stringify([projectId, boardId ?? null]);

export function rememberCanvasTab(tabs: CanvasTab[], destination: CanvasDestination & { name: string }): CanvasTab[] {
  const key = canvasTabKey(destination);
  const existing = tabs.find(tab => canvasTabKey(tab) === key);
  if (!existing) return [...tabs, { ...destination, locked: false }];
  return existing.name === destination.name ? tabs : tabs.map(tab => tab === existing ? { ...tab, name: destination.name } : tab);
}

const storageKey = (root: string) => `lumen.locked-tabs.v1:${root}`;

export function loadLockedTabs(root: string): CanvasTab[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(root)) ?? '[]');
    if (!Array.isArray(stored)) return [];
    const tabs = new Map<string, CanvasTab>();
    for (const tab of stored) {
      if (tab?.locked === true && typeof tab.projectId === 'string' && typeof tab.name === 'string' &&
        (tab.boardId === undefined || typeof tab.boardId === 'string')) {
        tabs.set(canvasTabKey(tab), tab);
      }
    }
    return [...tabs.values()];
  } catch {
    return [];
  }
}

export function saveLockedTabs(root: string, tabs: CanvasTab[]) {
  const key = storageKey(root);
  const locked = tabs.filter(tab => tab.locked);
  const prior = localStorage.getItem(key);
  if (!locked.length) {
    if (prior !== null) localStorage.removeItem(key);
    return;
  }
  const value = JSON.stringify(locked);
  if (value !== prior) localStorage.setItem(key, value);
}
