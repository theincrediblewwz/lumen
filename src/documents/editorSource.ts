import { EditorState, type ChangeSet, type StateEffect, type Text } from '@codemirror/state';
import { foldService, foldedRanges, unfoldEffect } from '@codemirror/language';
import { parseDocumentOutline, sectionBody } from './structure';

type Range = { from: number; to: number };
const foldsByDocument = new WeakMap<Text, Map<number, Range>>();

function headingFolds(doc: Text): Map<number, Range> {
  const previous = foldsByDocument.get(doc);
  if (previous) return previous;
  const source = doc.toString();
  const folds = new Map<number, Range>();
  for (const section of parseDocumentOutline(source).sections) {
    if (!section.level || (!section.children.length && !sectionBody(source, section).trim())) continue;
    const heading = doc.lineAt(Math.max(section.start, section.bodyStart - 1));
    const end = source[section.end - 1] === '\n' ? section.end - 1 : section.end;
    if (heading.to < end) folds.set(heading.from, { from: heading.to, to: end });
  }
  foldsByDocument.set(doc, folds);
  return folds;
}

export const markdownSourceFolding = [
  foldService.of((state, start) => {
    const doc = state.doc;
    const line = doc.lineAt(start);
    // Setext titles fold from their underline. Other lines need no outline lookup.
    return /^\uFEFF? {0,3}[#=-]/.test(line.text) ? headingFolds(doc).get(line.from) ?? null : null;
  }),
  EditorState.transactionExtender.of(transaction => {
    if (!transaction.docChanged) return null;
    const previous = foldedRanges(transaction.startState);
    if (!previous.size) return null;
    const doc = transaction.newDoc;
    const effects: StateEffect<Range>[] = [];
    previous.between(0, transaction.startState.doc.length, (from, to) => {
      const range = { from: transaction.changes.mapPos(from, 1), to: transaction.changes.mapPos(to, -1) };
      if (range.from < range.to) {
        const match = headingFolds(doc).get(doc.lineAt(range.from).from);
        if (match?.from !== range.from || match.to !== range.to) effects.push(unfoldEffect.of(range));
      }
    });
    return effects.length ? { effects } : null;
  }),
];

/** Map editor changes back to the original line endings without touching hidden text. */
export function updateMarkdownSource(source: string, before: Text, after: Text, changes: ChangeSet): string {
  if (!source.includes('\r')) return after.toString();
  const endings = [...source.matchAll(/\r\n|\r|\n/g)];
  const rawOffset = (offset: number) => {
    const line = before.lineAt(offset);
    const previous = endings[line.number - 2];
    return (previous ? previous.index! + previous[0].length : 0) + offset - line.from;
  };
  const parts: string[] = [];
  let end = 0;
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    const newline = endings[before.lineAt(from).number - 1]?.[0] ?? endings.at(-1)?.[0] ?? '\n';
    parts.push(source.slice(end, rawOffset(from)), inserted.sliceString(0, inserted.length, newline));
    end = rawOffset(to);
  });
  parts.push(source.slice(end));
  return parts.join('');
}
