const { showPath, followPath } = require('./titlebar-qa.cjs');
// Exercise the real titlebar and canvas using a disposable library and clipboard.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const output = process.env.LSQ_UI_EVIDENCE || 'output/playwright';
const names = {
  notes: '阅读笔记', boardA: '随手笔记', lab: '论文研究与实验记录',
  layer: '流体力学方程推导', deep: '稳定性证明与误差估计', boardB: 'OS 方程',
};

(async () => {
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
    const errors = [];
    const checks = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(names => {
      if (!sessionStorage.getItem('canvas-tabs-fixture')) {
        const board = (id, projectId, name, title) => ({
          id, projectId, name, version: 1, edges: [], viewport: { x: 0, y: 0, zoom: 1 }, created_at: '', updated_at: '',
          nodes: [{ id: 'entry', title, x: 150, y: 160, w: 235, docs: [], created_at: '', updated_at: '' }],
        });
        localStorage.setItem('lumen.fixture-navigation', JSON.stringify({
          projects: ['notes', 'lab', 'layer', 'deep'].map(id => ({ id, name: names[id], created_at: '' })),
          boards: [board('a', 'notes', names.boardA, '笔记起点'), board('b', 'deep', names.boardB, '方程起点')],
          layout: { version: 1, projects: {
            layer: { parentId: 'lab', position: { x: 120, y: 250 } },
            deep: { parentId: 'layer', position: { x: 120, y: 250 } },
          }, boards: {} },
        }));
        sessionStorage.setItem('canvas-tabs-fixture', '1');
      }
      window.__copiedPaths = [];
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => window.__copiedPaths.push(value) } });
    }, names);

    const crumbs = page.getByRole('navigation', { name: '项目路径' });
    const current = page.locator('.project-path [aria-current="page"]');
    const togglePath = page.getByRole('button', { name: '当前路径', exact: true });
    const tile = name => page.locator('.project-canvas').getByRole('button', { name, exact: true });
    const tab = name => page.getByRole('tab', { name, exact: true });
    const tabItem = name => tab(name).locator('..');
    const tabStrip = page.getByRole('tablist', { name: '已打开的白板和项目' });
    const tabOrder = () => tabStrip.getByRole('tab').allTextContents();
    const tabCenter = async name => {
      const box = await tab(name).boundingBox();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const close = name => page.getByRole('button', { name: `关闭标签页 ${name}`, exact: true });
    const menu = name => page.getByRole('menuitem', { name, exact: true });
    const world = page.locator('.board-canvas-live > .canvas-world');
    const home = () => page.getByRole('button', { name: '返回项目首页', exact: true }).click();
    const onPage = async name => {
      await current.filter({ hasText: name }).waitFor({ state: 'attached' });
      assert.equal(await current.textContent(), name);
    };
    const select = async name => {
      await tab(name).click();
      await onPage(name);
      assert.equal(await tab(name).getAttribute('aria-selected'), 'true');
      assert.equal(await page.locator('#canvas-workspace').getAttribute('aria-label'), name);
    };
    const tabMenu = async (name, action) => {
      await tab(name).click({ button: 'right' });
      await menu(action).click();
    };
    const closeTab = async name => {
      await tab(name).hover();
      await close(name).click();
      await tab(name).waitFor({ state: 'detached' });
    };

    await page.goto(`${base}/scripts/knowledge-ui-fixture.html?platform=macos&navigationQA=1`);
    await tile(names.notes).dblclick();
    await tile(names.boardA).click();
    await onPage(names.boardA);
    const position = await world.evaluate(el => el.style.transform);
    await page.mouse.move(680, 490); await page.mouse.down();
    await page.mouse.move(789, 570, { steps: 4 }); await page.mouse.up();
    const moved = await world.evaluate(el => el.style.transform);
    assert.notEqual(moved, position);
    await home();
    await onPage('项目首页');
    assert.equal(await tab(names.boardA).getAttribute('aria-selected'), 'false');
    await tile(names.lab).click();
    await tile(names.layer).click({ button: 'right' });
    await menu('在新标签页中打开').click();
    await onPage(names.layer);
    await tile(names.deep).dblclick();
    await tile(names.boardB).click();
    await onPage(names.boardB);
    await select(names.boardA);
    assert.equal(await world.evaluate(el => el.style.transform), moved);
    assert.equal(await page.getByText('笔记起点', { exact: true }).count(), 1);
    await select(names.boardB);
    assert.equal(await page.getByText('方程起点', { exact: true }).count(), 1);
    assert.equal(await tab(names.boardB).locator('span').evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await page.locator('.node-card').click();
    const nodeLeft = await page.locator('.node-card').evaluate(el => el.style.left);
    await tab(names.boardB).press('ArrowLeft');
    assert.equal(await tab(names.layer).evaluate(el => document.activeElement === el), true);
    assert.equal(await page.locator('.node-card').evaluate(el => el.style.left), nodeLeft);
    await followPath(page, names.deep);
    await tile(names.boardB).click();
    await onPage(names.boardB);
    assert.equal(await page.getByRole('tab').count(), 3);
    checks.push('Logo retains the existing board tab, descendants can open as folder tabs, and switching restores the saved camera without duplicating tabs');

    const stripBounds = await tabStrip.boundingBox();
    await showPath(page);
    const worldBefore = await world.boundingBox();
    await togglePath.click();
    await crumbs.waitFor({ state: 'hidden' });
    assert.deepEqual(await world.boundingBox(), worldBefore);
    assert.deepEqual(await tabStrip.boundingBox(), stripBounds);
    await togglePath.press('Space');
    await crumbs.waitFor();
    await page.keyboard.press('Escape');
    assert(await togglePath.evaluate(button => document.activeElement === button));
    await showPath(page);
    await page.mouse.click(710, 630);
    await crumbs.waitFor({ state: 'hidden' });
    checks.push('Current path toggles independently, dismisses on Escape or canvas press and does not shift tabs or workspace');

    await page.setViewportSize({ width: 720, height: 850 });
    await showPath(page);
    const scroll = page.locator('.project-path-scroll');
    await crumbs.getByRole('button', { name: '查看路径开头' }).waitFor();
    await page.waitForFunction(() => {
      const el = document.querySelector('.project-path-scroll');
      return el.scrollLeft > 0 && el.scrollWidth - el.scrollLeft - el.clientWidth < 1.5;
    });
    const fullPath = ['项目首页', names.lab, names.layer, names.deep, names.boardB].join(' / ');
    await current.click({ button: 'right' });
    await menu('复制完整路径').click();
    await page.waitForFunction(value => window.__copiedPaths[0] === value, fullPath);
    await showPath(page);
    await crumbs.getByRole('button', { name: '查看路径开头' }).click();
    await page.waitForFunction(() => document.querySelector('.project-path-scroll').scrollLeft === 0);
    await scroll.hover();
    await page.mouse.wheel(1000, 0);
    await crumbs.getByRole('button', { name: '查看路径开头' }).waitFor();
    await current.click();
    await page.waitForFunction(value => window.__copiedPaths[1] === value, fullPath);
    checks.push('Deep breadcrumbs start at the end, can scroll back and forth, and copy the entire path from both entry points');

    await page.mouse.move(700, 670);
    assert.equal(await close(names.boardB).evaluate(el => getComputedStyle(el).opacity), '0');
    await tab(names.boardB).hover();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.canvas-tab.is-active .canvas-tab-close')).opacity === '1');
    await page.mouse.move(700, 670);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.canvas-tab.is-active .canvas-tab-close')).opacity === '0');
    await tabMenu(names.boardB, '锁定标签页');
    await tabItem(names.boardB).locator('.canvas-tab-lock').waitFor();
    assert.equal(await close(names.boardB).count(), 0);
    await tab(names.boardB).click({ button: 'right' });
    assert.equal(await menu('关闭标签页').count(), 0);
    await page.keyboard.press('Escape');
    await tabMenu(names.layer, '锁定标签页');
    fs.mkdirSync(output, { recursive: true });
    await page.locator('.titlebar').screenshot({ path: path.join(output, 'locked-tabs-narrow.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 1440, height: 920 });
    await page.locator('.titlebar').screenshot({ path: path.join(output, 'locked-tabs-wide.png'), animations: 'disabled' });

    await select(names.boardA);
    assert.deepEqual(await tabOrder(), [names.boardA, names.layer, names.boardB]);
    const right = await tabCenter(names.boardB);
    const left = await tabCenter(names.boardA);
    const start = (await tabItem(names.layer).boundingBox()).x;
    await page.mouse.move(right.x, right.y);
    await page.mouse.down();
    await page.mouse.move(left.x, left.y);
    const samples = await tabItem(names.layer).evaluate(async element => {
      const xs = [];
      for (let frame = 0; frame < 12; frame++) {
        await new Promise(requestAnimationFrame);
        xs.push(element.getBoundingClientRect().left);
      }
      return xs;
    });
    assert.ok(samples.some(x => x > start + 1 && x < samples.at(-1) - 1), 'Neighbor should interpolate across multiple frames');
    await page.mouse.up();
    assert.deepEqual(await tabOrder(), [names.boardB, names.boardA, names.layer]);
    assert.equal(await tab(names.boardA).getAttribute('aria-selected'), 'true');
    assert.equal(await close(names.boardB).count(), 0);

    const beforeCancel = await tabCenter(names.layer);
    await page.mouse.move(beforeCancel.x, beforeCancel.y);
    await page.mouse.down();
    await page.mouse.move(left.x, left.y, { steps: 3 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual(await tabOrder(), [names.boardB, names.boardA, names.layer]);
    await onPage(names.boardA);

    await page.setViewportSize({ width: 720, height: 820 });
    await tabStrip.evaluate(element => { element.scrollLeft = 0; });
    const viewport = await tabStrip.boundingBox();
    const middle = await tabCenter(names.boardA);
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(viewport.x + viewport.width - 2, middle.y, { steps: 3 });
    await page.waitForFunction(() => {
      const strip = document.querySelector('.canvas-tabs');
      return strip.scrollLeft > 10 && strip.scrollWidth - strip.clientWidth - strip.scrollLeft < 2;
    });
    await page.mouse.up();
    assert.deepEqual(await tabOrder(), [names.boardB, names.layer, names.boardA]);
    assert.equal(await tab(names.boardA).getAttribute('aria-selected'), 'true');
    await page.setViewportSize({ width: 1440, height: 920 });
    checks.push('Locked and unlocked tabs reorder without navigating, neighbors slide, cancel preserves order, and narrow strips scroll during drag');

    await page.reload();
    await onPage('项目首页');
    await tabItem(names.boardB).locator('.canvas-tab-lock').waitFor();
    await tabItem(names.layer).locator('.canvas-tab-lock').waitFor();
    assert.deepEqual(await tabOrder(), [names.boardB, names.layer]);
    assert.equal(await tab(names.boardA).count(), 0);
    await select(names.layer);
    await select(names.boardB);
    await tabMenu(names.boardB, '解锁标签页');
    checks.push('The close X fades in on hover, locking replaces it, and the user-arranged locked tab order survives reload');

    await page.locator('.node-card').click();
    await page.evaluate(() => { window.__fixtureFailBoardSave = true; });
    await page.locator('.np-title').fill('仍需保存的方程起点');
    await tab(names.boardB).hover();
    await close(names.boardB).click();
    await page.getByRole('status').filter({ hasText: '合成磁盘保存失败' }).waitFor();
    await onPage(names.boardB);
    assert.equal(await tab(names.boardB).getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('.np-title').inputValue(), '仍需保存的方程起点');
    await page.evaluate(() => { window.__fixtureFailBoardSave = false; });
    await closeTab(names.boardB);
    await onPage(names.layer);
    await tile(names.deep).dblclick();
    await tile(names.boardB).click();
    await onPage(names.boardB);
    await page.getByText('仍需保存的方程起点', { exact: true }).waitFor();
    await tabMenu(names.layer, '解锁标签页');
    await closeTab(names.layer);
    await onPage(names.boardB);
    await closeTab(names.boardB);
    await onPage('项目首页');
    assert.equal(await page.getByRole('tab').count(), 0);
    checks.push('Failed saves retain the current tab and its edit, successful retry saves it, and closing inactive or final tabs routes correctly');

    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'canvas-tabs-qa.json'), JSON.stringify({ checks, errors }, null, 2) + '\n');
    console.log(checks.join('\n'));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
