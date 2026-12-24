const { mainAction } = require('./titlebar-qa.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const output = process.env.LSQ_UI_EVIDENCE || 'output/playwright';

const firstBranch = '### 重名子节\r\n第一节自己读。\r\n\r\n#### 深入\r\n这是单独的后代。\r\n\r\n';
const original = '\uFEFF导言保留。\r\n\r\n# 方法\r\n方法主干。\r\n\r\n| 项 | 数值 |\r\n| --- | --- |\r\n| 示例 | $x^2$ |\r\n\r\n' +
  firstBranch + '### 重名子节\r\n第二节自己读。\r\n\r\n# 结果\r\n保持这份结尾。';

(async () => {
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, reducedMotion: 'reduce' });
    const checks = [], issues = [];
    page.on('pageerror', error => issues.push(error.message));
    await page.goto(`${base}/scripts/knowledge-ui-fixture.html?platform=macos&markdownBoardQA=1`);
    const menu = name => page.getByRole('menuitem', { name, exact: true });
    const tool = name => page.getByRole('button', { name, exact: true });
    const card = name => page.getByRole('article', { name, exact: true });
    const canvas = page.locator('.markdown-document-canvas');
    const directory = page.getByRole('complementary', { name: '文档目录' });
    const reader = page.getByRole('dialog', { name: '章节阅读' });
    const editor = page.getByRole('dialog', { name: /^Markdown编辑器/ });
    const sourceArea = page.getByRole('textbox', { name: '本节正文' });
    const editorText = () => sourceArea.evaluate(element => window.__fixtureMarkdownEditor(element).state.doc.toString());
    const write = async text => { await sourceArea.press('Meta+a'); await page.keyboard.insertText(text); };
    const recorded = () => page.evaluate(() => window.__fixtureExports.map(item => item.content));
    const readSection = async target => {
      await target.dblclick();
      await reader.waitFor();
      return reader.getByRole('region', { name: '本节正文' });
    };

    async function importDocument(text, title) {
      await page.evaluate(({ text, title }) => {
        window.__fixtureMarkdownSource = text;
        window.__fixtureDocumentFiles = `E:/synthetic/${title}.md`;
      }, { text, title });
      await mainAction(page, '导入');
      await menu('文档展开模式…').click();
      await canvas.waitFor();
      await page.getByRole('tab', { name: title, exact: true }).waitFor();
    }

    async function locate(name, index = 0) {
      if (!await directory.isVisible()) await tool('章节目录').click();
      await directory.getByRole('button', { name, exact: true }).nth(index).click();
      await canvas.locator('article.is-selected').waitFor();
      return canvas.locator('article.is-selected');
    }

    async function exportDocument(expected, count) {
      await tool('合成为 Markdown').click();
      await page.waitForFunction(count => window.__fixtureExports.length === count, count);
      assert.equal((await recorded()).at(-1), expected);
    }

    await importDocument(original, '结构笔记');
    await tool('与 AI 对话').click({ timeout: 5000 });
    await page.waitForFunction(() => window.__fixtureWindowOptions.some(o => o.url.includes('ai=1')), null, { timeout: 5000 });
    const opened = await page.evaluate(() => {
      const url = window.__fixtureWindowOptions.find(o => o.url.includes('ai=1')).url;
      const params = new URL(url, location.href).searchParams;
      const board = JSON.parse(localStorage.getItem('lumen.fixture-navigation')).boards.find(row => row.markdownDocument);
      return [params.get('project'), params.get('board'), params.get('name'), board.projectId, board.id];
    });
    assert.deepEqual(opened.slice(0, 3), [opened[3], opened[4], '结构笔记']);
    checks.push('The document canvas opens AI directly with the current project, board and title');

    assert.equal(await page.getByRole('img', { name: 'Markdown 文档白板' }).count(), 1);
    assert.equal(await tool('标题').getAttribute('aria-pressed'), 'true');
    assert.equal(await canvas.locator('.markdown-card-body').count(), 0);
    await exportDocument(original, 1);
    await locate('方法');
    await tool('详情').click();
    const preview = card('方法').locator('.markdown-card-body');
    await preview.locator('table').waitFor();
    await preview.getByText('方法主干。', { exact: true }).waitFor();
    await preview.locator('.katex').waitFor();
    assert.equal(await preview.locator('.katex').count(), 1);
    assert.doesNotMatch(await preview.textContent(), /第一节自己读|第二节自己读/);
    assert.ok((await canvas.locator('svg.markdown-branch-arrows path').evaluateAll(paths => paths.map(p => p.getAttribute('d')))).some(d => d.includes(' Q ')));
    const method = card('方法');
    assert.equal(await method.locator('.markdown-level-badge').textContent(), '1');
    await method.getByRole('button', { name: '收起子章节 方法', exact: true }).click();
    await method.getByRole('button', { name: '展开子章节 方法', exact: true }).waitFor();
    await method.getByRole('button', { name: '展开子章节 方法', exact: true }).click();
    checks.push('Import creates a marked document tab, starts in title mode, renders its own body in detail mode, and keeps a shared brace and collapsible branches');

    const chapterReader = await readSection(method.locator('.markdown-card-body').getByText('方法主干。', { exact: true }));
    assert.match(await chapterReader.textContent(), /方法主干/);
    assert.doesNotMatch(await chapterReader.textContent(), /第一节自己读|第二节自己读/);
    assert.equal(await editor.count(), 0);
    await reader.getByRole('button', { name: '编辑章节', exact: true }).click();
    const body = await editorText();
    assert.equal(body, original.slice(original.indexOf('方法主干。'), original.indexOf(firstBranch)).replaceAll('\r\n', '\n'));
    assert.doesNotMatch(body, /保留|第一节自己读|第二节自己读/);
    await editor.getByRole('textbox', { name: '章节标题' }).fill('实验方法');
    await write(body.replace('方法主干。', '方法主干已修订。'));
    await page.evaluate(() => { window.__fixtureMarkdownWriteFailure = true; });
    await editor.getByRole('button', { name: '保存并关闭' }).click();
    await editor.getByText('合成章节保存失败').waitFor();
    assert.match(await editorText(), /已修订/);
    await page.evaluate(() => { window.__fixtureMarkdownWriteFailure = false; });
    await editor.getByRole('button', { name: '保存并关闭' }).click();
    await editor.waitFor({ state: 'hidden' });
    const revised = original.replace('# 方法\r\n方法主干。', '# 实验方法\r\n方法主干已修订。');
    await exportDocument(revised, 2);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lumen.fixture-navigation')).boards.find(row => row.markdownDocument).markdownDocument.original), original);
    checks.push('Double-click opens a read-only section, its edit button opens just that source range, and saving protects the original bytes and failed edits');

    const branch = await locate('重名子节');
    await branch.locator('.markdown-card-body').getByText('第一节自己读。', { exact: true }).waitFor();
    await branch.click({ button: 'right' });
    await menu('删除分支…').click();
    await page.getByRole('alertdialog').getByRole('button', { name: '确认删除' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.markdown-outline button[title="重名子节"]').length === 1);
    await exportDocument(revised.replace(firstBranch, ''), 3);
    await tool('撤销章节修改').click();
    await page.waitForFunction(() => document.querySelectorAll('.markdown-outline button[title="重名子节"]').length === 2);
    await exportDocument(revised, 4);
    await locate('结果');
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'markdown-document-board.png'), animations: 'disabled' });

    await page.reload();
    await tool('Markdown 文档').dblclick();
    await tool('结构笔记').click();
    await canvas.waitFor();
    assert.equal(await tool('详情').getAttribute('aria-pressed'), 'true');
    await exportDocument(revised, 1);

    await locate('实验方法');
    const reviewCard = card('实验方法');
    await reviewCard.getByRole('button', { name: '收起子章节 实验方法', exact: true }).click();
    const handle = await reviewCard.locator('.markdown-card-title').boundingBox();
    await page.mouse.move(handle.x + 24, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 74, handle.y + handle.height / 2 + 24, { steps: 6 });
    await page.mouse.up();
    const canvasBounds = await canvas.boundingBox();
    await page.mouse.move(canvasBounds.x + 610, canvasBounds.y + 380);
    await page.mouse.wheel(0, -70);
    const geometry = () => reviewCard.evaluate(element => ({ bounds: [element.style.left, element.style.top, element.style.width, element.style.height],
      camera: element.closest('.markdown-canvas-world').style.transform,
      fold: element.querySelector('[aria-expanded]').getAttribute('aria-expanded') }));
    const originalView = await geometry();
    assert.equal(originalView.fold, 'false');
    const remote = revised.replace('方法主干已修订。', '从 TextCompare 回传的正文。\r\n\r\n追加一整段。');
    async function receiveReview(text, conflict) {
      await page.evaluate(async ({ text, conflict }) => {
        const { id, projectId, name } = JSON.parse(localStorage.getItem('lumen.fixture-navigation')).boards.find(row => row.markdownDocument);
        const { scope } = await window.__TAURI_INTERNALS__.invoke('project_canvas_read', { includeBoardIds: false });
        window.__fixtureReview = { id: crypto.randomUUID(), target: { projectId, boardId: id, scope }, name, text, conflict };
        void window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'lumen://markdown-bridge-incoming', payload: null });
      }, { text, conflict });
    }
    await receiveReview(remote, false);
    const review = page.getByRole('dialog', { name: '审阅回传修改' });
    await review.getByText('从 TextCompare 回传的正文。', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('lumen.fixture-navigation')).boards.find(row => row.markdownDocument).markdownDocument.edited), revised);
    await review.getByRole('button', { name: '确认更新正文' }).click();
    await review.waitFor({ state: 'hidden' });
    await exportDocument(remote, 2);
    assert.deepEqual(await geometry(), originalView);
    await receiveReview(remote + '\r\n另一份改稿。', true);
    await review.getByRole('alert').filter({ hasText: '两边都改过正文' }).waitFor();
    assert.equal(await review.getByRole('button', { name: '确认更新正文' }).isDisabled(), true);
    await review.getByRole('button', { name: '忽略回传' }).click();
    await review.waitFor({ state: 'hidden' });
    await exportDocument(remote, 3);
    assert.deepEqual(await geometry(), originalView);
    checks.push('Original-board review displays changes without writing, approval retains the moved card, zoom and fold state, and conflicting drafts leave the saved board untouched');

    await tool('返回项目首页').click();
    await tool('桌面夹').dblclick();
    await tool('合成学习白板').click();
    await page.locator('.board-canvas-live').waitFor();
    await tool('菜单').click();
    await menu('导出').click();
    assert.equal(await menu('合成为 Markdown…').count(), 0);
    await menu('Markdown · 保留层级').waitFor();
    await page.keyboard.press('Escape');
    checks.push('Deleting a branch removes only its source range, undo restores it exactly, reload preserves the draft, and ordinary whiteboards retain their export choices');

    const term = '\\sum_{i=1}^n \\lVert a_i \\rVert^2';
    const wide = '\\begin{aligned} F_1 &\\le ' + Array(6).fill(term).join(' + ') +
      ' \\\\ F_2 &\\le ' + Array(4).fill(term).join(' + ') + '\\end{aligned}';
    await importDocument('# 公式测试\n\n正文拖动。\n\n$$\n' + wide + '\n$$\n\n## 甲\n\n## 乙', '方向测试');
    await locate('公式测试');
    await tool('详情').click();
    const formula = card('公式测试').locator('.math-block');
    await formula.locator('.katex-html').waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('.markdown-card-body .math-block');
      const glyphs = el?.querySelector('.katex-html > .katex-base');
      return glyphs && el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1 &&
        glyphs.offsetWidth <= el.clientWidth && glyphs.offsetWidth > el.clientWidth * 0.75;
    }, null, { timeout: 4500 });
    await tool('纵向展开').click();
    const parent = await card('公式测试').boundingBox();
    const a = await card('甲').boundingBox(), b = await card('乙').boundingBox();
    assert.ok(a.y > parent.y + parent.height && a.x + a.width < b.x && a.y === b.y);
    await tool('阅读模式').click();
    const text = await card('公式测试').getByText('正文拖动。').boundingBox();
    await page.mouse.move(text.x+20, text.y+10);
    await page.mouse.down();
    await page.mouse.move(text.x+120, text.y+60, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(x => Math.abs(document.querySelector(".markdown-section-card.is-selected").getBoundingClientRect().x - x) < 2, parent.x + 100, { timeout: 2500 });
    const moved = await card('公式测试').boundingBox();
    assert.ok(Math.abs(moved.x-parent.x-100)<2 && Math.abs(moved.y-parent.y-50)<2);
    assert.equal(await page.evaluate(() => getSelection().toString()), '');
    assert.ok(Math.abs((await card('乙').boundingBox()).x-b.x-100)<2);
    await tool('纵向展开').click();
    await tool('阅读模式').click();
    checks.push('Wide formulas fit the section, vertical siblings stay separate and dragging selected text in reading mode pans the whole board');

    const longBody = Array.from({ length: 54 }, (_, i) => `第 ${i + 1} 段完整正文，需要保留在当前卡片里。\n\n`).join('');
    const large = '# 合成论文\n\n' + Array.from({ length: 165 }, (_, i) => `## 第${i + 1}节\n\n正文 ${i + 1}。\n\n` +
      Array.from({ length: 7 }, (_, j) => `$$\n\\frac{\\partial^2 u_${j}}{\\partial x^2} + \\sum_{n=1}^{10} n^{${j + 1}} = 0\n$$\n\n`).join('')
      + (i === 164 ? longBody : '')).join('') + '## 后续章节\n\n兄弟章节独立显示。';
    const started = Date.now();
    await importDocument(large, '合成长论文');
    const importMs = Date.now() - started;
    const seek = Date.now();
    const tail = await locate('第165节');
    await tool('详情').click();
    await page.waitForFunction(() => document.querySelectorAll('article[aria-label="第165节"] .katex-display').length === 7);
    const locateMs = Date.now() - seek;
    assert.ok(await canvas.locator('.markdown-section-card').count() < 24);
    const content = tail.locator('.markdown-card-body');
    await content.getByText('第 54 段完整正文，需要保留在当前卡片里。', { exact: true }).waitFor({ state: 'attached' });
    assert.deepEqual(await content.evaluate(element => [
      element.clientHeight > 220,
      element.scrollHeight <= element.clientHeight + 1,
      element.lastElementChild.lastElementChild.getBoundingClientRect().bottom < element.closest('article').getBoundingClientRect().bottom,
    ]), [true, true, true]);
    await readSection(tail.locator('.markdown-card-title'));
    await reader.getByRole('button', { name: '编辑章节', exact: true }).click();
    const finalSection = await editorText();
    assert.match(finalSection, /正文 165/);
    assert.doesNotMatch(finalSection, /正文 164/);
    assert.match(finalSection, /第 54 段完整正文/);
    assert.doesNotMatch(finalSection, /兄弟章节独立显示/);
    await write(finalSection + '\n这段草稿将被放弃。');
    await editor.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '放弃修改', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await exportDocument(large, 4);
    checks.push('A long paper with 1,155 formulas mounts only nearby cards. A 54-paragraph section grows naturally, fits every block and opens its own complete reading view');

    const deep = '\uFEFF散文导言。\r\n\r\n' + Array.from({ length: 30 }, (_, i) =>
      `${'#'.repeat(i + 1)} 结构 ${i + 1}\r\n\r\n第 ${i + 1} 节正文。\r\n\r\n`).join('') +
      '$$x^2+y^2$$\r\n\r\n# 独立章\r\n\r\n另一个分支。';
    await importDocument(deep, '三十层结构');
    assert.equal(await tool('标题').getAttribute('aria-pressed'), 'true');
    assert.equal(await canvas.locator('.markdown-card-body').count(), 0);
    await canvas.evaluate(element => {
      const matrix = new DOMMatrixReadOnly(element.querySelector('.markdown-canvas-world').style.transform);
      const deltaX = matrix.e + 30 * (286 + 112) * matrix.a - 560;
      element.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }));
    });
    await card('结构 30').waitFor();
    assert.equal(await card('结构 30').locator('.markdown-level-badge').textContent(), '30');
    await exportDocument(deep, 5);
    const deepCard = await locate('结构 30');
    assert.equal(await deepCard.locator('.markdown-level-badge').textContent(), '30');
    const world = canvas.locator('.markdown-canvas-world');
    const camera = await world.evaluate(element => element.style.transform);
    const full = page.getByRole('dialog', { name: '全文预览' });
    await tool('全文预览').click();
    await full.waitFor();
    const summary = full.locator('summary').filter({ has: page.locator('h6[data-heading-level="7"]') });
    const deepest = full.locator('h6[data-heading-level="30"]');
    const deepestBody = full.getByText('第 30 节正文。', { exact: true });
    assert.equal(await full.locator('details[open]').count(), 31);
    assert.equal(await deepest.getAttribute('aria-level'), '30');
    assert.deepEqual(await deepest.evaluate(el => {
      const badge = getComputedStyle(el, '::before');
      return [badge.content.replaceAll('"', ''), badge.verticalAlign];
    }), ['30', 'super']);
    assert.ok(await deepestBody.isVisible());
    await summary.click();
    await deepestBody.waitFor({ state: 'hidden' });
    assert.ok(await full.getByText('第 6 节正文。', { exact: true }).isVisible());
    assert.ok(await full.getByText('另一个分支。', { exact: true }).isVisible());
    await summary.press('Space');
    await deepestBody.waitFor();
    await full.locator('.katex').waitFor();
    await deepest.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, 'deep-markdown-preview.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await full.waitFor({ state: 'hidden' });
    assert.equal(await world.evaluate(element => element.style.transform), camera);
    await tool('全文预览').click();
    assert.equal(await full.locator('details[open]').count(), 31);
    await full.getByRole('button', { name: '关闭全文预览' }).click();
    await tool('菜单').click();
    await menu('导出').click();
    await menu('HTML · 可折叠离线阅读').click();
    await page.waitForFunction(() => window.__fixtureExports.length === 6);
    const html = (await recorded()).at(-1);
    const offline = await browser.newPage();
    try {
      await offline.setContent(html);
      assert.equal(await offline.locator('details[open]').count(), 31);
      assert.equal(await offline.locator('math').count(), 1);
      await offline.locator('summary').filter({ has: offline.locator('h6[data-heading-level="7"]') }).click();
      assert.equal(await offline.locator('h6[data-heading-level="30"]').isVisible(), false);
      assert.ok(await offline.getByText('另一个分支。', { exact: true }).isVisible());
    } finally { await offline.close(); }
    checks.push('A new board opens in title mode and can pan straight to level 30 without expanding any parent. Full preview and offline HTML still fold by subtree');

    const first = await locate('结构 1');
    await readSection(first.locator('.markdown-card-title'));
    await reader.getByRole('button', { name: '编辑章节', exact: true }).click();
    const chapter = ['修改开头。', '', '###### 小节', '', '###### 小节正文所在级', '',
      `${'#'.repeat(12)} 分支甲 $x^2$`, '', '甲的正文保留。', '',
      `${'#'.repeat(30)} 更深一层`, '', '隐藏孙节正文。', '',
      `${'#'.repeat(12)} 分支乙`, '', '乙继续可见。', '', ''].join('\n');
    await write(chapter);
    const live = editor.locator('.md-editor-preview');
    const branchA = live.locator('summary').filter({ has: page.locator('h6[data-heading-level="12"]').filter({ hasText: '分支甲' }) });
    await live.locator('h6[data-heading-level="30"]').waitFor();
    const sourceFold = editor.locator('.cm-foldGutter [title="收起章节"]').nth(1);
    await sourceFold.click();
    await editor.locator('.cm-foldPlaceholder').waitFor();
    assert.equal(await sourceArea.getByText('隐藏孙节正文。', { exact: true }).count(), 0);
    assert.equal(await editorText(), chapter);
    assert.ok(await live.getByText('隐藏孙节正文。', { exact: true }).isVisible());
    await branchA.click();
    await live.getByText('隐藏孙节正文。', { exact: true }).waitFor({ state: 'hidden' });
    await sourceArea.evaluate(element => {
      const view = window.__fixtureMarkdownEditor(element);
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.line(1).to } });
    });
    await page.keyboard.insertText('修订');
    const revisedChapter = chapter.replace('修改开头。', '修改开头。修订');
    await page.waitForFunction(() => window.__fixtureMarkdownEditor(document.querySelector('.cm-content')).state.doc.line(1).text === '修改开头。修订');
    assert.equal(await editorText(), revisedChapter);
    await live.getByText('修改开头。修订', { exact: true }).waitFor();
    assert.equal(await live.getByText('隐藏孙节正文。', { exact: true }).isVisible(), false);
    assert.ok(await live.getByText('乙继续可见。', { exact: true }).isVisible());
    await page.screenshot({ path: path.join(output, 'deep-markdown-editor.png'), animations: 'disabled' });
    await editor.getByRole('button', { name: '保存并关闭' }).click();
    await editor.waitFor({ state: 'hidden' });
    const revisedDeep = deep.replace('\r\n第 1 节正文。\r\n\r\n', revisedChapter.replaceAll('\n', '\r\n'));
    await exportDocument(revisedDeep, 7);
    checks.push('Source line numbers and the gutter fold a 12th-level branch without changing the draft. Editing and saving with source and live preview both folded keeps the 30th-level body and sibling intact');

    await importDocument('# 下游章节\n\n下游正文。', '文档热力样例');
    const rootCard = card('文档热力样例');
    const heat = canvas.locator('.heat-layer');
    const heatEditor = page.getByRole('dialog', { name: '热力名称' });
    const rightClick = name => card(name).click({ button: 'right', position: { x: 20, y: 20 } });
    const setHeatName = async name => {
      await menu('热力名称…').click();
      await heatEditor.getByRole('textbox', { name: '名称' }).fill(name);
      await heatEditor.getByRole('button', { name: '保存', exact: true }).click();
      await heatEditor.waitFor({ state: 'hidden' });
    };
    const zoomCanvas = (from, to) => canvas.evaluate((element, [from, to]) => {
      const { left, top } = element.getBoundingClientRect();
      element.dispatchEvent(new WheelEvent('wheel', { deltaY: Math.log(from / to) / .0015,
        clientX: left + 355, clientY: top + 152, bubbles: true, cancelable: true }));
    }, [from, to]);
    await rightClick('文档热力样例');
    await menu('节点颜色').click();
    await menu('红色').click();
    assert.equal(await rootCard.evaluate(el => el.style.getPropertyValue('--section-color')), '#e0503a');
    await rightClick('文档热力样例');
    await setHeatName('要点起点');
    await zoomCanvas(.92, .28);
    await heat.getByRole('button', { name: '要点起点', exact: true }).waitFor();
    assert.equal(await canvas.locator('article').count(), 0);
    const redHeat = heat.locator('.heat-region').filter({ has: page.getByRole('button', { name: '要点起点', exact: true }) });
    assert.equal(await redHeat.locator('.heat-cell').evaluate(el => el.style.getPropertyValue('--heat-color')), '#e0503a');
    await heat.locator('.heat-cell:not(.has-heat-name)').click({ button: 'right' });
    await setHeatName('下游要点');
    await heat.getByRole('button', { name: '下游要点', exact: true }).waitFor();
    assert.equal(await heat.locator('.heat-arrows path title').textContent(), '要点起点 → 下游要点');
    await zoomCanvas(.28, .045);
    await heat.getByRole('button', { name: '2 个重要节点', exact: true }).click();
    await page.getByRole('dialog', { name: '重要节点' }).getByRole('button', { name: '下游要点', exact: true }).click();
    await heat.getByRole('button', { name: '下游要点', exact: true }).click();
    await card('下游章节').waitFor();
    assert.equal(await canvas.locator('article.is-selected').getAttribute('aria-label'), '下游章节');
    await rightClick('下游章节');
    await menu('删除分支…').click();
    await page.getByRole('alertdialog').getByRole('button', { name: '确认删除' }).click();
    await card('下游章节').waitFor({ state: 'hidden' });
    await tool('撤销章节修改').click();
    await rightClick('下游章节');
    await menu('热力名称…').click();
    assert.equal(await heatEditor.getByRole('textbox', { name: '名称' }).inputValue(), '下游要点');
    await heatEditor.getByRole('button', { name: '取消', exact: true }).click();
    const heatTab = page.getByRole('tab', { name: '文档热力样例', exact: true });
    await heatTab.click({ button: 'right' });
    await menu('锁定标签页').click();
    await page.reload();
    await heatTab.click();
    assert.equal(await rootCard.evaluate(el => el.style.getPropertyValue('--section-color')), '#e0503a');
    await rightClick('下游章节');
    await menu('热力名称…').click();
    assert.equal(await heatEditor.getByRole('textbox', { name: '名称' }).inputValue(), '下游要点');
    await heatEditor.getByRole('button', { name: '取消', exact: true }).click();
    checks.push('Section colors carry into the heatmap, both node and heat-region menus edit names, grouped labels navigate smoothly, and decorations survive deletion undo and reload');

    assert.deepEqual(issues, []);
    const report = { checks, importMs, locateMs, issues };
    fs.writeFileSync(path.join(output, 'markdown-board.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
