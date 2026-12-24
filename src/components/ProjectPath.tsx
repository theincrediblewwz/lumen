import { ChevronDown, ChevronRight, Ellipsis, FolderTree } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { ProjectMeta } from '../api';
import { motionDisabled } from '../canvas/cameraMotion';

export function ProjectPath({ path, board, fullscreen, onNavigate, onCopy, onMenu }: {
  path: ProjectMeta[];
  board?: string;
  fullscreen: boolean;
  onNavigate: (id: string | null) => void;
  onCopy: (path: string) => void;
  onMenu: (event: MouseEvent, path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [clipped, setClipped] = useState(false);
  const segments = [{ id: null, name: '项目首页' }, ...path];
  if (board !== undefined) segments.push({ id: null, name: board });
  const route = JSON.stringify(segments);
  const fullPath = segments.map(segment => segment.name).join(' / ');

  useLayoutEffect(() => { setOpen(false); }, [route, fullscreen]);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    const outside = (event: Event) => {
      if (!wrapper.current?.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('.ctx-menu')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss();
      trigger.current?.focus({ preventScroll: true });
    };
    // Capture outside presses even on the canvas, where dragging stops propagation.
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', outside, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [open]);

  const measure = (viewport: HTMLDivElement) => {
    setClipped(viewport.scrollLeft > 1);
    atEnd.current = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft <= 1;
  };

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!open || !viewport || !items.current) return;
    const position = () => {
      if (atEnd.current) viewport.scrollLeft = viewport.scrollWidth;
      measure(viewport);
    };
    atEnd.current = true;
    position();
    const resize = new ResizeObserver(position);
    resize.observe(viewport);
    resize.observe(items.current);
    return () => resize.disconnect();
  }, [open, route]);

  return (
    <div className="project-path-picker" ref={wrapper}>
      <button type="button" ref={trigger} className="titlebar-btn project-path-toggle"
        aria-label="当前路径" aria-expanded={open} aria-controls={id}
        title={open ? '收起当前路径' : '查看当前路径，点击层级可跳转'}
        onClick={() => setOpen(value => !value)}>
        <FolderTree size={16} aria-hidden="true" />
        <span>当前路径</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      <nav id={id} aria-hidden={!open} className={`project-path${clipped ? ' is-clipped' : ''}`} aria-label="项目路径" onContextMenu={event => onMenu(event, fullPath)}>
        {clipped && <button type="button" className="project-path-start" title="查看路径开头" aria-label="查看路径开头"
          onClick={event => {
            if (event.detail === 0) items.current?.querySelector('button')?.focus({ preventScroll: true });
            scroll.current?.scrollTo({ left: 0, behavior: motionDisabled() ? 'instant' : 'smooth' });
          }}><Ellipsis size={15} aria-hidden="true" /></button>}
        <div className="project-path-scroll" ref={scroll} onScroll={event => measure(event.currentTarget)}>
          <div className="project-path-items" ref={items}>
            {segments.map(({ id, name }, index) => (
              <div className="project-path-segment" key={id ?? (index ? 'board' : 'home')}>
                {index > 0 && <ChevronRight size={14} aria-hidden="true" />}
                {index === segments.length - 1
                  ? <button type="button" aria-current="page" title={`复制完整路径 · ${fullPath}`} onClick={() => { setOpen(false); onCopy(fullPath); }}>{name}</button>
                  : <button type="button" title={name} onClick={() => { setOpen(false); onNavigate(id); }}>{name}</button>}
              </div>
            ))}
          </div>
        </div>
      </nav>
    </div>
  );
}
