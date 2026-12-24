import { ChevronDown, Minus, Plus, Pipette, RotateCcw, Check, Circle, CircleCheck, ListChecks, Table2, GanttChart, Columns2 } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BoardNode } from '../api';
import { DEFAULT_TASK_STYLE, TASK_STYLES, nodeAppearanceStyle, NODE_BACKGROUND_EFFECTS, NODE_FONT_SIZE, readNodeAppearance, type NodeAppearance, type TaskStyle } from '../canvas/nodeAppearance';
import { FONT_FAMILIES, type BoardAppearance } from '../canvas/presentation';
import { MarkdownView } from './MarkdownView';
import { NodeBackground } from './NodeBackground';
import { TaskHeading } from './TaskHeading';

const FONT_NAMES: Record<BoardAppearance['fontFamily'], string> = {
  system: '系统字体', sans: '黑体', serif: '宋体', mono: '等宽字体',
};
const LIST_SKINS = ['薄荷清单', '研究表格', '时间色带', '双栏看板'];
const LIST_ICONS = [ListChecks, Table2, GanttChart, Columns2];
const TASK_CHOICES = Object.keys(TASK_STYLES) as TaskStyle[];
const TINTS = ['#faf0dc', '#fbe3df', '#e0f3e7', '#ddecff', '#ece5fa'];
const FONT_CHOICES = Object.entries(FONT_NAMES);

