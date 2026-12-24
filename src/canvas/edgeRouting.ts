import { bentGeometry, borderPoint, boxCenter, edgeGeometry, segmentHitsBox, type Box, type EdgeGeometry, type Pt } from './geometry';

export const EDGE_LABEL_MAX_WIDTH = 360;

export function edgeCaptionWidth(label: string): number {
  return Math.min(EDGE_LABEL_MAX_WIDTH, Math.max(...label.split('\n').map(line => Array.from(line).length)) * 14) + 16;
}

export function edgeLabelLines(label: string): string[] {
  const lines: string[] = [];
  for (const paragraph of label.split('\n')) {
    const chars = Array.from(paragraph);
    if (!chars.length) lines.push('');
    for (let i = 0; i < chars.length; i += 22) lines.push(chars.slice(i, i + 22).join(''));
  }
  return lines;
}

interface RoutingEdge {
  inkTip?: Pt;
  origin?:{key:string;y:number};
  id: string;
  from: string;
  to: string;
  label?: string | null;
  route?: { kind: 'straight' | 'bent'; control?: Pt };
}

type LaidEdge = EdgeGeometry & { labelPoint: Pt };
type LabelLane = { bottom: number; height: number; intervals: [number, number][] };

/** Captions can take a lane above crowded cards while the links keep their own shape. */
export function routeBoardEdges(boxes: Map<string, Box>, edges: RoutingEdge[], scale = 1): Map<string, LaidEdge> {
  const routes = new Map<string, LaidEdge>();
  const bands = new Map<number, LabelLane[]>();
  const straight = new Set(edges.filter(edge => edge.route?.kind !== 'bent').map(edge => `${edge.from}/${edge.to}`));
  const placeCaptions = boxes.size * edges.length <= 200000;
  for (const edge of edges) {
    const a = boxes.get(edge.from), b = boxes.get(edge.to);
    if (!a || !b) continue;
    if (edge.inkTip) {
      // Continue the same ray through the card border. A bent link aims at
      // its first bend, not at the destination hidden behind that bend.
      const tip = { x: a.x + a.w * edge.inkTip.x, y: a.y + a.h * edge.inkTip.y };
      const control = edge.route?.kind === 'bent' ? edge.route.control : undefined;
      const exit = borderPoint(a, control ?? boxCenter(b), tip);
      const port = (box: Box, target: Pt) => box === a ? exit : borderPoint(box, target);
      const geo = control ? bentGeometry(a, b, control, scale, port)
        : edgeGeometry(a, b, 0, box => box === a ? exit : borderPoint(b, tip));
      routes.set(edge.id, { ...geo, labelPoint: geo.mid });
      continue;
    }
    if(edge.origin&&Number.isFinite(edge.origin.y)){
      const src={x:a.x+(b.x+b.w/2>=a.x+a.w/2?a.w:0),y:a.y+a.h*edge.origin.y,w:.01,h:.01}
      const geo=edge.route?.kind==='bent'&&edge.route.control?bentGeometry(src,b,edge.route.control,scale):edgeGeometry(src,b)
      routes.set(edge.id,{...geo,labelPoint:geo.mid});continue
    }
    const opposing = edge.from !== edge.to && straight.has(`${edge.to}/${edge.from}`);
    const normal = edge.route?.kind === 'bent' && edge.route.control
      ? bentGeometry(a, b, edge.route.control, scale)
      : edgeGeometry(a, b, opposing ? 8 * scale : 0);
    routes.set(edge.id, { ...normal, labelPoint: normal.mid });
    if (!placeCaptions || !edge.label || edge.from === edge.to || edge.route?.kind === 'bent') continue;
    if (a.y >= b.y + b.h || b.y >= a.y + a.h) {
      // Vertical siblings can straddle another card after arranging a tree.
      // Stay on the original shaft and use the gap on the destination side.
      // Reverse links consequently occupy the other gap.
      if (Math.abs(normal.start.x - normal.end.x) > scale) continue;
      const { x, y } = normal.mid;
      const direction = Math.sign(normal.end.y - normal.start.y);
      const clearance = (Math.max(14, edgeLabelLines(edge.label).length * 9 + 6) + 6) * scale;
      for (const box of boxes.values()) {
        if (box === a || box === b || x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) continue;
        const next = direction > 0 ? box.y + box.h + clearance : box.y - clearance;
        if ((normal.end.y - next) * direction > clearance) {
          routes.set(edge.id, { ...normal, labelPoint: { x, y: next } });
        }
        break;
      }
      continue;
    }
    const lines = edgeLabelLines(edge.label);
    const captionWidth = edgeCaptionWidth(edge.label) * scale;
    const gap = Math.max(b.x - a.x - a.w, a.x - b.x - b.w);
    const obstructed = [...boxes].some(([id, box]) => id !== edge.from && id !== edge.to
      && segmentHitsBox(normal.start, normal.end, box, 8 * scale));
    if (!obstructed && gap >= captionWidth && !opposing) continue;

    const x1 = a.x + a.w / 2, x2 = b.x + b.w / 2, mid = (x1 + x2) / 2;
    const width = (Math.max(24, ...lines.map(line => Array.from(line).length * 12)) + 16) * scale;
    const height = Math.max(24, lines.length * 16 + 12) * scale;
    const interval: [number, number] = [Math.min(x1, x2, mid - width / 2) - 8 * scale, Math.max(x1, x2, mid + width / 2) + 8 * scale];
    let top = Math.min(a.y, b.y);
    for (const box of boxes.values()) {
      if (box.y < Math.max(a.y + a.h, b.y + b.h) && box.y + box.h > Math.min(a.y, b.y)
        && box.x < interval[1] && box.x + box.w > interval[0]) top = Math.min(top, box.y);
    }
    const key = Math.round(top);
    const lanes = bands.get(key) ?? [];
    let lane = lanes.find(row => row.height >= height && row.intervals.every(([left, right]) => interval[1] < left || interval[0] > right));
    if (!lane) {
      const previous = lanes.at(-1);
      lane = { bottom: previous ? previous.bottom + previous.height : 24 * scale, height, intervals: [] };
      lanes.push(lane);
      bands.set(key, lanes);
    }
    lane.intervals.push(interval);
    routes.set(edge.id, { ...normal, labelPoint: { x: mid, y: top - lane.bottom - height / 2 } });
  }
  return routes;
}

/** Keep caption lanes tied to the board when the viewport changes. */
export function layoutEdgeLayer<T extends RoutingEdge>(boxes: Map<string, Box>, edges: T[], zoom: number) {
  const scaledBoxes = new Map<string, Box>();
  for (const [id, { x, y, w, h }] of boxes) {
    scaledBoxes.set(id, { x: x * zoom, y: y * zoom, w: w * zoom, h: h * zoom });
  }
  const routes = routeBoardEdges(scaledBoxes, edges.map(edge => {
    const control = edge.route?.control;
    return control ? { ...edge, route: { ...edge.route, control: { x: control.x * zoom, y: control.y * zoom } } } : edge;
  }), zoom);
  return edges.flatMap(edge => {
    const geo = routes.get(edge.id);
    if (!geo) return [];
    const { start, end, mid, labelPoint } = geo;
    const left = Math.min(start.x, end.x, mid.x, labelPoint.x);
    const top = Math.min(start.y, end.y, mid.y, labelPoint.y);
    const right = Math.max(start.x, end.x, mid.x, labelPoint.x);
    const bottom = Math.max(start.y, end.y, mid.y, labelPoint.y);
    return [{ edge, geo, bounds: { x: left, y: top, w: right - left, h: bottom - top } }];
  });
}
