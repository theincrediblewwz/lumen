import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { documentPayload } from '../documents/client';
import type { DocumentPayload } from '../documents/core';
import { notifyDocumentChanged } from '../documents/events';
import { MarkdownEditor } from './MarkdownEditor';
import { EditorWindow, type EditorChoice } from './EditorWindow';

type StoredDraft = { base: string; markdown: string };
type DraftEntry = { key: string; value: string; markdown: string };
const fingerprint = async (markdown: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(markdown))), byte => byte.toString(16).padStart(2, '0')).join('');

function removeDraft(entry: DraftEntry | undefined) {
  try { if (entry && localStorage.getItem(entry.key) === entry.value) localStorage.removeItem(entry.key); }
  catch { /* Storage may be unavailable. */ }
}

export function DocumentEditor({ projectId, boardId, path, title, expectedScope, onClose, onSaved, choices, onChoose, onNew }: {
  projectId: string; boardId: string; path: string; title: string; expectedScope?: string;
  onClose: () => void; onSaved?: (bytes: number) => void;
  choices?: EditorChoice[]; onChoose?: (path: string) => void; onNew?: () => void | Promise<void>;
}) {
  const [value, setValue] = useState('');
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('正在读取文档…');
  const [conflict, setConflict] = useState(false);
  const [discard, setDiscard] = useState(false);
  const current = useRef('');
  const saved = useRef('');
  const scope = useRef<string>();
  const base = useRef('');
  const blocked = useRef(false);
  const retained = useRef<DraftEntry>();
  const queue = useRef(Promise.resolve());
  const alive = useRef(true);
  const identity = `${projectId}/${boardId}/${path}`;

  const keepDraft = useCallback((markdown: string) => {
    if (markdown === saved.current) {
      removeDraft(retained.current);
      retained.current = undefined;
      return;
    }
    if (!scope.current) return;
    const entry = { key: `lumen.document-draft.v2:${identity}:${scope.current}`,
      value: JSON.stringify({ base: base.current, markdown } satisfies StoredDraft), markdown };
    try {
      localStorage.setItem(entry.key, entry.value);
      if (retained.current?.key !== entry.key) removeDraft(retained.current);
      retained.current = entry;
    } catch { /* The draft is still held in the editor. */ }
  }, [identity]);

  const hasRetainedDraft = () => {
    try { return retained.current?.markdown === current.current && localStorage.getItem(retained.current.key) === retained.current.value; }
    catch { return false; }
  };

  useEffect(() => {
    let active = true;
    alive.current = true;
    const load = async () => {
      const payload = await documentPayload(projectId, boardId, path, expectedScope);
      if (payload.attachment?.kind === 'pdf') throw Error('PDF 原件可在阅读器中查看。');
      if (!payload.scope) throw Error('无法确认当前文档所在的资料库。');
      const revision = await fingerprint(payload.markdown);
      if (!active) return;
      scope.current = payload.scope;
      saved.current = payload.markdown;
      let draft: StoredDraft | undefined;
      try {
        const key = `lumen.document-draft.v2:${identity}:${payload.scope}`;
        const value = localStorage.getItem(key);
        if (value !== null) {
          const parsed = JSON.parse(value) as StoredDraft;
          if (typeof parsed.base === 'string' && typeof parsed.markdown === 'string') {
            draft = parsed;
            retained.current = { key, value, markdown: parsed.markdown };
          }
        } else {
          const legacyKey = `lumen.document-draft.v1:${identity}:${payload.scope}`;
          const legacy = localStorage.getItem(legacyKey);
          if (legacy !== null) {
            draft = { base: '', markdown: legacy };
            retained.current = { key: legacyKey, value: legacy, markdown: legacy };
          }
        }
      } catch { /* The saved Markdown remains available with storage disabled. */ }
      current.current = draft?.markdown ?? saved.current;
      const unsaved = current.current !== saved.current;
      blocked.current = unsaved && draft?.base !== revision;
      base.current = blocked.current ? draft?.base ?? '' : revision;
      if (!unsaved) keepDraft(current.current);
      setConflict(blocked.current);
      setValue(current.current);
      setReady(true);
      setStatus(blocked.current ? '草稿待合并' : unsaved ? '已恢复未保存草稿' : '已保存');
    };
    void load().catch(error => { if (active) setStatus(String(error)); });
    return () => { active = false; alive.current = false; };
  }, [projectId, boardId, path, identity, expectedScope, keepDraft]);

  const flush = useCallback(() => {
    const run = queue.current.catch(() => {}).then(async () => {
      const content = current.current;
      if (content === saved.current) return;
      if (blocked.current || !scope.current) throw Error('当前草稿需要与最新正文合并。');
      const expectedScope = scope.current;
      if (alive.current) setStatus('保存中…');
      try {
        const revision = await fingerprint(content);
        await invoke<DocumentPayload>('document_update', {
          projectId, boardId, path, content, expectedContent: saved.current, expectedScope,
        });
        saved.current = content;
        base.current = revision;
        keepDraft(current.current);
      } catch (error) {
        if (String(error).includes('文档已被其他窗口修改')) {
          blocked.current = true;
          if (alive.current) setConflict(true);
        }
        if (alive.current) setStatus(`保存失败，草稿保留：${String(error)}`);
        throw error;
      }
      onSaved?.(new TextEncoder().encode(content).length);
      if (alive.current) setStatus(current.current === content ? '已保存' : '正在编辑…');
      await notifyDocumentChanged({ projectId, boardId, path, scope: expectedScope });
    });
    queue.current = run;
    return run;
  }, [projectId, boardId, path, keepDraft, onSaved]);

  const flushUntilClean = useCallback(async () => {
    while (current.current !== saved.current) await flush();
  }, [flush]);

  useEffect(() => {
    if (!ready || conflict || value === saved.current) return;
    const timer = setTimeout(() => void flush().catch(() => {}), 650);
    return () => clearTimeout(timer);
  }, [value, ready, conflict, flush]);

  useEffect(() => {
    const close = (event: Event) => {
      if (current.current === saved.current || (blocked.current && hasRetainedDraft())) return;
      const pending = (event as CustomEvent<{ pending?: Promise<void>[] }>).detail?.pending;
      if (pending) pending.push(flushUntilClean());
      else { event.preventDefault(); void flushUntilClean().catch(() => {}); }
    };
    window.addEventListener('lumen:before-window-close', close);
    return () => window.removeEventListener('lumen:before-window-close', close);
  }, [flushUntilClean]);

  const change = (markdown: string) => {
    current.current = markdown;
    setValue(markdown);
    keepDraft(markdown);
    if (!blocked.current) setStatus('正在编辑…');
  };
  const finish = async (next: () => void | Promise<void>) => {
    try {
      if (ready && !(blocked.current && hasRetainedDraft())) await flushUntilClean();
      await next();
    } catch (error) { setStatus(`未能完成，编辑保留：${String(error)}`); }
  };
  const loadLatest = async () => {
    try {
      const payload = await documentPayload(projectId, boardId, path, scope.current);
      const revision = await fingerprint(payload.markdown);
      if (!alive.current) return;
      saved.current = payload.markdown;
      base.current = revision;
      blocked.current = false;
      change(payload.markdown);
      setConflict(false);
      setDiscard(false);
      setStatus('已读取最新正文');
    } catch (error) { setStatus(String(error)); }
  };
  const copyDraft = async () => {
    try { await navigator.clipboard.writeText(current.current); setStatus('已复制草稿'); }
    catch { setStatus('可在源码区手动复制草稿'); }
  };

  return <EditorWindow title={title} status={status} path={path} choices={choices}
    onChoose={onChoose && (path => void finish(() => onChoose(path)))} onNew={onNew && (() => void finish(onNew))}
    onSave={() => void flush().catch(() => {})} saveDisabled={!ready || conflict}
    closeLabel={conflict ? '保留草稿并关闭' : undefined} onClose={() => void finish(onClose)}>
    {conflict && <div className="document-editor-conflict" role="alert">
      {discard ? <>
        <span>放弃这份草稿并加载已保存的正文？</span>
        <button type="button" className="btn" onClick={() => setDiscard(false)}>取消</button>
        <button type="button" className="btn" onClick={() => void loadLatest()}>放弃并加载</button>
      </> : <>
        <span>当前草稿与已保存的正文版本不同。可以先复制草稿，再加载最新正文合并。</span>
        <button type="button" className="btn" onClick={() => void copyDraft()}>复制草稿</button>
        <button type="button" className="btn" onClick={() => setDiscard(true)}>加载最新正文…</button>
      </>}
    </div>}
    {ready && <MarkdownEditor key={path} value={value} autoFocus onChange={change} onSave={() => void flush().catch(() => {})} />}
  </EditorWindow>;
}
