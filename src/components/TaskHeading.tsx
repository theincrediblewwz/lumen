import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

/** The appearance dialog uses the same first-line layout, without a live checkbox. */
export function TaskHeading({ done, onToggle, children }: {
  done: boolean;
  onToggle?: () => void;
  children: ReactNode;
}) {
  return <div className="task-heading" data-done={done}>
    <button className="task-toggle" type="button" role="checkbox" aria-checked={done}
      aria-label={done ? '标为未完成' : '标为已完成'} disabled={!onToggle}
      onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()} onClick={e => {
        e.stopPropagation();
        onToggle?.();
      }}>{done && <Check size="100%" strokeWidth={3} aria-hidden="true"/>}</button>
    {children}
  </div>;
}
