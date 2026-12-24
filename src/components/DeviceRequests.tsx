import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ArrowLeftRight, Layers, X } from 'lucide-react';

export type SyncRequest = {
  board: string; grant: string; id: string; from: 'phone' | 'mac';
  state: 'pending' | 'approved' | 'declined' | 'expired' | 'done'; expires: number;
};
export type BoardLink = {
  board: string; grant: string; bound: boolean; last: number; resumeUntil: number;
  request?: SyncRequest | null;
};
type Question = {
  device: string; name: string; transport: 'lan' | 'tailscale'; title: string;
  folder: string; request: SyncRequest; later: boolean;
};

export const deviceCall = <T,>(scope: string, op: string, args: object = {}) =>
  invoke<T>('device_center', { scope, request: { op, ...args } });

const identify = (device: string, r: SyncRequest) => [device, r.board, r.grant, r.id].join(':');
export function reviewRequest(device: string, r: SyncRequest) {
  window.dispatchEvent(new CustomEvent('lumen:review-request', { detail: identify(device, r) }));
}

type Props = { scope: string; flush: () => Promise<void> };

// Stay mounted in the main window, even when the device center is closed.
// Native events are hints. Read the scoped pending list after subscribing so
// requests made during startup or while the window was closed are not lost.
export function DeviceRequests({scope, flush}: Props) {
  const [items, setItems] = useState<Question[]>([]);
  const [review, setReview] = useState('');
  const revision = useRef(0);
  const dismissed = useRef(new Set<string>());
  const refresh = useCallback(async () => {
    const turn = ++revision.current;
    try {
      const rows = await deviceCall<Question[]>(scope, 'questions');
      if (revision.current === turn && Array.isArray(rows)) {
        const live = rows.filter(q => q.request.expires * 1000 > Date.now());
        const keys = new Set(live.map(q => identify(q.device, q.request)));
        for (const key of dismissed.current) if (!keys.has(key)) dismissed.current.delete(key);
        setItems(live);
      }
    } catch { /* Retry on focus or the next authenticated request. */ }
  }, [scope]);
  useEffect(() => {
    if (!scope || !('__TAURI_INTERNALS__' in window)) return;
    let closed = false;
    const changed = () => {
      void refresh();
      window.dispatchEvent(new Event('lumen:device-status'));
    };
    const stop = listen<string>('lumen://device-requests', ({payload}) => {
      if (!closed && payload === scope) changed();
    });
    void stop.then(() => { if (!closed) void refresh(); }, () => {});
    const open = (e: Event) => { setReview((e as CustomEvent<string>).detail); void refresh(); };
    window.addEventListener('lumen:review-request', open);
    window.addEventListener('lumen:devices', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      closed = true;
      revision.current++;
      void stop.then(unlisten => unlisten(), () => {});
      window.removeEventListener('lumen:review-request', open);
      window.removeEventListener('lumen:devices', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [scope, refresh]);

  const current = items.find(q => identify(q.device, q.request) === review)
    ?? items.find(q => !q.later && !dismissed.current.has(identify(q.device, q.request)));
  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => {
      setItems(rows => rows.filter(q => q.request.expires * 1000 > Date.now()));
      setReview('');
      window.dispatchEvent(new Event('lumen:device-status'));
    }, Math.max(0, current.request.expires * 1000 - Date.now()) + 30);
    return () => clearTimeout(timer);
  }, [current]);

  if (!current) return null;
  const key = identify(current.device, current.request);
  return <QuestionDialog key={key} scope={scope} flush={flush} question={current} close={localOnly => {
    if (localOnly) dismissed.current.add(key);
    revision.current++;
    setItems(rows => rows.filter(q => identify(q.device, q.request) !== key));
    setReview('');
    window.dispatchEvent(new Event('lumen:device-status'));
    void refresh();
  }}/>;
}

function QuestionDialog({scope, flush, question, close}: Props & {question: Question; close: (localOnly?: boolean) => void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { device, name, title, folder, transport, request: r } = question;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function decide(accept?: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (accept) await flush();
      await deviceCall(scope, accept === undefined ? 'later_sync' : 'answer_sync',
        {device, board: r.board, grant: r.grant, requestId: r.id, accept});
      close();
    } catch (e) {
      // Even with a read-only library the user can get back to their board.
      // Dismissing locally never grants consent. Explicit review still works.
      if (accept === undefined) return close(true);
      setBusy(false);
      setError(String(e));
    }
  }
  return createPortal(<dialog ref={ref} className="device-question" aria-labelledby="device-question-title"
    aria-describedby="device-question-explain" onCancel={e => { e.preventDefault(); void decide(); }}
    onKeyDown={e => e.stopPropagation()}>
    <header>
      <span><ArrowLeftRight size={19}/></span>
      <div><h2 id="device-question-title">手机请求同步</h2><small>{name} · {transport === 'lan' ? '局域网' : 'Tailscale'}</small></div>
      <button className="settings-close" aria-label="稍后处理" disabled={busy} onClick={() => void decide()}><X size={17}/></button>
    </header>
    <div className="request-board"><Layers size={17}/><div><small>{folder}</small><strong>{title}</strong></div></div>
    <p id="device-question-explain">只同步这块白板一次。两端的新增、修改和删除都会同步，冲突会留待核对。</p>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="request-decline" disabled={busy} onClick={() => void decide(false)}>拒绝</button>
      <button className="btn" disabled={busy} onClick={() => void decide()}>稍后</button>
      <button className="btn btn-primary" disabled={busy} onClick={() => void decide(true)}>确认同步</button>
    </footer>
  </dialog>, document.body);
}
