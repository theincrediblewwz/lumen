import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { InkActions, InkPalette, useInkColor } from './InkActions';
import { highlightMarkup } from '../reader/highlight';

type SelectedText = { field: HTMLElement; text: string } & (
  | { replace: (text: string) => void }
  | { mark: (color: string, wide: boolean) => void }
);
type Selection = SelectedText & { x: number; y: number };

export function useSelectionHighlight(onChange?: (value: string) => void) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [palette, setPalette] = useState(false);
  const {color, pick, refresh} = useInkColor();
  const toolbar = useRef<HTMLDivElement>(null);
  const frame = useRef<number>();

  useEffect(() => () => cancelAnimationFrame(frame.current ?? 0), []);

  const close = () => setSelection(null);
  useEffect(() => {
    if (!selection) return;
    const outside = (event: PointerEvent) => {
      if (!toolbar.current?.contains(event.target as Node)) close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.target === selection.field && !['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
        close();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', close);
    };
  }, [selection]);

  const onMouseSelection = (event: Pick<MouseEvent, 'button' | 'clientX' | 'clientY'>, read: () => SelectedText | undefined) => {
    if (event.button !== 0) return;
    const { clientX: x, clientY: y } = event;
    cancelAnimationFrame(frame.current ?? 0);
    frame.current = requestAnimationFrame(() => {
      const selected = read();
      if (!selected?.text.trim() || ('replace' in selected && /[\r\n]/.test(selected.text))) { close(); return; }
      refresh();
      setPalette(false);
      setSelection({ ...selected, x, y });
    });
  };

  const onMouseUp = (event: MouseEvent<HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    onMouseSelection(event, () => {
      if (!field.isConnected || document.activeElement !== field) return;
      const { selectionStart: start, selectionEnd: end, value: source } = field;
      return { field, text: source.slice(start, end), replace: markup => {
        if (field.value !== source) return;
        const next = source.slice(0, start) + markup + source.slice(end);
        onChange?.(next);
        frame.current = requestAnimationFrame(() => {
          if (!field.isConnected || field.value !== next) return;
          field.focus({ preventScroll: true });
          field.setSelectionRange(start + markup.length, start + markup.length);
        });
      } };
    });
  };

  const apply = (wide: boolean) => {
    if (!selection) return;
    close();
    if (!selection.field.isConnected) return;
    if ('mark' in selection) selection.mark(color, wide);
    else selection.replace(highlightMarkup(selection.text, color));
  };

  const above = !!selection && selection.y >= (palette ? 130 : 58);
  const menu = selection && createPortal(
    <div ref={toolbar} className={`selection-highlight glass-surface${above ? ' is-above' : ''}`}
      style={{ left: Math.max(8, Math.min(window.innerWidth - 232, selection.x - 94)), top: selection.y + (above ? -10 : 10) }}
      role="group" aria-label="选中文字"
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <div className="selection-highlight-actions">
        <InkActions onChoose={mode => apply(mode === 1)} underline={'mark' in selection} />
        <InkPalette color={color} pick={pick} open={palette} toggle={setPalette} />
      </div>
    </div>, document.body);

  return { onMouseUp, onMouseSelection, menu };
}
