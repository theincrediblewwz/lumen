const { boardTool } = require('./titlebar-qa.cjs');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const base = process.env.LSQ_UI_URL || 'http://localhost:5198';
const out = process.env.LSQ_UI_EVIDENCE;
(async () => {
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(6000);
  const snap = async (label) => {
    if (out)
      await page.screenshot({
        path: out + '/' + label + '.png',
        clip: { x: 38, y: 80, width: 1100, height: 680 },
      });
  };
  try {
    await page.goto(base + '/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&captureQA');
    const open = async () => {
      await page.waitForFunction(() => window.__fixtureReactMounted);
      await page.getByText('桌面夹', { exact: true }).dblclick();
      await page.getByText('演示板', { exact: true }).click();
      await node.waitFor();
      await node.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    };
    const node = page.locator('.canvas-world .node-card[data-node-id="list0"]');
    const row = node.locator('[data-row="row1"]');
    const cell = row.locator('.cl-cell').nth(1);
    const field = cell.locator('textarea');
    const inks = node.locator('[data-cell-ink]');
    const menuItem = (name) => page.getByRole('menuitem', { name, exact: true });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const saved = () => button('已保存').waitFor();
    const savedNode = () =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board.nodes.find(
          (n) => n.id === 'list0',
        ),
      );
    const appearance = async (size, skin) => {
      await field.click({ button: 'right' });
      await menuItem('节点外观…').click();
      await page.getByLabel('节点字号').fill(size);
      await page.getByLabel('节点字体').selectOption(size ? 'serif' : '');
      assert.equal(
        await page.locator('.cl-sample-row').evaluate((el) => getComputedStyle(el).fontSize),
        (size || '15') + 'px',
      );
      await page
        .locator('label')
        .filter({ hasText: '清单外观' })
        .locator('select')
        .selectOption(String(skin));
      await page.locator('form button[type=submit]').last().click();
      await node.locator('.cl-' + skin).waitFor();
      const sizes = await node.evaluate((el) =>
        ['.node-title', '.cl-head input', '.cl-cell textarea', '.cl-mirror'].map(
          (s) => getComputedStyle(el.querySelector(s)).fontSize,
        ),
      );
      assert.deepEqual(sizes, Array(4).fill((size || '15') + 'px'));
      const fonts = await node.evaluate((el) =>
        ['.node-title', '.cl-head input', '.cl-cell textarea', '.cl-mirror'].map(
          (s) => getComputedStyle(el.querySelector(s)).fontFamily,
        ),
      );
      assert.equal(new Set(fonts).size, 1, fonts.join('|'));
    };
    await page.waitForFunction(() => window.__fixtureReactMounted);
    await page.evaluate(() => {
      const now = new Date().toISOString();
      const list = {
        headers: ['时间', '本周阅读', '备注'],
        widths: [110, 218, 140],
        rows: [
          ['09:00', '梳理研究问题', '已归档'],
          ['10:30', '梳理研究问题', '补充材料'],
          ['14:30', '校对数据', '复核图表'],
        ].map((r, i) => ({ id: 'row' + i, done: i === 0, cells: r.map((text) => ({ text })) })),
      };
      const n = {
        id: 'list0',
        x: 100,
        y: 150,
        w: 550,
        title: '论文研读',
        checklist: list,
        docs: [],
        created_at: now,
        updated_at: now,
      };
      const board = {
        version: 1,
        id: 'board',
        projectId: 'project',
        name: '演示板',
        nodes: [n],
        edges: [],
        viewport: { x: 0, y: 0, zoom: 1 },
        created_at: now,
        updated_at: now,
      };
      localStorage.setItem(
        'lumen.fixture-capture',
        JSON.stringify({ documents: {}, boards: { board }, chats: null }),
      );
    });
    await page.reload();
    await open();
    await appearance('26', 0);
    assert.equal((await node.boundingBox()).width, 550);
    const select = async (start, end) => {
      const bounds = await cell.locator('.cl-mirror').evaluate(
        (el, [a, b]) => {
          const r = new Range();
          r.setStart(el.firstChild, a);
          r.setEnd(el.firstChild, b);
          const rects = Array.from(r.getClientRects());
          return [rects[0].left + 1, rects[0].top + 10, rects.at(-1).right - 1, rects.at(-1).top + 10];
        },
        [start, end],
      );
      await page.mouse.move(bounds[0], bounds[1]);
      await page.mouse.down();
      await page.mouse.move(bounds[2], bounds[3], { steps: 10 });
      await page.mouse.up();
      await page.locator('.selection-highlight').waitFor();
    };
    await select(2, 6);
    await button('高亮颜色').click();
    await snap('palette');
    await button('荧光绿').click();
    await button('高亮').click();
    await inks.first().waitFor({ state: 'attached' });
    assert.equal(await inks.first().getAttribute('stroke'), '#82FF6B');
    await saved();
    let n = await savedNode();
    assert.equal(n.marks[0].quote, '研究问题');
    assert.deepEqual(n.marks[0].cell, { rowId: 'row1', column: 1 });
    assert.equal(await field.inputValue(), '梳理研究问题');
    await select(0, 2);
    await button('下划线').click();
    await inks.nth(1).waitFor({ state: 'attached' });
    await page.mouse.move(50, 80);
    await snap('ink');
    if (out)
      await page.screenshot({
        path: out + '/ink-detail.png',
        clip: { x: 69, y: 121, width: 616, height: 354 },
      });
    const check = async () => {
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const box = await cell.boundingBox();
      for (const el of await inks.locator('polyline').all()) {
        const b = await el.boundingBox();
        assert.ok(
          b.y >= box.y &&
            b.y <= box.y + box.height &&
            b.x >= box.x - 1 &&
            b.x + b.width <= box.x + box.width + 1,
          JSON.stringify({ b, box }),
        );
      }
      assert.equal(await inks.count(), 2);
    };
    await check();
    await field.fill('新增内容，梳理研究问题');
    await check();
    await row.getByRole('checkbox').check();
    for (const skin of [1, 2, 3, 0]) {
      await appearance(skin === 3 ? '20' : '32', skin);
      await check();
    }
    await snap('ink-wrapped');
    await saved();
    n = await savedNode();
    assert.equal(n.marks[0].offset, 7);
    await page.reload();
    await open();
    await check();
    await node.locator('.cl-head input').first().click({ button: 'right' });
    await menuItem('删除「时间」列').click();
    await saved();
    assert.equal((await savedNode()).marks[0].cell.column, 0);
    await boardTool(page, '撤销');
    await check();
    await field.click({ button: 'right' });
    await menuItem('划线与批注…').click();
    await page.locator('.ink-tools').waitFor();
    const tools = page.locator('.ink-tools');
    const frame = await node.boundingBox();
    const toolsBox = await tools.boundingBox();
    assert.ok(Math.abs(toolsBox.x + toolsBox.width / 2 - frame.x - frame.width / 2) < 2);
    assert.ok(toolsBox.y + toolsBox.height < frame.y);
    await snap('ink-toolbar');
    await page.locator('.ink-tools').getByText('高亮', { exact: true }).click();
    await tools.getByRole('button', {name:'高亮颜色'}).click();
    assert.equal(await tools.getByRole('button', {name:'荧光绿'}).getAttribute('aria-pressed'), 'true');
    await tools.getByRole('button', {name:'荧光绿'}).click();
    const third = node.locator('[data-row="row2"] .cl-mirror').nth(1);
    const t = await third.boundingBox();
    await page.mouse.move(t.x + 8, t.y + t.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + 92, t.y + t.height / 2, { steps: 12 });
    await page.mouse.up();
    await inks.nth(2).waitFor({ state: 'attached' });
    await page.locator('.ink-tools').getByText('完成', { exact: true }).click();
    await saved();
    assert.equal((await savedNode()).marks[2].cell.rowId, 'row2');
    await boardTool(page, '撤销');
    await check();
    await appearance('', 0);
    await check();
    const pin = node.locator('.ink-cell-pin').first();
    const pinBox = await pin.boundingBox();
    await page.mouse.move(pinBox.x + 4, pinBox.y + 4);
    await page.mouse.down();
    await page.mouse.move(900, 635, { steps: 12 });
    await page.mouse.up();
    await page.locator('.node-title-input').waitFor();
    await page.keyboard.press('Enter');
    await saved();
    const edges = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board.edges);
    const edge = (await edges())[0];
    assert.equal(edge.origin.key, (await savedNode()).marks[0].id);
    await page.mouse.move(1130, 695);
    await page.waitForTimeout(350);
    const checkLead = async () => {
      const lead = node.locator('line.ink-lead');
      const path = page.locator('.edge-line:visible').first();
      const ends = (el) =>
        [0, el.getTotalLength()].map((n) => {
          const pt = el.getPointAtLength(n).matrixTransform(el.getScreenCTM());
          return [pt.x, pt.y];
        });
      const [[x, y], [u, v]] = await lead.evaluate(ends);
      const [[a, b], [c, d]] = await path.evaluate(ends);
      assert.ok(Math.hypot(u - a, v - b) < 1.5, JSON.stringify({ u, v, a, b }));
      assert.ok(Math.abs((v - y) * (c - a) - (u - x) * (d - b)) / Math.hypot(d - b, c - a) < 1.5);
      const stroke = await lead.evaluate((el) => getComputedStyle(el).stroke);
      assert.equal(await path.evaluate((el) => getComputedStyle(el).stroke), stroke);
      assert.equal(
        await page
          .locator('marker[id^="lm-ink-"] path')
          .first()
          .evaluate((el) => getComputedStyle(el).fill),
        stroke,
      );
    };
    await checkLead();
    await snap('ink-linked');
    const hit = page.locator('.edge-hit').first();
    const center = await hit.evaluate((el) => {
      const pt = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM());
      return { x: pt.x, y: pt.y };
    });
    await page.mouse.click(center.x, center.y);
    await page.locator('.is-raised .edge-line').waitFor();
    await checkLead();
    await page.mouse.click(1160, 690);
    await page.locator('.is-raised .edge-line').waitFor({ state: 'detached' });
    for (const deltaY of [230, -230]) {
      await page.locator('.board-canvas-live').dispatchEvent('wheel', { clientX: 550, clientY: 350, deltaY });
      await page.waitForTimeout(150);
      await checkLead();
    }
    await saved();
    console.log(
      'Toolbar placement, continuous ink stroke and arrow at selection, deselection and zoom passed',
    );
    await field.click({ button: 'right' });
    await menuItem('清除本格文字标记').click();
    await saved();
    assert.equal((await edges())[0].origin, undefined);
    assert.equal(await inks.count(), 0);
    await boardTool(page, '撤销');
    await check();
    await saved();
    assert.deepEqual((await edges())[0].origin, edge.origin);
    await field.click({ button: 'right' });
    await menuItem('删除此行').click();
    await saved();
    assert.equal((await edges())[0].origin, undefined);
    await boardTool(page, '撤销');
    await saved();
    assert.deepEqual((await edges())[0].origin, edge.origin);
    await page.locator('.board-settings-fab').click();
    await page.getByLabel('白板字号', { exact: true }).evaluate((el) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '23');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await button('关闭白板设置').click();
    assert.equal(await field.evaluate((el) => getComputedStyle(el).fontSize), '23px');
    await check();
    const last = node.locator('[data-row="row2"] textarea').nth(1);
    await last.fill('原始数据\n\n重新核对');
    await last.press('ControlOrMeta+a');
    assert.deepEqual(await last.evaluate((el) => [el.selectionStart, el.selectionEnd]), [0, 10]);
    await button('下划线').click();
    await saved();
    const lastMark = (await savedNode()).marks.at(-1);
    assert.equal(lastMark.quote, '原始数据\n\n重新核对');
    assert.ok(lastMark.points.length >= 2);
    console.log('Board font inheritance, keyboard selection and multiline underline passed');
    console.log('Selection mode, mark-to-node connection, clear, delete row, undo passed');
    console.log(
      'Four styles, font override/reset, native selection highlight/underline, reflow, duplicate text, column deletion, undo and reload passed',
    );
    assert.deepEqual(errors, []);
  } catch (e) {
    await snap('ink-error');
    console.log(errors);
    throw e;
  } finally {
    await browser.close();
  }
})();
