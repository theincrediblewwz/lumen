const documentChanged = 'lumen://document-changed';

export type DocumentChange = { projectId: string; boardId: string; path: string; scope: string };

export async function notifyDocumentChanged(change: DocumentChange) {
  if ('__TAURI_INTERNALS__' in window) {
    try {
      const { emit } = await import('@tauri-apps/api/event');
      await emit(documentChanged, change);
      return;
    } catch {
      // The document has already been saved. Refresh this window even if IPC is unavailable.
    }
  }
  window.dispatchEvent(new CustomEvent(documentChanged, { detail: change }));
}

export function watchDocumentChanges(refresh: (change: DocumentChange) => void) {
  const local = (event: Event) => refresh((event as CustomEvent<DocumentChange>).detail);
  window.addEventListener(documentChanged, local);
  let active = true;
  let unlisten: (() => void) | undefined;
  if ('__TAURI_INTERNALS__' in window) {
    void import('@tauri-apps/api/event').then(({ listen }) => listen<DocumentChange>(documentChanged, event => {
      if (active) refresh(event.payload);
    })).then(stop => { if (active) unlisten = stop; else stop(); }).catch(() => {});
  }
  return () => {
    active = false;
    unlisten?.();
    window.removeEventListener(documentChanged, local);
  };
}
