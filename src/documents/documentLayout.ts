import { DOCUMENT_ROOT, type DocumentOutline, type Section } from './structure';
import type { Rect, Vec2 } from '../canvas/CanvasEngine';

export type SectionCard = Rect & { section: Section };
export const SECTION_HEADER_HEIGHT = 64;

export function previewHeight(body: string): number {
  const text = body.trim();
  if (!text) return 0;
  // Estimate the whole section for cards outside the viewport. Live cards report their rendered height.
  let rows = 0;
  for (const [line] of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    if (line) rows += Math.max(.5, Math.ceil(line.trimEnd().length / 40));
  }
  return Math.max(36, 18 + rows * 22);
}

export function layoutDocument(outline: DocumentOutline, collapsed: ReadonlySet<string>, details: boolean,
  bodyHeight: (section: Section) => number, offsets: Record<string, Vec2>, vertical = false): SectionCard[] {
  const width = details ? 460 : 286;
  const gutter = details ? 128 : 112;
  const spacing = details ? 44 : 32;
  const cards: SectionCard[] = [];
  // Lay out along the growth axis and stack siblings across it. Text always stays upright.
  function place(id: string, depth: number, top: number): { span: number; center: number } {
    const section = outline.byId.get(id)!;
    const height = SECTION_HEADER_HEIGHT + (details ? bodyHeight(section) : 0);
    const span = vertical ? width : height;
    const advance = vertical ? height : width;
    const card = { x: 0, y: 0, width, height, section };
    cards.push(card);
    const children = collapsed.has(id) ? [] : section.children;
    let end = top;
    let first: number | undefined;
    let last: number | undefined;
    for (const child of children) {
      const next = place(child, depth + advance + gutter, end);
      first ??= next.center;
      last = next.center;
      end += next.span + spacing;
    }
    const total = Math.max(span, end - top - spacing);
    const center = first !== undefined && last !== undefined ? Math.min((first + last) / 2, vertical ? Infinity : first + 120) : top + span / 2;
    const across = Math.max(top, Math.min(center - span / 2, top + total - span));
    const offset = offsets[id];
    card.x = (vertical ? across : depth) + (offset?.x ?? 0);
    card.y = (vertical ? depth : across) + (offset?.y ?? 0);
    return { span: total, center: across + span / 2 };
  }
  place(DOCUMENT_ROOT, 0, 0);
  return cards;
}

function transpose({ x, y, width, height }: Rect): Rect {
  return { x: y, y: x, width: height, height: width };
}

/** Vertical braces use the same SVG path with transposed axes. Culling always uses world bounds. */
export function sectionConnections(cards: SectionCard[], vertical = false): { id: string; path: string; bounds: Rect }[] {
  if (vertical) {
    const rotated = cards.map(card => ({ ...transpose(card), section: card.section }));
    return sectionConnections(rotated).map(edge => ({ ...edge, bounds: transpose(edge.bounds) }));
  }
  const byId = new Map(cards.map(card => [card.section.id, card]));
  return cards.flatMap(parent => {
    const children = parent.section.children.flatMap(id => {
      const card = byId.get(id);
      return card ? [card] : [];
    });
    if (!children.length) return [];
    const x = parent.x + parent.width;
    const center = parent.y + parent.height / 2;
    const ys = children.map(child => child.y + child.height / 2);
    const top = ys.reduce((a, b) => Math.min(a, b), Infinity);
    const bottom = ys.reduce((a, b) => Math.max(a, b), -Infinity);
    const childLeft = children.reduce((left, child) => Math.min(left, child.x), Infinity);
    const left = Math.min(x, childLeft);
    const right = children.reduce((right, child) => Math.max(right, child.x), x);
    const bounds = { x: left, y: Math.min(top, center), width: right - left, height: Math.max(bottom, center) - Math.min(top, center) };
    if (children.length === 1) return [{ id: parent.section.id, bounds, path: `M ${x} ${center} L ${children[0].x} ${top}` }];
    const spine = (x + childLeft) / 2;
    const curl = Math.min(13, (bottom - top) / 4);
    const middle = Math.max(top + curl * 2, Math.min(bottom - curl * 2, center));
    const brace = `M ${spine + 11} ${top} Q ${spine} ${top} ${spine} ${top + curl} V ${middle - curl} Q ${spine} ${middle} ${spine - 12} ${middle} Q ${spine} ${middle} ${spine} ${middle + curl} V ${bottom - curl} Q ${spine} ${bottom} ${spine + 11} ${bottom}`;
    const trunk = `M ${x} ${center} C ${(x + spine - 12) / 2} ${center}, ${(x + spine - 12) / 2} ${middle}, ${spine - 12} ${middle}`;
    const ends = children.map((child, index) => `M ${spine + (ys[index] === top || ys[index] === bottom ? 11 : 0)} ${ys[index]} H ${child.x}`).join(' ');
    return [{ id: parent.section.id, bounds, path: `${trunk} ${brace} ${ends}` }];
  });
}
