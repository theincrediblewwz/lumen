import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { documentPreviewSource } from '../documents/structure';
import { MarkdownView } from './MarkdownView';

export function MarkdownFullPreview({ name, source, onClose }: { name: string; source: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className="markdown-full-preview" aria-labelledby="markdown-full-preview-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()}>
    <header>
      <h2 id="markdown-full-preview-title">全文预览</h2>
      <span title={name}>{name}</span>
      <button className="tb-btn" type="button" title="关闭全文预览" aria-label="关闭全文预览" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="markdown-full-preview-content" role="region" aria-label="文档全文" tabIndex={0}>
      <MarkdownView value={documentPreviewSource(source)} foldHeadings />
    </div>
  </dialog>;
}
