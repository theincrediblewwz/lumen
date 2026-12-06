import { FileText, Folder, Lock, Network, X } from 'lucide-react';
import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { canvasTabKey, type CanvasTab } from '../canvasTabs';
import { useCanvasTabDrag } from './useCanvasTabDrag';

export function CanvasTabs({ tabs, activeKey, onOpen, onClose, onMenu, onReorder }: {
  tabs: CanvasTab[];
  activeKey?: string;
  onOpen: (tab: CanvasTab) => void;
  onClose: (tab: CanvasTab) => void;
  onMenu: (event: MouseEvent | KeyboardEvent, tab: CanvasTab) => void;
  onReorder: (from: string, to: string) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const dragHandlers = useCanvasTabDrag(tabs, onReorder);

  useLayoutEffect(() => {
    const list = strip.current;
    if (!list) return;
    const reveal = () => {
      if (list.classList.contains('is-reordering')) return;
      const item = list.querySelector('.canvas-tab.is-active');
      if (!item) return;
      const viewport = list.getBoundingClientRect();
      const rect = item.getBoundingClientRect();
      if (rect.left < viewport.left) list.scrollLeft += rect.left - viewport.left;
      else if (rect.right > viewport.right) list.scrollLeft += rect.right - viewport.right;
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(list);
    return () => resize.disconnect();
  }, [activeKey, tabs.length]);

  function onTabKey(event: KeyboardEvent, index: number) {
    const tab = tabs[index];
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      onMenu(event, tab);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Delete' && !tab.locked) onClose(tab);
      return;
    }
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      const neighbor = tabs[index + (event.key === 'ArrowLeft' ? -1 : 1)];
      if (neighbor) onReorder(canvasTabKey(tab), canvasTabKey(neighbor));
      return;
    }
    const targets = strip.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    if (!targets?.length) return;
    const last = targets.length - 1;
    const next = event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    targets[next].focus();
  }

  if (!tabs.length) return null;
  return (
    <div className="canvas-tabs" ref={strip} role="tablist" aria-label="已打开的白板和项目" {...dragHandlers}>
      {tabs.map((tab, index) => {
        const key = canvasTabKey(tab);
        const selected = key === activeKey;
        const Icon = tab.kind === 'markdown' ? FileText : tab.boardId ? Network : Folder;
        return (
          <div key={key} data-tab-key={key} role="presentation" className={`canvas-tab${selected ? ' is-active' : ''}`}
            onContextMenu={event => onMenu(event, tab)}>
            <button type="button" role="tab" className="canvas-tab-open" aria-selected={selected}
              aria-controls="canvas-workspace" aria-description={tab.locked ? '已锁定' : undefined}
              aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
              tabIndex={selected || (!activeKey && index === 0) ? 0 : -1}
              title={`${tab.name}${tab.locked ? ' · 已锁定' : ''}`}
              onClick={() => onOpen(tab)} onKeyDown={event => onTabKey(event, index)}>
              <Icon size={14} aria-hidden="true" /><span>{tab.name}</span>
            </button>
            {tab.locked
              ? <span className="canvas-tab-lock" title="已锁定，右键可解锁" aria-hidden="true"><Lock size={13} /></span>
              : <button type="button" className="canvas-tab-close" aria-label={`关闭标签页 ${tab.name}`} title="关闭标签页"
                  tabIndex={selected ? 0 : -1} onClick={() => onClose(tab)}
                  onKeyDown={event => onTabKey(event, index)}><X size={13} aria-hidden="true" /></button>}
          </div>
        );
      })}
    </div>
  );
}
