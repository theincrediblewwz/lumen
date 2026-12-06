import { useEffect, useRef, useState } from 'react';
import { EditorWindow } from './EditorWindow';
import { MarkdownEditor } from './MarkdownEditor';
import { ConfirmAction } from './ConfirmAction';
import { editorText, type Section } from '../documents/structure';
import type { LinkReferences } from '../reader/engine';

export function MarkdownSectionEditor({ section, body, references, onCommit, onClose, sendDraft }: {
  section: Section;
  body: string;
  references?: LinkReferences;
  onCommit: (title: string, body: string) => Promise<void>;
  onClose: () => void;
  sendDraft?: { send: () => void; disabled: boolean; returning: boolean };
}) {
  const [draft, setDraft] = useState(() => ({ title: section.title, body: editorText(body) }));
  const [status, setStatus] = useState('已保存');
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState(false);
  const saved = useRef(draft);
  const latest = useRef(draft);
  const pending = useRef<Promise<void>>();
  const form = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { form.current?.querySelector<HTMLElement>('input, [contenteditable="true"]')?.focus(); }, []);

  const change = (patch: Partial<typeof draft>) => {
    latest.current = { ...latest.current, ...patch };
    setDraft(latest.current);
    setStatus('有未保存的修改');
  };

  function flush(): Promise<void> {
    if (pending.current) return pending.current;
    const next = latest.current;
    if (saved.current.title === next.title && saved.current.body === next.body) return Promise.resolve();
    setBusy(true);
    setStatus('正在保存章节…');
    const task = Promise.resolve().then(() => onCommit(next.title, next.body)).then(() => {
      saved.current = next;
      setStatus('已保存');
    }).catch(error => {
      setStatus(String(error).replace(/^Error:\s*/, ''));
      throw error;
    }).finally(() => { pending.current = undefined; setBusy(false); });
    pending.current = task;
    return task;
  }

  useEffect(() => {
    const onWindowClose = (event: Event) => {
      if (saved.current.title === latest.current.title && saved.current.body === latest.current.body) return;
      const waiting = (event as CustomEvent<{ pending?: Promise<void>[] }>).detail?.pending;
      if (waiting) waiting.push(flush());
      else { event.preventDefault(); void flush().catch(() => {}); }
    };
    window.addEventListener('lumen:before-window-close', onWindowClose);
    return () => window.removeEventListener('lumen:before-window-close', onWindowClose);
  });

  return <><EditorWindow section title={section.level ? section.title || '空标题' : '文档开头'} status={status}
    onSave={() => void flush().catch(() => {})} onClose={() => void flush().then(onClose).catch(() => {})}
    actions={sendDraft && <button className="btn editor-save" type="button" title="保存当前章节，再把整篇 Markdown 送到 TextCompare"
      disabled={busy || sendDraft.disabled} onClick={() => void flush().then(() => { onClose(); sendDraft.send(); }).catch(() => {})}>
      {sendDraft.returning ? '保存并回传' : '保存并发送'}
    </button>}
    onDiscard={busy ? undefined : () => {
      if (saved.current.title === draft.title && saved.current.body === draft.body) onClose();
      else setDiscard(true);
    }}>
    <fieldset ref={form} disabled={busy} className="markdown-section-editor">
      {!!section.level && <label className="markdown-section-heading"><span className="markdown-level-badge" title={`第 ${section.level} 级`}>{section.level}</span>
        <input className="input" aria-label="章节标题" value={draft.title} onChange={event => change({ title: event.target.value })} />
      </label>}
      <MarkdownEditor label="本节正文" value={draft.body} disabled={busy} references={references} onChange={value => change({ body: value })} onSave={() => void flush().catch(() => {})} />
    </fieldset>
  </EditorWindow>
    {discard && <ConfirmAction message="放弃这个章节的未保存修改？" confirmLabel="放弃修改"
      onCancel={() => setDiscard(false)} onConfirm={onClose} />}
  </>;
}
