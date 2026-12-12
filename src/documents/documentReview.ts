import type { ArrayChange } from 'diff';
import type { Vec2 } from '../canvas/CanvasEngine';
import { layoutDocument, previewHeight } from './documentLayout';
import { DOCUMENT_ROOT, sectionBody, type DocumentOutline, type Section } from './structure';

export type DocumentChanges = ArrayChange<string>[];

export async function reviewChanges(before: string, after: string): Promise<DocumentChanges> {
  const { diffArrays } = await import('diff');
  const lines = (text: string) => text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
  const old = lines(before), next = lines(after);
  return new Promise(resolve => diffArrays<string>(old, next, { timeout: 240, callback: changes =>
    resolve(changes ?? [
      { value: old, count: old.length, added: false, removed: true },
      { value: next, count: next.length, added: true, removed: false },
    ]),
  }));
}

export type LayoutState = {
  collapsed: Set<string>;
  offsets: Record<string, Vec2>;
  bodyHeights: Record<string, number>;
  selected?: string;
};

function matchSections(before: string, after: string, old: DocumentOutline, next: DocumentOutline, changes: DocumentChanges) {
  const map = new Map([[DOCUMENT_ROOT, DOCUMENT_ROOT]]);
  const matched = new Set([DOCUMENT_ROOT]);
  const claim = (from: Section, to: Section) => { map.set(from.id, to.id); matched.add(to.id); };
  let oldOffset = 0, newOffset = 0, cursor = 1;
  for (const chunk of changes) {
    const length = chunk.value.reduce((size, line) => size + line.length, 0);
    if (!chunk.added) {
      while (cursor < old.sections.length && old.sections[cursor].start < oldOffset + length) {
        const from = old.sections[cursor++];
        if (chunk.removed) continue;
        const to = next.byId.get(`section-${newOffset + from.start - oldOffset}`);
        if (to && from.level === to.level && from.title === to.title) claim(from, to);
      }
      oldOffset += length;
    }
    if (!chunk.removed) newOffset += length;
  }

  function unique(items: Section[], key: (section: Section) => string | undefined) {
    const index = new Map<string, Section | null>();
    for (const section of items) {
      const label = key(section);
      if (label !== undefined) index.set(label, index.has(label) ? null : section);
    }
    return index;
  }
  function matchUnique(oldKey: (s: Section) => string | undefined, newKey: (s: Section) => string | undefined) {
    const source = unique(old.sections.filter(s => !map.has(s.id)), oldKey);
    const targets = unique(next.sections.filter(s => !matched.has(s.id)), newKey);
    for (const [key, from] of source) {
      const to = targets.get(key);
      if (from && to) claim(from, to);
    }
  }
  // Moved headings and headings on lines edited in place may lie outside a common diff run.
  const under = (parent: string | undefined, title: string) => parent ? JSON.stringify([parent, title]) : undefined;
  matchUnique(s => under(map.get(s.parent ?? ''), s.title), s => under(s.parent, s.title));
  matchUnique(s => s.title, s => s.title);
  matchUnique(s => {
    const body = sectionBody(before, s).trim();
    return body ? under(map.get(s.parent ?? ''), body) : undefined;
  }, s => {
    const body = sectionBody(after, s).trim();
    return body ? under(s.parent, body) : undefined;
  });

  // A renamed heading with revised prose can still be identified when its sibling slots are intact.
  for (const parent of old.sections) {
    const target = next.byId.get(map.get(parent.id) ?? '');
    if (!target || parent.children.length !== target.children.length) continue;
    const aligned = parent.children.every((id, i) => {
      const mapped = map.get(id);
      return mapped ? mapped === target.children[i] : !matched.has(target.children[i]);
    });
    if (!aligned) continue;
    parent.children.forEach((id, i) => {
      if (map.has(id)) return;
      const from = old.byId.get(id)!, to = next.byId.get(target.children[i])!;
      if (from.level === to.level) claim(from, to);
    });
  }
  return map;
}

export function reconcileDocumentLayout(before: string, after: string, old: DocumentOutline, next: DocumentOutline,
  changes: DocumentChanges, details: boolean, state: LayoutState, vertical = false): { layout: LayoutState; sections: Map<string, string> } {
  const { collapsed, offsets, bodyHeights, selected } = state;
  const sections = matchSections(before, after, old, next, changes);
  const following: LayoutState = { collapsed: new Set(), offsets: {}, bodyHeights: {}, selected: selected && sections.get(selected) };
  const oldHeight = (section: Section) => bodyHeights[section.id] ?? previewHeight(sectionBody(before, section));
  for (const [id, mapped] of sections) {
    if (collapsed.has(id)) following.collapsed.add(mapped);
    if (offsets[id]) following.offsets[mapped] = offsets[id];
    const height = oldHeight(old.byId.get(id)!);
    if (height > 0) following.bodyHeights[mapped] = height;
  }
  const fixed = new Map(layoutDocument(old, collapsed, details, oldHeight, offsets, vertical).flatMap(card => {
    const id = sections.get(card.section.id);
    return id ? [[id, card] as const] : [];
  }));
  const natural = layoutDocument(next, following.collapsed, details,
    section => following.bodyHeights[section.id] ?? previewHeight(sectionBody(after, section)), {}, vertical);
  const retained = new Set(sections.values());
  const newColumns = new Map(natural.filter(card => !retained.has(card.section.id)).map(card => [card.x, -Infinity]));
  for (const card of natural) {
    const position = fixed.get(card.section.id);
    if (!position) continue;
    following.offsets[card.section.id] = { x: position.x - card.x, y: position.y - card.y };
    for (const [x, bottom] of newColumns) {
      if (position.x < x + card.width && position.x + position.width > x) {
        newColumns.set(x, Math.max(bottom, position.y + card.height));
      }
    }
  }
  const gap = details ? 44 : 32;
  for (const card of natural) {
    if (retained.has(card.section.id)) continue;
    const y = Math.max(card.y, (newColumns.get(card.x) ?? -Infinity) + gap);
    if (y !== card.y) following.offsets[card.section.id] = { x: 0, y: y - card.y };
    newColumns.set(card.x, y + card.height);
  }
  return { layout: following, sections };
}
