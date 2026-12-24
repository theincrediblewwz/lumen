import { memo } from 'react';
import { EdgeLabel } from './EdgeLabel';

// Positions are local to their layer. Keep unchanged paths and captions out
// of reconciliation when just a few cards enter the overscan strip.
export const BoardLink = memo(function BoardLink({
  id, path, directed, inkColor, hidden, raised, midX, midY, onEdgeClick, startEdgeLabel, onEdgeContextMenu, beginEdgeRoute,
}: {
  id: string; path: string; directed: boolean; inkColor?: string; hidden: boolean;
  raised: boolean; midX: number; midY: number;
  onEdgeClick: (event: React.MouseEvent, id: string) => void;
  startEdgeLabel: (id: string) => void;
  onEdgeContextMenu: (event: React.MouseEvent, id: string) => void;
  beginEdgeRoute: (event: React.PointerEvent<SVGCircleElement>, id: string) => void;
}) {
  const arrow = inkColor ? 'lm-ink-' + inkColor.slice(1) : raised ? 'lm-arrow-sel' : 'lm-arrow';
  return <g className={`edge${raised ? ' is-selected' : hidden ? ' is-lifted' : ''}`}>
    {!raised && <path className="edge-hit" d={path} fill="none" stroke="transparent" strokeWidth={18}
      onClick={event => onEdgeClick(event, id)}
      onDoubleClick={event => { event.stopPropagation(); startEdgeLabel(id); }}
      onContextMenu={event => onEdgeContextMenu(event, id)}
      onPointerDown={event => event.stopPropagation()} />}
    <path className="edge-line" d={path} fill="none" pathLength={1}
      style={inkColor ? { stroke: inkColor, strokeWidth: raised ? 2.5 : 2, animation: 'none' } : undefined}
      markerEnd={directed ? `url(#${arrow})` : undefined} />
    {raised && <circle className="edge-route-handle" cx={midX} cy={midY} r={8} role="button"
      aria-label="拖动调整连线弯折" onPointerDown={event => beginEdgeRoute(event, id)} />}
  </g>;
});

type Hint = { id: string; x: number; y: number };
type CaptionProps = { label: string; x: number; y: number; zoom: number } & (
  | { hint: Hint; onReveal: (hint: Hint) => void }
  | { id: string; selected: boolean; onSelect: (id: string) => void; onEdit: (id: string) => void }
);

export const BoardCaption = memo(function BoardCaption(props: CaptionProps) {
  const { label, x, y, zoom } = props;
  if ('hint' in props) {
    const reveal = () => props.onReveal(props.hint);
    return <EdgeLabel label={label} x={x} y={y} zoom={zoom} panOnDrag onSelect={reveal} onEdit={reveal} />;
  }
  return <EdgeLabel label={label} x={x} y={y} zoom={zoom} selected={props.selected}
    onSelect={() => props.onSelect(props.id)} onEdit={() => props.onEdit(props.id)} />;
});
