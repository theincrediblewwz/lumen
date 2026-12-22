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
    await cl.getByText('＋ 行').click();
    await cl.getByText('＋ 列').click();
    assert.equal(await cl.locator('textarea').count(), 16);
    await cl.locator('textarea').nth(1).click();
    const bytes = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1300;
      c.height = 900;
      return c.toDataURL().split(',')[1];
    });
    await cl
      .locator('[type=file]')
      .setInputFiles({ name: 'picture.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') });
    const img = cl.locator('img').first();
    await img.waitFor();
    const box = await img.boundingBox();
    assert.ok(box.width > 400 && box.height > 270, JSON.stringify(box));
    console.log('auto size', box);
    await cl.getByText('完成').click();
    const node = page.locator('.canvas-world .node-card').filter({ hasText: '研究进度' }).first();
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
      await cl.getByText(label).waitFor();
      assert.equal(await cl.locator('img').count(), 1);
    }
    await node.locator('.node-title').click({ button: 'right' });
    await text('划线与批注…').click();
    const title = await node.locator('.node-title').boundingBox();
    await page.mouse.move(title.x + 1, title.y + 10);
    await page.mouse.down();
    await page.mouse.move(title.x + 62, title.y + 10, { steps: 12 });
    await page.mouse.up();
    await node.getByText('手绘', { exact: true }).click();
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
