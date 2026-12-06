import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DocumentReaderView } from './DocumentReaderView';
import { documentPayload } from '../documents/client';
import type { DocumentPayload } from '../documents/core';
import { watchDocumentChanges } from '../documents/events';
import { OPEN_READER_EVENT, type OpenReaderArgs } from '../reader/windowManager';

/**
 * 应用内浮层阅读器（M4-4 回退 / 浏览器预览）。
 * 监听 windowManager 派发的 open-reader 事件（当不在 Tauri、或开独立窗口失败时触发），
 * 拉取文档内容并以浮层呈现 ReaderView。真机 Tauri 下正常路径走独立窗口，不经这里。
 */
export function ReaderOverlay({ guessMath = false, suspended = false }: { guessMath?: boolean; suspended?: boolean }) {
  const overlay = useRef<HTMLDivElement>(null);
  const [args, setArgs] = useState<OpenReaderArgs | null>(null);
  const [state, setState] = useState<
    { kind: 'loading' } | { kind: 'ok'; payload: DocumentPayload } | { kind: 'error'; msg: string }
  >({ kind: 'loading' });

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenReaderArgs>).detail;
      setArgs(detail);
      setState({ kind: 'loading' });
    };
    window.addEventListener(OPEN_READER_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_READER_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!args) return;
    let alive = true;
    let generation = 0;
    let scope: string | undefined;
    const read = () => {
      const request = ++generation;
      void documentPayload(args.projectId, args.boardId, args.path, scope).then(payload => {
        if (!alive || request !== generation) return;
        scope = payload.scope;
        setState({ kind: 'ok', payload });
      }).catch(error => {
        if (alive && request === generation) setState(previous => previous.kind === 'ok' ? previous : { kind: 'error', msg: String(error) });
      });
    };
    const stop = watchDocumentChanges(change => {
      if (change.projectId === args.projectId && change.boardId === args.boardId && change.path === args.path) read();
    });
    read();
    return () => {
      alive = false;
      stop();
    };
  }, [args]);

  useEffect(() => {
    if (!args || suspended) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || overlay.current?.querySelector('.document-editor-modal')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setArgs(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [args, suspended]);

  if (!args) return null;

  return createPortal(
    <div ref={overlay} className="reader-overlay" style={suspended ? { visibility: 'hidden', pointerEvents: 'none' } : undefined} onMouseDown={(e) => e.target === e.currentTarget && setArgs(null)}>
      {state.kind === 'ok' ? (
        <DocumentReaderView
          key={`${args.projectId}/${args.boardId}/${args.path}`}
          title={args.title}
          payload={state.payload}
          docKey={`${args.projectId}/${args.boardId}/${args.path}`}
          onClose={() => setArgs(null)}
          guessMath={guessMath}
        />
      ) : (
        <div className="reader">
          <div className="reader-splash">
            {state.kind === 'error' ? `无法打开文档：${state.msg}` : `正在打开《${args.title}》…`}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
