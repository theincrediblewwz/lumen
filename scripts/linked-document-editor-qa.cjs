// The board and reader use the real React views with isolated, shared fixture storage.
const assert = require('node:assert/strict');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const fixture = `${base}/scripts/knowledge-ui-fixture.html?platform=macos&captureQA&linkedDocumentQA`;
const file = 'docs/linked.md';
const bundle = 'docs/linked-rich.md';
const original = '# 读写样例\n\n编辑前 $x^2$。\n';
const edited = original.replace('编辑前', '编辑后');
const external = '# 读写样例\n\n外部的新版本。\n';
const bundleText = '# 图文样例\n\n原正文。';
const metadata = { schema: 'lumen-document/v1', kind: 'markdown_bundle', pages: 0, extraction: 'ready',
  images: {}, original: { path: `docs/asset_${'a'.repeat(64)}.zip`, sha256: 'a'.repeat(64), size: 0, media_type: 'application/zip' } };

(async () => {
  const browser = await webkit.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  try {
    const errors = [];
    await context.addInitScript(({ file, original, bundle, bundleText, metadata }) => {
      if (localStorage.getItem('lumen.fixture-capture')) return;
      const node = { id: 'linked', title: '关联资料测试', x: 160, y: 160, w: 320, created_at: '', updated_at: '',
        docs: [{ path: file, title: '关联 Markdown', bytes: new TextEncoder().encode(original).length }] };
      const board = { id: 'board', projectId: 'project', name: '合成学习白板', nodes: [node], edges: [],
        version: 1, created_at: '', updated_at: '', viewport: { x: 0, y: 0, zoom: 1 } };
      localStorage.setItem('lumen.fixture-capture', JSON.stringify({ documents: { [file]: original, [bundle]: bundleText },
        richDocuments: { [bundle]: { markdown: bundleText, attachment: metadata, scope: 'synthetic-scope' } },
        boards: { board }, chats: null }));
    }, { file, original, bundle, bundleText, metadata });
    const main = await context.newPage();
    main.on('pageerror', error => errors.push(error.message));
    await main.goto(fixture);
    await main.getByRole('button', { name: '桌面夹', exact: true }).dblclick();
    await main.getByRole('button', { name: '合成学习白板', exact: true }).click();
    await main.locator('.node-card').click();
    const thumb = main.locator('.np-docs-section .doc-card-thumb');
    await thumb.getByText(/编辑前/).waitFor();
    await main.locator('.np-docs-section .doc-card-open').click();
    await main.waitForFunction(() => window.__fixtureWindowOptions.some(option => option.url.includes('reader=1')));
    const url = await main.evaluate(() => window.__fixtureWindowOptions.find(option => option.url.includes('reader=1')).url);
    const params = new URLSearchParams(url.split('?')[1]);
    assert.equal(params.get('path'), file);

    const reader = await context.newPage();
    reader.on('pageerror', error => errors.push(error.message));
    const readerUrl = `${fixture}&mode=reader&${params.toString()}`;
    await reader.goto(readerUrl);
    const edit = reader.getByRole('button', { name: '编辑', exact: true });
    const dialog = reader.getByRole('dialog', { name: /^Markdown编辑器/ });
    const source = reader.getByRole('textbox', { name: 'Markdown正文' });
    const preview = reader.locator('.reader-content');
    const saved = () => reader.evaluate(path => JSON.parse(localStorage.getItem('lumen.fixture-capture')).documents[path], file);
    const write = async text => { await source.press('Meta+a'); await reader.keyboard.insertText(text); };
    await preview.getByText(/编辑前/).waitFor();
    assert.equal(await dialog.count(), 0);
    await edit.click();
    await write(edited);
    await source.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await saved(), edited);
    await preview.getByText(/编辑后/).waitFor();
    await thumb.getByText(/编辑后/).waitFor();

    await edit.click();
    await write('# 关窗时保存\n\n还有正文。');
    await reader.evaluate(() => window.__fixtureEmit('tauri://close-requested', {}));
    await reader.waitForFunction(() => window.__fixtureWindowCommands.includes('plugin:window|destroy'));
    assert.equal(await saved(), '# 关窗时保存\n\n还有正文。');

    await reader.reload();
    await edit.click();
    await source.waitFor();
    await reader.evaluate(({ path, text }) => {
      const disk = JSON.parse(localStorage.getItem('lumen.fixture-capture'));
      disk.documents[path] = text;
      localStorage.setItem('lumen.fixture-capture', JSON.stringify(disk));
    }, { path: file, text: external });
    await write('# 当前窗口的草稿');
    await dialog.getByRole('button', { name: '立即保存' }).click();
    await dialog.getByRole('alert').getByText(/版本不同/).waitFor();
    assert.equal(await saved(), external);
    await dialog.getByRole('button', { name: '保留草稿并关闭' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await reader.reload();
    await preview.getByText('外部的新版本。').waitFor();
    await edit.click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await dialog.getByRole('button', { name: '立即保存' }).isDisabled(), true);
    assert.equal(await source.evaluate(element => window.__fixtureMarkdownEditor(element).state.doc.toString()), '# 当前窗口的草稿');
    await dialog.getByRole('button', { name: '加载最新正文…' }).click();
    await dialog.getByRole('button', { name: '放弃并加载' }).click();
    await dialog.getByRole('status').getByText('已读取最新正文').waitFor();
    assert.equal(await saved(), external);
    await dialog.getByRole('button', { name: '保存并关闭' }).click();

    params.set('path', bundle);
    await reader.goto(`${fixture}&mode=reader&${params.toString()}`);
    await preview.getByText('原正文。').waitFor();
    await edit.click();
    await write('# 图文样例\n\n更新正文。');
    await dialog.getByRole('button', { name: '保存并关闭' }).click();
    await preview.getByText('更新正文。').waitFor();
    const rich = await reader.evaluate(path => JSON.parse(localStorage.getItem('lumen.fixture-capture')).richDocuments[path], bundle);
    assert.deepEqual(rich.attachment, metadata);

    await main.evaluate(path => window.dispatchEvent(new CustomEvent('lumen:open-reader', {
      detail: { projectId: 'project', boardId: 'board', path, title: '关联 Markdown' },
    })), file);
    const overlay = main.locator('.reader-overlay');
    await overlay.getByText('外部的新版本。').waitFor();
    await overlay.getByRole('button', { name: '编辑', exact: true }).click();
    const overlayEditor = overlay.getByRole('dialog', { name: /^Markdown编辑器/ });
    const overlaySource = overlayEditor.getByRole('textbox', { name: 'Markdown正文' });
    await overlaySource.press('Meta+a');
    await main.keyboard.insertText('# 浮层编辑\n\n回到原预览。');
    await overlaySource.press('Escape');
    await overlayEditor.waitFor({ state: 'hidden' });
    await overlay.getByText('回到原预览。').waitFor();
    await main.keyboard.press('Escape');
    await overlay.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('Linked Markdown opens in preview, saves back to its attachment, refreshes the node, flushes on native close, and protects conflicting drafts. Rich Markdown metadata and the fallback preview are retained.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
