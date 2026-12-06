import { DOCUMENT_ROOT, type DocumentOutline, type Section } from './structure';
import type { Rect, Vec2 } from '../canvas/CanvasEngine';

export type SectionCard = Rect & { section: Section };

export function previewHeight(body: string): number {
  const text = body.trim();
  if (!text) return 0;
  const lines = text.split(/\r\n|\r|\n/, 12);
  const rows = lines.reduce((count, line) => count + (line ? Math.max(1, Math.ceil(line.length / 36)) : 0.5), 0);
  return Math.max(56, Math.min(220, 23 + rows * 23));
}

export function layoutDocument(outline: DocumentOutline, collapsed: ReadonlySet<string>, details: boolean,
  bodyHeight: (section: Section) => number, offsets: Record<string, Vec2>): SectionCard[] {
  const width = details ? 460 : 286;
  const gutter = details ? 128 : 112;
  const spacing = details ? 44 : 32;
  const cards: SectionCard[] = [];
  function place(id: string, x: number, top: number): { height: number; center: number } {
    const section = outline.byId.get(id)!;
    const height = 64 + (details ? bodyHeight(section) : 0);
    const index = cards.push({ x, y: top, width, height, section }) - 1;
    const children = collapsed.has(id) ? [] : section.children;
    let end = top;
    let first: number | undefined;
    let last: number | undefined;
    for (const child of children) {
      const next = place(child, x + width + gutter, end);
      first ??= next.center;
      last = next.center;
      end += next.height + spacing;
    }
    const total = Math.max(height, end - top - spacing);
    const center = first !== undefined && last !== undefined ? Math.min((first + last) / 2, first + 120) : top + height / 2;
    const y = Math.max(top, Math.min(center - height / 2, top + total - height));
    const offset = offsets[id];
    cards[index] = { x: x + (offset?.x ?? 0), y: y + (offset?.y ?? 0), width, height, section };
    return { height: total, center: y + height / 2 };
  }
  place(DOCUMENT_ROOT, 0, 0);
  return cards;
}

/** A shared brace keeps sibling order legible when reading left to right. */
export function sectionConnections(cards: SectionCard[]): { id: string; path: string; bounds: Rect }[] {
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
