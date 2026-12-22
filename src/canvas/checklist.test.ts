import { expect, it } from 'vitest';
import { fitImage, blankList, listWidth } from '../components/Checklist';
import { readNodeAppearance } from './nodeAppearance';
import { layoutEdgeLayer } from './edgeRouting';
it('keeps four checklist skins and expands the row and column for large images', () => {
  for (let i = 0; i < 4; i++) expect(readNodeAppearance({ listStyle: i })).toEqual({ listStyle: i });
  expect(readNodeAppearance({ listStyle: 4 })).toBeUndefined();
  const d = blankList(),
    w = listWidth(d);
  const [width, height] = fitImage(1300, 900);
  d.widths[1] = width;
  expect(listWidth(d)).toBeGreaterThan(w);
  expect(height).toBeGreaterThan(300);
  expect(listWidth(d, 3)).toBeGreaterThan(listWidth(d) * 1.8);
});
it('routes the origin at its annotation height across zoom levels', () => {
  for (const zoom of [0.6, 1, 2]) {
    const edges = layoutEdgeLayer(
      new Map([
        ['a', { x: 0, y: 10, w: 220, h: 200 }],
        ['b', { x: 500, y: 80, w: 150, h: 80 }],
      ]),
      [{ from: 'a', to: 'b', id: 'link', origin: { key: 'stroke', y: 0.25 } }],
      zoom,
    );
    expect(edges[0].geo.start.y).toBeCloseTo(60 * zoom, 1);
  }
});
