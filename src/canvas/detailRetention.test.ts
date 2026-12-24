import {expect, it} from 'vitest';
import type {BoardNode} from '../api';
import {retainedCards} from './detailRetention';

const cards = Array.from({length: 650}, (_, index) => ({
  id: String(index), title: '公式 $a^2$', docs:[]
} as unknown as BoardNode));

it('bounds retained work while keeping the selected card available', () => {
  expect(retainedCards(cards,null)).toHaveLength(360);
  const rich = retainedCards(cards.map(node=>({...node, summary:'正文'})),'649');
  expect(rich).toHaveLength(65);
  expect(rich.at(-1)).toBe('649');
  expect(retainedCards(cards.map(node=>({...node,title:'式'.repeat(4000)})),null)).toHaveLength(9);
});
