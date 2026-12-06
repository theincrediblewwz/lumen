import { useEffect, useMemo, useRef, useState } from 'react';
import type { MarkdownBridgeReview } from '../api';
import { reviewChanges, type DocumentChanges } from '../documents/documentReview';

type Row = { old?: number; next?: number; text: string; mark: '+' | '−' | ' ' };
const pageSize = 150;

function excerpts(changes: DocumentChanges) {
  const rows: Row[] = [];
  let added = 0, removed = 0, old = 1, next = 1;
  changes.forEach(({ value, count, added: add, removed: remove }, index) => {
    if (add) {
      added += count;
      value.forEach((text, offset) => rows.push({ next: next + offset, text, mark: '+' }));
    } else if (remove) {
      removed += count;
      value.forEach((text, offset) => rows.push({ old: old + offset, text, mark: '−' }));
    } else {
      const from = index === 0 ? Math.max(0, count - 2) : 0;
      const to = index === changes.length - 1 ? Math.min(count, 2) : count;
      for (let i = from; i < to; i++) {
        if (i >= 2 && i < count - 2) { i = count - 3; continue; }
        rows.push({ old: old + i, next: next + i, text: value[i], mark: ' ' });
      }
    }
    if (!add) old += count;
    if (!remove) next += count;
  });
  return { rows, added, removed };
}

export function MarkdownDraftReview({ name, review, stale, busy, error, onApply, onIgnore, onClose }: {
  name: string;
  review: MarkdownBridgeReview;
  stale: boolean;
  busy: boolean;
  error?: string;
  onApply: (changes: DocumentChanges) => void;
  onIgnore: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [changes, setChanges] = useState<DocumentChanges>();
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(0);
  const diff = useMemo(() => changes ? excerpts(changes) : undefined, [changes]);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    void reviewChanges(review.current, review.text).then(changes => {
      if (active) setChanges(changes);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [review.current, review.text]);
  const pages = Math.max(1, Math.ceil((diff?.rows.length ?? 0) / pageSize));
  const start = page * pageSize;
  function showPage(next: number) {
    setPage(next);
    if (list.current) list.current.scrollTop = 0;
  }
  return <dialog ref={dialog} className="markdown-draft-review" aria-labelledby="markdown-review-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <header>
      <h2 id="markdown-review-title">审阅回传修改</h2>
      <p>{name} · 原白板与 TextCompare 回传稿</p>
    </header>
    {review.conflict && <p role="alert" className="markdown-review-conflict">
      两边都改过正文。原白板和回传稿已保留。可以先在 TextCompare 整理改动，再从当前白板重新发送。
    </p>}
    {stale && <p role="alert" className="markdown-review-conflict">白板内容已更新，请重新打开白板后查看最新差异。</p>}
    <div className="markdown-review-summary" role="status">
      {failed ? '无法生成差异，请稍后重试。' : diff ? `新增 ${diff.added} 行 · 删除 ${diff.removed} 行` : '正在比较正文…'}
    </div>
    {diff && <div ref={list} className="markdown-review-lines" tabIndex={0} aria-label="正文行级差异">
      {diff.added + diff.removed === 0 ? <p>两份稿件的正文一致。</p> : diff.rows.slice(start, start + pageSize).map((row, index) => {
        const line = row.text.replace(/(?:\r\n|\r|\n)$/, '');
        return <div key={start + index} className={row.mark === '+' ? 'is-added' : row.mark === '−' ? 'is-removed' : ''}>
          <span aria-label="原文行号">{row.old}</span><span aria-label="回传稿行号">{row.next}</span>
          <b>{row.mark}</b><code>{line || ' '}{row.mark !== ' ' && <small>{row.text.endsWith('\r\n') ? 'CRLF' : row.text.endsWith('\n') ? 'LF' : row.text.endsWith('\r') ? 'CR' : '无换行'}</small>}</code>
        </div>;
      })}
    </div>}
    {error && <p className="markdown-review-conflict" role="alert">{error}</p>}
    <footer>
      {pages > 1 && <div className="markdown-review-pages" aria-label="差异分页">
        <button type="button" className="btn" onClick={() => showPage(page - 1)} disabled={!page}>上一页</button>
        <span>{page + 1} / {pages}</span>
        <button type="button" className="btn" onClick={() => showPage(page + 1)} disabled={page + 1 >= pages}>下一页</button>
      </div>}
      <div className="markdown-review-actions">
        <button type="button" className="btn" disabled={busy} onClick={onIgnore}>忽略回传</button>
        <button type="button" className="btn" disabled={busy} onClick={onClose}>稍后审阅</button>
        <button type="button" className="btn btn-primary" disabled={!changes || busy || stale || review.conflict}
          onClick={() => changes && onApply(changes)}>{busy ? '正在处理…' : '确认更新正文'}</button>
      </div>
    </footer>
  </dialog>;
}
