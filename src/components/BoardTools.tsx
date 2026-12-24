import { useState } from 'react';
import { LayoutGrid, Network, Redo2, Scan, Undo2 } from 'lucide-react';
import { formatShortcut, shortcut } from '../canvas/shortcuts';
import { ContextMenu } from './ContextMenu';
import { TitleBarButton } from './TitleBarButton';

type Props = {
  canOpen: () => boolean;
  undo?: () => void;
  redo?: () => void;
  arrange?: () => void;
  fit: () => void;
};

// Read availability from the live history, including keyboard edits made
// while the menu is open. Only the anchor belongs to the popup.
export function BoardTools({ canOpen, undo, redo, arrange, fit }: Props) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return <>
    <TitleBarButton
      className="titlebar-btn titlebar-menu"
      aria-label="白板工具"
      hint="白板工具 · 撤销、重做、整理与适配"
      aria-haspopup="menu"
      aria-expanded={!!trigger}
      onClick={event => {
        if (trigger) setTrigger(null);
        else if (canOpen()) setTrigger(event.currentTarget);
      }}
    >
      <LayoutGrid size={17} aria-hidden="true"/>
    </TitleBarButton>
    {trigger && <ContextMenu onClose={() => setTrigger(null)} state={{
      trigger, align: 'end', x: 0, y: 0,
      items: [
        { type: 'item', icon: Undo2, label: '撤销', shortcut: formatShortcut(shortcut('undo')!),
          disabled: !undo, onClick: () => undo?.() },
        { type: 'item', icon: Redo2, label: '重做', shortcut: formatShortcut(shortcut('redo')!),
          disabled: !redo, onClick: () => redo?.() },
        { type: 'separator' },
        { type: 'item', icon: Network, label: '整理布局', disabled: !arrange, onClick: () => arrange?.() },
        { type: 'item', icon: Scan, label: '适配全部内容到屏幕', shortcut: formatShortcut(shortcut('fit')!), onClick: fit },
      ],
    }}/>}
  </>;
}
