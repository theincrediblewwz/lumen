import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** App-owned confirmation works in WKWebView without JavaScript dialog delegates. */
export function ConfirmAction({
  message,
  title,
  hint,
  children,
  onCancel,
  onConfirm,
  confirmLabel = '确认删除',
}: {
  message: string;
  children?: ReactNode;
  title?: string;
  hint?: string;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    card.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      // Isolate the modal from app shortcuts and WebKit's Backspace navigation.
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      } else if (event.key === 'Tab') {
        const buttons = [...(card.current?.querySelectorAll<HTMLElement>('button,summary') ?? [])];
        if (!buttons.length) return;
        const index = buttons.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
      } else if (!children && event.key !== 'Enter' && event.key !== ' ') event.preventDefault();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      if (previous?.isConnected) previous.focus();
    };
  }, [onCancel, !!children]);
  return createPortal(
    <div className="settings-overlay" onMouseDown={onCancel}>
      <div
        ref={card}
        className={children ? 'settings-card action-confirm current-plan' : 'settings-card action-confirm'}
        role="alertdialog"
        aria-modal="true"
        aria-label={title ?? message}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {title && <h3>{title}</h3>}
        <p>{message}</p>
        {children}
        {hint && <small>{hint}</small>}
        <div className="action-confirm-buttons">
          <button className="btn" onClick={onCancel}>
            取消
          </button>
          <button className={title ? 'btn btn-primary' : 'btn'} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
