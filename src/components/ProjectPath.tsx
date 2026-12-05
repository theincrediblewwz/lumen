import { ChevronRight, Ellipsis } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { ProjectMeta } from '../api';
import { motionDisabled } from '../canvas/cameraMotion';

export function ProjectPath({ path, board, onNavigate, onCopy, onMenu }: {
  path: ProjectMeta[];
  board?: string;
  onNavigate: (id: string | null) => void;
  onCopy: (path: string) => void;
  onMenu: (event: MouseEvent, path: string) => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [clipped, setClipped] = useState(false);
  const segments = [{ id: null, name: '项目首页' }, ...path];
  if (board !== undefined) segments.push({ id: null, name: board });
  const route = JSON.stringify(segments);
  const fullPath = segments.map(segment => segment.name).join(' / ');

  const measure = (viewport: HTMLDivElement) => {
    setClipped(viewport.scrollLeft > 1);
    atEnd.current = viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft <= 1;
  };

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!viewport || !items.current) return;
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
  }, [route]);

  return (
    <nav className={`project-path${clipped ? ' is-clipped' : ''}`} aria-label="项目路径" onContextMenu={event => onMenu(event, fullPath)}>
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
                ? <button type="button" aria-current="page" title={`复制完整路径 · ${fullPath}`} onClick={() => onCopy(fullPath)}>{name}</button>
                : <button type="button" title={name} onClick={() => onNavigate(id)}>{name}</button>}
            </div>
          ))}
        </div>
      </div>
    </nav>
  );
}
