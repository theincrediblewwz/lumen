import { describe, expect, it } from 'vitest';
import type { BoardNode } from '../api';
import { namedHeatRelations } from './heatRelations';

const node = (id: string, named = false): BoardNode => ({
  id, title: id, x: 0, y: 0, w: 220, docs: [], created_at: '', updated_at: '',
  ...(named ? { heatLabel: { name: id, color: '#00ab70', fontSize: 17 } } : {}),
});
const edge = (from: string, to: string, directed = true) => ({ from, to, directed });

describe('heat overview directions', () => {
  it('keeps neighboring named stops, follows forks and ignores related-only or hidden routes', () => {
    const nodes = [node('a', true), node('u'), node('v'), node('b', true), node('c', true), node('d', true), node('e', true)];
    const edges = [
      edge('a', 'u'), edge('u', 'v'), edge('v', 'u'), edge('v', 'a'),
      edge('v', 'b'), edge('u', 'b'), edge('b', 'c'), edge('u', 'd'),
      edge('c', 'e', false), edge('d', 'hidden'), edge('hidden', 'e'),
    ];
    expect(namedHeatRelations(nodes, edges)).toEqual(expect.arrayContaining([
      { from: 'a', to: 'b' }, { from: 'a', to: 'd' }, { from: 'b', to: 'c' },
    ]));
    expect(namedHeatRelations(nodes, edges)).toHaveLength(3);
  });

  it('keeps reciprocal directions and terminates on named cycles', () => {
    const nodes = [node('a', true), node('b', true)];
    expect(namedHeatRelations(nodes, [edge('a', 'b'), edge('b', 'a'), edge('b', 'b')])).toEqual([
      { from: 'a', to: 'b' }, { from: 'b', to: 'a' },
    ]);
  });
});
