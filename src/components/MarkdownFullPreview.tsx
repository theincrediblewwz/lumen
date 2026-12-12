import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { documentPreviewSource } from '../documents/structure';
import type { LinkReferences } from '../reader/engine';
import { MarkdownView } from './MarkdownView';

export function MarkdownFullPreview({ name, source, section, onClose }: {
  name: string; source: string; onClose: () => void;
  section?: { level: number; references?: LinkReferences; onEdit?: () => void };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const title = section ? '章节阅读' : '全文预览';
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} className="markdown-full-preview" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()}>
    <header>
      <h2 id={heading}>{title}</h2>
      {!!section?.level && <span className="markdown-level-badge" aria-label={`第 ${section.level} 级`}>{section.level}</span>}
      <span className="markdown-preview-name" title={name}>{name}</span>
      {section?.onEdit && <button className="btn" type="button" onClick={section.onEdit}>编辑章节</button>}
      <button className="tb-btn" type="button" title={`关闭${title}`} aria-label={`关闭${title}`} onClick={onClose}><X size={18} /></button>
    </header>
    <div className="markdown-full-preview-content" role="region" aria-label={section ? '本节正文' : '文档全文'} tabIndex={0}>
      <MarkdownView value={section ? source : documentPreviewSource(source)} references={section?.references} foldHeadings={!section} />
    </div>
  </dialog>;
}
