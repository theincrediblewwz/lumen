const { boardTool } = require('./titlebar-qa.cjs');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await webkit.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text());
  });
  const openBoard = async () => {
    await page.getByText('桌面夹', { exact: true }).dblclick();
    await page.getByText('合成学习白板', { exact: true }).click();
    await page.locator('.node-card').first().waitFor();
  };
  try {
    await page.goto(
      base + '/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&nodes&captureQA&navigationQA',
      { waitUntil: 'domcontentloaded', timeout: 90000 },
    );
    await page.waitForFunction(() => window.__fixtureReactMounted);
    await openBoard();
    page.setDefaultTimeout(5000);
    const text = (s) => page.getByText(s, { exact: true });
    await page.mouse.click(550, 213, { button: 'right' });
    await text('在此新建清单').click();
    await page.locator('.node-title-input').fill('研究进度');
    await page.keyboard.press('Enter');
    const cl = page.locator('.canvas-world .cl-list').first();
    await cl.locator('textarea').nth(1).fill('样本');
    const node = page.locator('.canvas-world .node-card').filter({ hasText: '研究进度' }).first();
    const more = cl.getByRole('button', { name: '清单操作' });
    const item = (name) => page.getByRole('menuitem', { name, exact: true });
    const undo = () => boardTool(page, '撤销');
    assert.equal(await cl.getByRole('button').count(), 1);
    assert.equal(
      await cl
        .locator('textarea')
        .first()
        .evaluate((el) => getComputedStyle(el).resize),
      'none',
    );
    await node.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const dragEdge = async (target, dir, cancel = false) => {
      const before = await target.boundingBox();
      const left = dir.includes('w'),
        top = dir.includes('n');
      const dx = left ? -32 : dir.includes('e') ? 32 : 0;
      const dy = top ? -26 : dir.includes('s') ? 26 : 0;
      const x = before.x + (left ? 2 : dx ? before.width - 2 : before.width / 2);
      const y = before.y + (top ? 2 : dy ? before.height - 2 : before.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 5 });
      if (cancel) await page.keyboard.press('Escape');
      await page.mouse.up();
      const after = await target.boundingBox();
      const message = JSON.stringify({ dir, before, after, cancel });
      if (!cancel) {
        assert.ok(Math.abs(after.width - before.width - Math.abs(dx)) < 2, message);
        assert.ok(Math.abs(after.height - before.height - Math.abs(dy)) < 2, message);
        assert.ok(Math.abs(after.x - before.x - Math.min(dx, 0)) < 2, message);
        assert.ok(Math.abs(after.y - before.y - Math.min(dy, 0)) < 2, message);
        await undo();
      }
      const back = await target.boundingBox();
      for (const key of ['x', 'y', 'width', 'height'])
        assert.ok(Math.abs(back[key] - before[key]) < 2, message + JSON.stringify(back));
    };
    for (const target of [node, cl.locator('.cl-cell').nth(4)]) {
      for (const edge of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']) await dragEdge(target, edge);
      await dragEdge(target, 'nw', true);
    }
    console.log('all eight card and cell edges, undo and cancel passed');
    await more.click();
    await more.click();
    assert.equal(await page.getByRole('menu').count(), 0);
    await more.click();
    await item('添加行').click();
    await more.click();
    await item('添加列').click();
    assert.equal(await cl.locator('textarea').count(), 16);
    const sample = cl.locator('textarea').nth(1);
    for (const label of ['新列', '备注', '时间']) {
      await cl
        .locator('.cl-head input')
        .nth(label === '时间' ? 0 : -1)
        .click({ button: 'right' });
      await item('删除「' + label + '」列').click();
    }
    assert.equal(await cl.locator('textarea').count(), 4);
    await cl.locator('textarea').first().click({ button: 'right' });
    assert.ok(await item('删除「事项」列').isDisabled());
    await page.keyboard.press('Escape');
    for (let i = 0; i < 3; i++) await undo();
    assert.equal(await sample.inputValue(), '样本');
    const multiline = '第一段\n\n第二段内容较长，保持文本换行。'.repeat(4);
    await sample.fill(multiline);
    assert.ok(await sample.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
    await undo();
    assert.equal(await sample.inputValue(), '样本');
    await sample.click({ button: 'right' });
    await item('高亮单元格').click();
    assert.equal(await cl.locator('.cl-hot').count(), 1);
    await sample.click({ button: 'right' });
    const pick = page.waitForEvent('filechooser');
    await item('插入图片…').click();
    const chooser = await pick;
    const bytes = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1300;
      c.height = 900;
      return c.toDataURL().split(',')[1];
    });
    await chooser.setFiles({
      name: 'picture.png',
      mimeType: 'image/png',
      buffer: Buffer.from(bytes, 'base64'),
    });
    const img = cl.locator('img').first();
    await img.waitFor();
    const box = await img.boundingBox();
    assert.ok(box.width > 400 && box.height > 270, JSON.stringify(box));
    console.log('auto size', box);
    await cl.locator('.cl-head input').nth(1).click({ button: 'right' });
    await item('删除「事项」列').click();
    assert.deepEqual(await cl.locator('.cl-head input').evaluateAll((els) => els.map((e) => e.value)), [
      '时间',
      '备注',
      '新列',
    ]);
    assert.equal(await cl.locator('textarea').count(), 12);
    assert.equal(await img.count(), 0);
    assert.ok((await cl.locator('.cl-row').first().boundingBox()).height < 60);
    await undo();
    assert.equal(await sample.inputValue(), '样本');
    assert.equal(await cl.locator('.cl-hot img').count(), 1);
    const restored = await img.boundingBox();
    assert.equal(restored.width, box.width);
    assert.equal(restored.height, box.height);
    await sample.click({ button: 'right' });
    await item('删除此行').click();
    assert.equal(await img.count(), 0);
    assert.ok((await cl.locator('.cl-row').first().boundingBox()).height < 60);
    await undo();
    assert.equal(await cl.locator('.cl-hot img').count(), 1);
    await node.locator('.node-title').click({ button: 'right' });
    await text('节点外观…').click();
    for (const [i, label] of ['薄荷清单', '研究表格', '时间色带', '双栏看板', '薄荷清单'].entries()) {
      if (i > 0) {
        await node.locator('.node-title').click({ button: 'right' });
        await text('节点外观…').click();
      }
      await page
        .locator('label')
        .filter({ hasText: '清单外观' })
        .locator('select')
        .selectOption(String(i % 4));
      await page.locator('form button[type=submit]').last().click();
      await page.locator('.canvas-world .cl-list[aria-label="' + label + '"]').waitFor();
      assert.equal(await cl.locator('img').count(), 1);
    }
    await node.locator('.node-title').click({ button: 'right' });
    await text('划线与批注…').click();
    const title = await node.locator('.node-title').boundingBox();
    await page.mouse.move(title.x + 1, title.y + 10);
    await page.mouse.down();
    await page.mouse.move(title.x + 62, title.y + 10, { steps: 12 });
    await page.mouse.up();
    await page.locator('.ink-tools').getByText('手绘', { exact: true }).click();
    const imageBox = await img.boundingBox();
    await page.mouse.move(imageBox.x + 15, imageBox.y + 25);
    await page.mouse.down();
    await page.mouse.move(imageBox.x + 172, imageBox.y + 41, { steps: 12 });
    await page.mouse.up();
    await node.locator('.ink-pin').nth(2).waitFor();
    const pin = node.locator('.ink-pin').first();
    await pin.waitFor();
    const p = await pin.boundingBox();
    await page.mouse.move(p.x + 8, p.y + 8);
    await page.mouse.down();
    await page.mouse.move(300, 770, { steps: 15 });
    await page.mouse.up();
    await page.locator('.node-title-input').waitFor();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '已保存', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const boards = JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards;
      return Object.values(boards).some((b) =>
        b.nodes.some(
          (n) =>
            n.checklist &&
            n.marks?.length === 2 &&
            n.checklist.rows[0].cells[1].image &&
            b.edges.some((e) => e.origin?.key === n.marks[0].id),
        ),
      );
    });
    assert.deepEqual(errors, []);
    console.log('checklist, image, appearance, text mark and new edge passed');
  } catch (e) {
    console.log(errors, (await page.locator('body').innerText()).slice(-480));
    throw e;
  } finally {
    await browser.close();
  }
})();
