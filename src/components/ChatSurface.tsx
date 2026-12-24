import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { ArrowUp, FolderOutput, Sparkles, Square } from 'lucide-react';
import { useGrowingTextarea } from './useGrowingTextarea';

type ChatSurfaceProps = {
  scope: 'workspace' | 'board';
  scrollRef: RefObject<HTMLDivElement>;
  inputRef: RefObject<HTMLTextAreaElement>;
  children: ReactNode;
  tools?: ReactNode;
  actions: ReactNode;
  active: boolean;
  running: boolean;
  readOnly?: boolean;
  disableSend: boolean;
  disableStop?: boolean;
  placeholder: string;
  text: string;
  setText: (value: string) => void;
  send: () => void;
  stop: () => void;
};

// Share the conversation view and interaction contract. Reading permissions,
// persistence, tool execution and confirmation belong to each scope's controller.
export function ChatSurface({
  scope, scrollRef, inputRef, children, tools, actions, active, running, readOnly, disableSend, disableStop,
  placeholder, text, setText, send, stop,
}: ChatSurfaceProps) {
  const workspace = scope === 'workspace';
  useGrowingTextarea(inputRef, text, active);
  const shortcut = workspace ? '⌘ / Ctrl + Enter' : 'Enter';
  const canSend = active && !running && !disableSend && !readOnly && !!text.trim();
  return <>
    <div ref={scrollRef} className={workspace ? 'workspace-ai-messages' : 'ai-messages'}>
      {children}
    </div>
    <div className={workspace ? 'ai-composer workspace-ai-compose' : 'ai-composer'}>
      {tools}
      <div className="ai-composer-row">
        <textarea
          ref={inputRef} className="ai-input" rows={2} value={text} disabled={readOnly}
          aria-label={workspace ? '输入工作区请求' : '输入问题'} placeholder={placeholder}
          title={shortcut + ' 发送，Shift+Enter 换行'}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing ||
                event.keyCode === 229 || (workspace && !(event.metaKey || event.ctrlKey))) return;
            if (running) return;
            event.preventDefault();
            if (canSend && !event.repeat) send();
          }}
        />
        <div className="chat-composer-bar">
          <div className="chat-composer-actions">{actions}</div>
          {running ? <button type="button" className="ai-send is-stop"
            aria-label={workspace ? '停止生成' : '停止'} title="停止生成"
            onClick={stop} disabled={disableStop}>
            <Square size={15} fill="currentColor" aria-hidden="true"/>
          </button> : <button type="button" className="ai-send"
            aria-label={workspace ? '发送工作区请求' : '发送'} title={'发送（' + shortcut + '）'}
            disabled={!canSend} onClick={send}>
            <ArrowUp size={19} strokeWidth={2} aria-hidden="true"/>
          </button>}
        </div>
      </div>
    </div>
  </>;
}

export function ChatMark() {
  return <span className="chat-mark" aria-hidden="true"><Sparkles size={18} /></span>;
}

// The two destination lists can contain thousands of nodes. Don't build
// either list while a response is streaming or the user is typing.
export function ConversationTools({ menu, children }: {
  menu: RefObject<HTMLDetailsElement>;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      const el = menu.current;
      if (el && !el.contains(event.target as Node)) el.open = false;
    };
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('focusin', closeOutside, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('focusin', closeOutside, true);
    };
  }, [menu, open]);
  return <details ref={menu} className="ai-conversation-tools" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary title="保存到白板或导出 Markdown" aria-label="保存与导出">
      <FolderOutput size={15} aria-hidden="true" />保存与导出
    </summary>
    {open && <div className="ai-conversation-action-list" onClick={event => {
      if ((event.target as Element).closest('button:enabled') && menu.current) menu.current.open = false;
    }}>{children()}</div>}
  </details>;
}
