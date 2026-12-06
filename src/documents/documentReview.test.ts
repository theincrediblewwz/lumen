import { expect, it } from 'vitest';
import { layoutDocument, previewHeight } from './documentLayout';
import { reconcileDocumentLayout, reviewChanges } from './documentReview';
import { parseDocumentOutline, sectionBody } from './structure';

it('retains the visible card positions, expanded detail heights and branch folds after a returned draft', async () => {
  const before = '\uFEFF# 论文\r\n\r\n## 方法\r\n公式 $x^2$。\r\n\r\n### 推导\r\n子章节。\r\n\r\n## 结果\r\n保留公式。\r\n';
  const after = before.replace('公式 $x^2$。', '补充多行说明。\r\n\r\n公式 $x^3$。').replace('## 结果', '## 主要结果') + '\r\n## 注记\r\n补充内容。\r\n';
  const old = parseDocumentOutline(before), next = parseDocumentOutline(after);
  const method = old.sections.find(section => section.title === '方法')!;
  const result = old.sections.find(section => section.title === '结果')!;
  const oldState = { collapsed: new Set([method.id]), offsets: { [method.id]: { x: 48, y: 64 }, [result.id]: { x: 10, y: 83 } },
    bodyHeights: {}, selected: result.id };
  const changes = await reviewChanges(before, after);
  const restored = reconcileDocumentLayout(before, after, old, next, changes, true, oldState);
  const original = layoutDocument(old, oldState.collapsed, true, section => previewHeight(sectionBody(before, section)), oldState.offsets);
  const current = layoutDocument(next, restored.layout.collapsed, true,
    section => restored.layout.bodyHeights[section.id] ?? previewHeight(sectionBody(after, section)), restored.layout.offsets);
  const rectangle = ({ x, y, width, height }: (typeof original)[number]) => ({ x, y, width, height });
  for (const card of original) {
    const id = restored.sections.get(card.section.id);
    expect(id).toBeDefined();
    expect(rectangle(current.find(card => card.section.id === id)!)).toEqual(rectangle(card));
  }
  expect(restored.layout.collapsed).toEqual(new Set([restored.sections.get(method.id)]));
  expect(restored.layout.selected).toBe(next.sections.find(section => section.title === '主要结果')!.id);
  expect(current.some(card => card.section.title === '推导')).toBe(false);
  expect(current.some(card => card.section.title === '注记')).toBe(true);
  expect(changes.filter(change => !change.removed).flatMap(change => change.value).join('')).toBe(after);
});
