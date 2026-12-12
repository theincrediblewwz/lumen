import { expect, it } from 'vitest';
import { previewHeight } from './documentLayout';
import { readDocumentPresentation } from './documentPresentation';
import { DOCUMENT_ROOT, parseDocumentOutline } from './structure';

const importOutline = parseDocumentOutline(Array.from({ length: 30 }, (_, index) =>
  '#'.repeat(index + 1) + ' 章节 ' + (index + 1)).join('\n\n'));
const second = importOutline.sections[2].id;

it('unfolds deep new boards and migrates the old automatic folds without moving the saved camera', () => {
  expect(readDocumentPresentation(null, importOutline)).toMatchObject({ details: false, vertical: false, panOnText: false, collapsed: [] });
  const view = { x: -120, y: 187, zoom: .83 };
  const automatic = importOutline.sections.filter(section => section.level >= 2 && section.children.length > 0).map(section => section.id);
  const previous = readDocumentPresentation(JSON.stringify({
    view, collapsed: automatic, bodyHeights: { [second]: 220 },
  }), importOutline);
  expect(previous).toMatchObject({ view, details: false, collapsed: [], bodyHeights: {} });
});

it('retains deliberate folds, measured long bodies and named colors for the current document only', () => {
  const heatLabel = { name: '深层章节', color: '#67bbcd', fontSize: 21 };
  const persisted = readDocumentPresentation(JSON.stringify({
    version: 2, details: true, vertical: true, panOnText: true, collapsed: [second, 'missing'],
    marks: { [second]: { color: '#e0503a', heatLabel }, [DOCUMENT_ROOT]: { color: 'invalid' }, missing: { heatLabel } },
    bodyHeights: { [second]: 2100 },
  }), importOutline);
  expect(persisted).toMatchObject({ details: true, vertical: true, panOnText: true, collapsed: [second], bodyHeights: { [second]: 2100 } });
  expect(persisted.marks).toEqual({ [second]: { color: '#e0503a', heatLabel } });
  expect(readDocumentPresentation(JSON.stringify({ collapsed: [second] }), importOutline).collapsed).toEqual([second]);
  expect(previewHeight('章节正文\n\n'.repeat(90))).toBeGreaterThan(2000);
});
