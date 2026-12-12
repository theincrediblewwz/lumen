import type { BoardEdge, BoardNode } from '../api';
import { readHeatLabel } from './presentation';

export type HeatRelation = { from: string; to: string };

/** Trace each directed branch to its next named node, including through unnamed steps. */
export function namedHeatRelations(nodes: readonly Pick<BoardNode, 'id' | 'heatLabel'>[], edges: readonly Pick<BoardEdge, 'from' | 'to' | 'directed'>[]): HeatRelation[] {
  const named = new Set(nodes.filter(node => readHeatLabel(node.heatLabel)).map(node => node.id));
  if (named.size < 2) return [];
  const included = new Set(nodes.map(node => node.id));
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    if (!edge.directed || !included.has(edge.from) || !included.has(edge.to)) continue;
    const targets = outgoing.get(edge.from);
    if (targets) targets.push(edge.to);
    else outgoing.set(edge.from, [edge.to]);
  }

  const relations: HeatRelation[] = [];
  for (const from of named) {
    const visited = new Set([from]);
    const pending = [...(outgoing.get(from) ?? [])];
    while (pending.length) {
      const to = pending.pop()!;
      if (visited.has(to)) continue;
      visited.add(to);
      if (named.has(to)) {
        relations.push({ from, to });
        continue;
      }
      for (const next of outgoing.get(to) ?? []) pending.push(next);
    }
  }
  return relations;
}
