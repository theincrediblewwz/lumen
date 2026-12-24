import { useState } from 'react';
import { Highlighter, Underline, ChevronDown } from 'lucide-react';
import { DEFAULT_HIGHLIGHT, highlightColor } from '../reader/highlight';

const RECENT_COLOR = 'lumen.markdown.highlight-color';
const PRESETS = [
  ['荧光黄', DEFAULT_HIGHLIGHT], ['荧光绿', '#82FF6B'], ['浅蓝', '#5CEAFF'],
  ['桃粉', '#FF85C5'], ['浅紫', '#BE9DFF'], ['橙色', '#FFC265'],
] as const;

export function useInkColor() {
  const [color, setColor] = useState(DEFAULT_HIGHLIGHT);
  const refresh = () => {
    try { setColor(highlightColor(localStorage.getItem(RECENT_COLOR)) ?? DEFAULT_HIGHLIGHT); }
    catch { /* Keep using the in-memory color. */ }
  };
  const pick = (value: string) => {
    setColor(value);
    try { localStorage.setItem(RECENT_COLOR, value); } catch { /* Storage is optional. */ }
  };
  return {color, pick, refresh};
}

export function InkActions({ mode, onChoose, underline = true }: {
  mode?: number; onChoose: (mode: number) => void; underline?: boolean;
}) {
  return <>{([['高亮', Highlighter, 1], ['下划线', Underline, 0]] as const).map(([title, Icon, id]) =>
    (id || underline) ? <button key={title} type="button" aria-pressed={mode === undefined ? undefined : mode === id}
      onMouseDown={e => e.preventDefault()} onClick={() => onChoose(id)}>
      <Icon size={15} aria-hidden="true"/>{title}
    </button> : null)}</>;
}

export function InkPalette({color, pick, open, toggle}: {
  color: string; pick: (value: string) => void; open: boolean; toggle: (open: boolean) => void;
}) {
  return <div className="ink-palette">
    <button type="button" aria-label="高亮颜色" title="高亮颜色" aria-expanded={open}
      onMouseDown={e => e.preventDefault()} onClick={() => toggle(!open)}>
      <span className="highlight-swatch" style={{backgroundColor:color}}/><ChevronDown size={13} aria-hidden="true"/>
    </button>
    {open && <div className="selection-highlight-colors glass-surface">
      {PRESETS.map(([name,value]) => <button key={name} type="button" aria-label={name} title={name}
        aria-pressed={color === value} className="highlight-swatch" style={{backgroundColor:value}}
        onMouseDown={e => e.preventDefault()} onClick={() => {pick(value); toggle(false);}}/>)}
      <label className="highlight-custom">自选颜色<input type="color" aria-label="自选高亮颜色" value={color}
        onChange={e => pick(e.target.value.toUpperCase())}/></label>
    </div>}
  </div>;
}
