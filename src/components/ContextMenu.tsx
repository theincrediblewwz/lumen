import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, type LucideIcon } from 'lucide-react';

/** 右键菜单项：分隔线 / 只读信息项 / 可点动作项 */
export type MenuItem =
  | { type: 'separator' }
  | { type: 'info'; text: string; sub?: string }
  | { type: 'group'; label: string; icon?: LucideIcon; disabled?: boolean; items: Extract<MenuItem, { type: 'item' }>[] }
  | { type: 'item'; label: string; icon?: LucideIcon; shortcut?: string; onClick: () => void; danger?: boolean; disabled?: boolean };

function renderAction(item: Extract<MenuItem, { type: 'item' }>, close: () => void, key: number) {
  const Icon = item.icon;
  return (
    <button key={key} type="button" role="menuitem" disabled={item.disabled}
      className={`ctx-item${Icon ? ' has-icon' : ''}${item.danger ? ' is-danger' : ''}`}
      onClick={() => { close(); item.onClick(); }}>
      {Icon && <Icon size={16} aria-hidden="true" />}
      {item.label}
      {item.shortcut && <kbd aria-hidden="true">{item.shortcut}</kbd>}
    </button>
  );
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: MenuItem[];
  trigger?: Element;
  align?: 'end';
}

/**
 * 轻量右键/浮层菜单（自研，零依赖）。
 * - 右键菜单跟随点击坐标，按钮菜单在按钮上方或下方展开
 * - 点击外部 / Esc / 窗口 resize / blur 自动关闭，按钮自身处理开关
 */
export function ContextMenu({
  state,
  onClose,
}: {
  state: ContextMenuState;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number; ready: boolean; maxHeight?: number }>({ x: state.x, y: state.y, ready: false });

  // 防溢出：布局后测量实际尺寸再定位（首帧不可见，避免闪跳）
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pad = 8;
    const { offsetWidth: width, offsetHeight: height } = el;
    const trigger = state.trigger?.getBoundingClientRect();
    const anchorX = trigger && state.align === 'end' ? trigger.right - width : state.x;
    const x = Math.max(pad, Math.min(anchorX, window.innerWidth - width - pad));
    if (trigger) {
      const below = trigger.bottom + 4;
      const above = trigger.top - 4;
      const roomBelow = window.innerHeight - pad - below;
      const roomAbove = above - pad;
      // Include hidden overflow when remeasuring a menu that already has a height limit.
      const contentHeight = el.scrollHeight + height - el.clientHeight;
      const openAbove = contentHeight > roomBelow && roomAbove > roomBelow;
      const maxHeight = Math.max(0, openAbove ? roomAbove : roomBelow);
      const y = openAbove ? above - Math.min(contentHeight, maxHeight) : below;
      setPos({ x, y, maxHeight, ready: true });
      return;
    }
    const y = Math.max(pad, Math.min(state.y, window.innerHeight - height - pad));
    setPos({ x, y, ready: true });
  }, [state, expanded]);

  useEffect(() => { setExpanded(null); }, [state]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // The trigger's click handler owns toggling; closing on its mousedown would reopen the menu.
      if (!ref.current?.contains(target) && !(e.button === 0 && state.trigger?.contains(target))) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopImmediatePropagation(); onClose();
        if (state.trigger instanceof HTMLElement) state.trigger.focus({ preventScroll: true });
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        if (!items.length) return;
        e.preventDefault(); e.stopImmediatePropagation();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next].focus();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose, state.trigger]);

  return createPortal(
    <div
      ref={ref}
      className={`ctx-menu${state.items.some(item => item.type === 'group') ? ' has-groups' : state.align === 'end' ? ' is-toolbar' : ''}`}
      role="menu"
      aria-label={state.trigger?.getAttribute('aria-label') ?? undefined}
      style={{ left: pos.x, top: pos.y, maxHeight: pos.maxHeight, visibility: pos.ready ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {state.items.map((it, i) => {
        if (it.type === 'separator') return <div key={i} className="ctx-sep" />;
        if (it.type === 'info')
          return (
            <div key={i} className="ctx-info">
              <span className="ctx-info-text">{it.text}</span>
              {it.sub && <span className="ctx-info-sub">{it.sub}</span>}
            </div>
          );
        if (it.type === 'group') {
          const Icon = it.icon;
          return <div key={i} className="ctx-group">
            <button type="button" role="menuitem" className={`ctx-item ctx-group-toggle${Icon ? ' has-icon' : ''}`}
              disabled={it.disabled} aria-expanded={expanded === i} onClick={() => setExpanded(expanded === i ? null : i)}>
              {Icon && <Icon size={16} aria-hidden="true" />}
              <span>{it.label}</span>
              <ChevronDown className="ctx-disclosure" size={14} aria-hidden="true" />
            </button>
            {expanded === i && <div className="ctx-group-items" role="group" aria-label={it.label}>
              {it.items.map((child, index) => renderAction(child, onClose, index))}
            </div>}
          </div>;
        }
        return renderAction(it, onClose, i);
      })}
    </div>,
    document.body,
  );
}