export function NodeAppearancePanel({ node, board, onSave, onClose }: {
  node: BoardNode; board: BoardAppearance;
  onSave: (id: string, value: NodeAppearance | undefined) => boolean;
  onClose: () => void;
}) {
  const title = useId();
  const form = useRef<HTMLFormElement>(null);
  const font = useRef<HTMLSelectElement>(null);
  const [draft, setDraft] = useState(() => readNodeAppearance(node.appearance) ?? {});
  const [size, setSize] = useState(() => draft.fontSize?.toString() ?? '');
  const [error, setError] = useState(false);
  const appearance = readNodeAppearance({ ...draft, fontSize: size === '' ? undefined : Number(size) });

  const step = (by: number) => setSize(String(Math.min(NODE_FONT_SIZE.max,
    Math.max(NODE_FONT_SIZE.min, (appearance?.fontSize ?? board.fontSize) + by))));
  const Skin = LIST_ICONS[draft.listStyle ?? 0];
  const taskStyle = node.check && !node.checklist ? appearance?.taskStyle ?? DEFAULT_TASK_STYLE : undefined;

  useLayoutEffect(() => {
    const previous = document.activeElement;
    font.current?.focus({ preventScroll: true });
    const keys = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      } else if (event.key === 'Tab') {
        const controls = form.current?.querySelectorAll<HTMLElement>('input, select, button:not(:disabled)');
        const first = controls?.[0], last = controls?.[controls.length - 1];
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    window.addEventListener('keydown', keys, true);
    return () => {
      window.removeEventListener('keydown', keys, true);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [onClose]);

  return createPortal(<div className="settings-overlay" onMouseDown={onClose} onPointerDown={event => event.stopPropagation()}>
    <form ref={form} className="settings-card node-appearance" role="dialog" aria-modal="true" aria-labelledby={title}
      onMouseDown={event => event.stopPropagation()} onSubmit={event => {
        event.preventDefault();
        if (onSave(node.id, appearance)) onClose();
        else setError(true);
      }}>
      <h2 id={title}>节点外观</h2>
      <div className="appearance-stage">
      <div className="node-appearance-sample" data-node-background={appearance?.backgroundColor} data-node-effect={appearance?.backgroundEffect}
        data-task-style={taskStyle} data-task-done={taskStyle && !!node.done}
        style={{ ...nodeAppearanceStyle(appearance), fontFamily: FONT_FAMILIES[appearance?.fontFamily ?? board.fontFamily],
          fontSize: appearance?.fontSize ?? board.fontSize }}>
        {appearance?.backgroundEffect && <NodeBackground effect={appearance.backgroundEffect} />}
        {taskStyle ? <TaskHeading done={!!node.done}>
          <MarkdownView className="node-title" boardTitle preserveLines value={node.title.trim() || '待办文字预览'} />
        </TaskHeading> : <MarkdownView inline value={node.title.trim() || '节点文字预览'} />}
        {node.checklist && <div className="cl-sample-row">
          {node.checklist.rows[0]?.cells.map(c=>c.text).filter(Boolean).join('　') || node.checklist.headers.join('　')}
        </div>}
      </div>
      </div>
      {taskStyle && <div className="appearance-row task-style-row"><span>待办样式</span>
        <div className="task-choices" role="group" aria-label="待办样式">
          {TASK_CHOICES.map(style => {
            const selected = taskStyle === style;
            const Icon = selected ? CircleCheck : Circle;
            return <button type="button" key={style} data-task-style={style} aria-pressed={selected}
              title={TASK_STYLES[style] + (style === DEFAULT_TASK_STYLE ? '（默认）' : '')}
              onClick={() => setDraft({ ...draft, taskStyle: style === DEFAULT_TASK_STYLE ? undefined : style })}>
              <Icon size={15} strokeWidth={2.6} aria-hidden="true"/>{TASK_STYLES[style]}
            </button>;
          })}
        </div>
      </div>}
      {node.checklist && <label className="appearance-row">清单外观
        <span className="appearance-select with-icon"><Skin size={16} aria-hidden="true" />
          <select value={draft.listStyle ?? 0} onChange={e => setDraft({...draft, listStyle: +e.target.value})}>
            {LIST_SKINS.map((name, i) => <option value={i} key={name}>{name}</option>)}
          </select><ChevronDown size={14} aria-hidden="true"/>
        </span>
      </label>}
      <label className="appearance-row">字体
        <span className="appearance-select">
          <select ref={font} aria-label="节点字体" value={draft.fontFamily ?? ''}
            onChange={event => setDraft(previous => ({ ...previous, fontFamily: event.target.value as NodeAppearance['fontFamily'] || undefined }))}>
            <option value="">跟随白板 · {FONT_NAMES[board.fontFamily]}</option>
            {FONT_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select><ChevronDown size={14} aria-hidden="true"/>
        </span>
      </label>
      <div className="appearance-row"><span>{node.checklist ? '整张清单字号' : '字号'}</span>
        <div className="appearance-size">
          <button type="button" aria-label="减小字号" onClick={() => step(-1)}><Minus size={14}/></button>
          <input type="number" aria-label="节点字号" min={NODE_FONT_SIZE.min} max={NODE_FONT_SIZE.max}
            placeholder={String(board.fontSize)} value={size} onChange={event => setSize(event.target.value)} />
          <span>px</span>
          <button type="button" aria-label="增大字号" onClick={() => step(1)}><Plus size={14}/></button>
        </div>
      </div>
      <div className="appearance-row"><span>背景</span>
        <div className="appearance-tints" role="group" aria-label="背景配色">
          <button type="button" aria-pressed={!draft.backgroundColor} title="跟随主题" aria-label="跟随主题"
            onClick={() => setDraft({...draft, backgroundColor:undefined})}/>
          {TINTS.map((tint, i) => <button type="button" key={tint} title={['杏仁','桃粉','薄荷','雾蓝','薰衣草'][i]}
            aria-pressed={draft.backgroundColor?.toLowerCase() === tint} style={{backgroundColor:tint}}
            onClick={() => setDraft({...draft, backgroundColor:tint})}><Check size={14}/></button>)}
          <label title="自定义背景" style={{backgroundColor: draft.backgroundColor}}>
            <Pipette size={13}/><input type="color" aria-label="节点背景颜色" value={draft.backgroundColor ?? (document.documentElement.dataset.theme === 'dark' ? '#1f2126' : '#fdfbf6')}
              onChange={event => setDraft(previous => ({ ...previous, backgroundColor: event.target.value }))} />
          </label>
        </div>
      </div>
      <label className="appearance-row">背景特效
        <span className="appearance-select with-icon">
          <i data-swatch={draft.backgroundEffect ?? ''}/>
          <select aria-label="节点背景特效" value={draft.backgroundEffect ?? ''}
            onChange={event => setDraft(previous => ({ ...previous, backgroundEffect: event.target.value as NodeAppearance['backgroundEffect'] || undefined }))}>
            <option value="">无特效</option>
            {Object.entries(NODE_BACKGROUND_EFFECTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select><ChevronDown size={14} aria-hidden="true"/>
        </span>
      </label>
      {error && <p className="error-text" role="alert">当前无法保存节点外观，请稍后重试。</p>}
      <footer className="action-confirm-buttons">
        {appearance && <button type="button" className="btn node-appearance-reset" onClick={() => { setDraft({}); setSize(''); }}><RotateCcw size={13} aria-hidden="true"/>恢复默认</button>}
        <button type="button" className="btn" onClick={onClose}>取消</button>
        <button type="submit" className="btn btn-primary">保存</button>
      </footer>
    </form>
  </div>, document.body);
}
