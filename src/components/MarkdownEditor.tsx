import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { foldGutter, foldKeymap } from '@codemirror/language';
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { markdownSourceFolding, updateMarkdownSource } from '../documents/editorSource';
import { documentPreviewSource, editorText } from '../documents/structure';
import type { LinkReferences } from '../reader/engine';
import { MarkdownView } from './MarkdownView';
import { useSelectionHighlight } from './SelectionHighlight';

const externalChange = Annotation.define<boolean>();
const formatting = [
  ['粗体', 'B', '**', '**'], ['斜体', 'I', '*', '*'], ['标题', 'H', '## ', ''], ['列表', '•', '- ', ''],
  ['引用', '❯', '> ', ''], ['代码', '<>', '`', '`'], ['代码块', '```', '\n```\n', '\n```\n'],
  ['链接', '↗', '[', '](https://example.com)'], ['公式', '∑', '$', '$'], ['块公式', '∫', '\n$$\n', '\n$$\n'],
] as const;

function format(view: EditorView, before: string, after = '', fallback = '文字') {
  if (view.state.readOnly) return false;
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to) || fallback;
  view.dispatch({ changes: { from, to, insert: before + text + after },
    selection: { anchor: from + before.length, head: from + before.length + text.length }, scrollIntoView: true });
  view.focus();
  return true;
}

export function MarkdownEditor({ value, onChange, label = 'Markdown正文', compact = false, disabled = false, autoFocus = false, onSave, references }: {
  value: string; onChange: (value: string) => void; label?: string; compact?: boolean; disabled?: boolean;
  autoFocus?: boolean; onSave?: () => void; references?: LinkReferences;
}) {
  const area = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>();
  const source = useRef(value);
  const [mode, setMode] = useState<'split' | 'write' | 'read'>('split');
  const highlight = useSelectionHighlight();
  const callbacks = useRef({ onChange, onSave, select: highlight.onMouseSelection });
  const [attributes] = useState(() => new Compartment());
  const sourceAttributes = useMemo(() => [EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled),
    EditorView.contentAttributes.of({ 'aria-label': label, 'aria-disabled': String(disabled), spellcheck: 'false' })], [label, disabled]);
  const initialAttributes = useRef(sourceAttributes);
  const deferred = useDeferredValue(value);
  const preview = useMemo(() => documentPreviewSource(deferred), [deferred]);

  useLayoutEffect(() => { callbacks.current = { onChange, onSave, select: highlight.onMouseSelection }; });
  useLayoutEffect(() => {
    if (!area.current) return;
    const view = new EditorView({
      parent: area.current,
      doc: editorText(source.current),
      extensions: [
        attributes.of(initialAttributes.current), EditorView.lineWrapping, history(), lineNumbers(),
        EditorState.phrases.of({ 'Fold line': '收起章节', 'Unfold line': '展开章节', 'folded code': '已收起的章节', 'unfold': '展开章节' }),
        markdownSourceFolding, foldGutter({ openText: '▾', closedText: '▸' }),
        keymap.of([
          { key: 'Mod-b', run: view => format(view, '**', '**') },
          { key: 'Mod-i', run: view => format(view, '*', '*') },
          { key: 'Mod-s', run: () => { callbacks.current.onSave?.(); return true; } },
          { key: 'Tab', run: view => {
            if (view.state.readOnly) return false;
            const { from, to } = view.state.selection.main;
            view.dispatch({ changes: { from, to, insert: '  ' }, selection: { anchor: from + 2 }, scrollIntoView: true });
            return true;
          } },
          ...historyKeymap, ...defaultKeymap, ...foldKeymap,
        ]),
        EditorView.updateListener.of(update => {
          if (!update.docChanged || update.transactions.some(transaction => transaction.annotation(externalChange))) return;
          source.current = updateMarkdownSource(source.current, update.startState.doc, update.state.doc, update.changes);
          callbacks.current.onChange(source.current);
        }),
        EditorView.domEventHandlers({
          beforeinput: (event, view) => {
            // WebKit can leave a blank DOM line after replacing a multiline selection.
            if (event.inputType !== 'insertText' || event.isComposing || !event.cancelable || event.data === null || view.state.readOnly) return false;
            const { from, to } = view.state.selection.main;
            if (view.state.doc.lineAt(from).number === view.state.doc.lineAt(to).number) return false;
            view.dispatch(view.state.replaceSelection(event.data), { userEvent: 'input.type', scrollIntoView: true });
            return true;
          },
          mouseup: (event, view) => {
            callbacks.current.select(event, () => {
              if (!view.hasFocus || view.state.readOnly) return;
              const { doc, selection } = view.state;
              const { from, to } = selection.main;
              return { field: view.contentDOM, text: doc.sliceString(from, to), replace: text => {
                if (view.state.doc !== doc || view.state.readOnly) return;
                view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true });
                view.focus();
              } };
            });
          },
        }),
      ],
    });
    editor.current = view;
    if (autoFocus) view.focus();
    return () => { editor.current = undefined; view.destroy(); };
  }, [attributes, autoFocus]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || source.current === value) return;
    source.current = value;
    const current = view.state.doc;
    const next = editorText(value);
    if (current.toString() !== next) view.dispatch({ changes: { from: 0, to: current.length, insert: next },
      annotations: [externalChange.of(true), Transaction.addToHistory.of(false)] });
  }, [value]);

  useLayoutEffect(() => {
    editor.current?.dispatch({ effects: attributes.reconfigure(sourceAttributes) });
  }, [attributes, sourceAttributes]);

  return <div className={`markdown-editor${compact ? ' is-compact' : ''}`} onPointerDown={event => event.stopPropagation()}>
    <div className="md-editor-toolbar" role="toolbar" aria-label={`${label}格式`}>
      {formatting.map(([title, text, before, after]) => <button key={title} type="button" title={title} aria-label={title}
        disabled={disabled} onMouseDown={event => event.preventDefault()}
        onClick={() => { if (editor.current && mode !== 'read') format(editor.current, before, after, title === '公式' ? '\\nu' : '文字'); }}>{text}</button>)}
      <span className="md-editor-modes">{([['write', '编辑'], ['split', '分栏'], ['read', '预览']] as const).map(([id, text]) =>
        <button type="button" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{text}</button>)}</span>
    </div>
    <div className={`md-editor-body mode-${mode}`}>
      <div ref={area} className="md-editor-source" hidden={mode === 'read'} />
      {mode !== 'write' && <div className="md-editor-preview" aria-label={`${label}实时预览`}>
        <MarkdownView value={preview || '开始写作，预览会显示在这里。'} references={references} foldHeadings />
      </div>}
    </div>
    {mode !== 'read' && highlight.menu}
  </div>;
}
