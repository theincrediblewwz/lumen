import { cellEdge, resizeChecklist, type ListGrip } from './checklistSizing';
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

it('keeps small cells editable between the grab strips at any zoom', () => {
  const box = { left: 10, top: 20, right: 40, bottom: 36, width: 30, height: 16 };
  expect(cellEdge(box, 25, 28)).toBe('');
  expect(cellEdge(box, 39, 28)).toBe('e');
  expect(cellEdge(box, 11, 21)).toBe('nw');
  expect(cellEdge(box, 31, 35)).toBe('s');
  expect(cellEdge(box, 34, 35)).toBe('se');
});

it('moves a shared column edge in the second lane by the actual drag distance', () => {
  const checklist = blankList();
  const node = {
    id: 'test',
    title: '',
    x: 20,
    y: 50,
    w: listWidth(checklist, 3),
    checklist,
    docs: [],
    created_at: '',
    updated_at: '',
  };
  const grip: ListGrip = {
    lane: 1,
    column: 1,
    widths: checklist.widths,
    rowId: checklist.rows[0].id,
    lanes: [[], [{ id: checklist.rows[0].id, height: 120, min: 80 }]],
  };
  const east = resizeChecklist(node, grip, 'e', 35, 40);
  expect(east.x).toBe(node.x - 35);
  expect(east.w).toBe(node.w + 70);
  expect(east.checklist?.widths).toEqual([88, 221, 122]);
  const nw = resizeChecklist(node, grip, 'nw', -20, 500);
  expect(nw).toMatchObject({ x: -20, y: 90, w: node.w + 40 });
  expect(nw.checklist?.rows[0].height).toBe(80);
  expect(nw.checklist?.rows[1].height).toBeUndefined();
  expect(checklist.rows[0].height).toBeUndefined();
  expect(checklist.widths).toEqual([88, 186, 122]);
});

it('continues each ink ray from the measured tip through the card edge towards the target or first bend', () => {
  for (const zoom of [0.5, 1, 2]) {
    for (const control of [undefined, { x: -70, y: 200 }, { x: 170, y: -80 }]) {
      const [{ geo }] = layoutEdgeLayer(
        new Map([
          ['a', { x: 10, y: 40, w: 300, h: 200 }],
          ['b', { x: 500, y: 640, w: 160, h: 120 }],
        ]),
        [
          {
            from: 'a',
            to: 'b',
            id: 'ink',
            origin: { key: 'stroke', y: 0.1 },
            inkTip: { x: 0.4, y: 0.65 },
            route: control ? { kind: 'bent', control } : undefined,
          },
        ],
        zoom,
      );
      const exit = { x: geo.start.x / zoom, y: geo.start.y / zoom };
      const next = control ?? { x: 580, y: 700 };
      expect((exit.x - 130) * (next.y - 170) - (exit.y - 170) * (next.x - 130)).toBeCloseTo(0);
      expect(
        Math.min(
          Math.abs(exit.x - 10),
          Math.abs(exit.x - 310),
          Math.abs(exit.y - 40),
          Math.abs(exit.y - 240),
        ),
      ).toBeCloseTo(0);
    }
  }
});

it('独立待办与清单外观互不干扰，不给旧节点写入默认值', () => {
  expect(readNodeAppearance({})).toBeUndefined();
  for (const taskStyle of ['sky', 'mint', 'amber']) {
    expect(readNodeAppearance({ taskStyle, fontSize: 20 })).toEqual({ taskStyle, fontSize: 20 });
  }
  for (const taskStyle of [0, 1, 'other', 'constructor', '__proto__', null]) {
    expect(readNodeAppearance({ taskStyle, listStyle: 1 })).toEqual({ listStyle: 1 });
  }
});
