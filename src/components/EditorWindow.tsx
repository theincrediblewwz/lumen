import type { ReactNode } from 'react';

export type EditorChoice = {path:string;title:string};
export function EditorWindow({title,status,children,path,choices,onChoose,onNew,onSave,saveDisabled,onClose,closeLabel='保存并关闭',onDiscard,section=false,actions}: {
  title:string;status:string;children:ReactNode;path?:string;choices?:EditorChoice[];
  onChoose?:(path:string)=>void;onNew?:()=>void;onSave:()=>void;saveDisabled?:boolean;onClose:()=>void;closeLabel?:string;onDiscard?:()=>void;section?:boolean;actions?:ReactNode;
}) {
  return <div className="markdown-window-backdrop" onPointerDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onContextMenu={e=>e.stopPropagation()} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section className="document-editor-modal" role="dialog" aria-modal="true" aria-label={`Markdown编辑器：${title}`} onClick={e=>e.stopPropagation()} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();onClose();}}}>
      <header className="editor-window-head">
        <span className="editor-window-kind">{section ? 'Markdown 章节' : 'Markdown'}</span>
        {choices && onChoose
          ? <select className="editor-document-choice" aria-label="正在编辑的文档" title={title} value={path} onChange={e=>onChoose(e.target.value)}>{choices.map(d=><option key={d.path} value={d.path}>{d.title}</option>)}</select>
          : <strong className="editor-document-choice" title={title}>{title}</strong>}
        {onNew && <button className="btn editor-document-new" onClick={onNew}>新建 Markdown</button>}
        <span className="editor-window-status" role="status">{status}</span>
        {onDiscard && <button className="btn" onClick={onDiscard}>取消</button>}
        <button className="btn editor-save" onClick={onSave} disabled={saveDisabled}>立即保存</button>
        {actions}
        <button className="editor-window-close" aria-label={closeLabel} title={`${closeLabel} · Esc`} onClick={onClose}>×</button>
      </header>
      {children}
      <footer>{section ? '编辑当前章节' : saveDisabled ? '' : '自动保存'}<span>{saveDisabled ? `Esc 或点击窗口外${closeLabel}` : 'Cmd/Ctrl+S 立即保存 · Esc 或点击窗口外保存并关闭'}</span></footer>
    </section>
  </div>;
}
