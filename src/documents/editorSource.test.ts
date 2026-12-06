import { EditorState } from '@codemirror/state';
import { codeFolding, foldable, foldEffect, foldedRanges } from '@codemirror/language';
import { expect, it } from 'vitest';
import { markdownSourceFolding, updateMarkdownSource } from './editorSource';
import { editorText } from './structure';

const heading = (level: number, title: string) => `${'#'.repeat(level)} ${title}`;

it('folds a deep heading through its descendants and preserves the next sibling', () => {
  const source = ['## 开头', heading(12, '甲'), '正文甲', heading(30, '甲的详细内容'), '详细正文', heading(12, '乙'), '正文乙'].join('\n');
  const state = EditorState.create({ doc: source, extensions: [markdownSourceFolding, codeFolding()] });
  const line = state.doc.line(2);
  const range = foldable(state, line.from, line.to)!;
  expect(state.doc.sliceString(range.from, range.to)).toBe(`\n正文甲\n${heading(30, '甲的详细内容')}\n详细正文`);
  const folded = state.update({ effects: foldEffect.of(range) }).state;
  expect(folded.doc.toString()).toBe(source);
  const deep = folded.doc.line(4);
  const revised = folded.update({ changes: { from: deep.from + 12, to: deep.from + 30 } }).state;
  expect(foldedRanges(revised).size).toBe(0);
  expect(revised.doc.line(6).text).toBe(heading(12, '乙'));
});

it('retains a BOM and mixed original line endings outside the editor change', () => {
  const source = '\uFEFF# 标题\r\n段落\r另一个段落\n保留结尾';
  const state = EditorState.create({ doc: editorText(source) });
  const line = state.doc.line(2);
  const transaction = state.update({ changes: { from: line.to, insert: '\n新增' } });
  expect(updateMarkdownSource(source, state.doc, transaction.newDoc, transaction.changes)).toBe(
    '\uFEFF# 标题\r\n段落\r新增\r另一个段落\n保留结尾',
  );
});
