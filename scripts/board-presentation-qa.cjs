const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const evidence = path.resolve(process.env.LSQ_UI_EVIDENCE || 'board-presentation-evidence');

(async () => {
  fs.mkdirSync(evidence, { recursive: true });
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 720 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const canvas = page.locator('.board-canvas-live');
  const card = id => canvas.locator('[data-node-id="' + id + '"]');
  const label = canvas.locator('.edge-label-rendered');
  const raised = canvas.locator('.edge-layer.is-raised');
  const textbox = canvas.getByRole('textbox', { name: '连线名称', exact: true });
  const appearance = page.getByRole('dialog', { name: '节点外观' });
  const waitSaved = (field, expected, id = 'overlap') => page.waitForFunction(({ field, expected, id }) => {
    const board = JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board;
    const current = field === 'label' ? board.edges[0].label : board.nodes.find(node => node.id === id).appearance;
    return JSON.stringify(current ?? null) === JSON.stringify(expected ?? null);
  }, { field, expected, id });
  const open = async () => {
    await page.waitForFunction(() => window.__fixtureReactMounted);
    await page.getByRole('button', { name: '桌面夹', exact: true }).dblclick();
    await page.getByRole('button', { name: '白板样式验收', exact: true }).click();
    await canvas.waitFor();
  };
  const appearanceFor = async target => {
    await target.locator('.node-title').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '节点外观…', exact: true }).click();
    await appearance.waitFor();
  };

  try {
    await page.goto(base + '/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&captureQA');
    await page.waitForFunction(() => window.__fixtureReactMounted);
    await page.evaluate(() => {
      const time = new Date().toISOString();
      const node = (id, title, x, y, w) => ({ id, title, x, y, w, docs: [], created_at: time, updated_at: time });
      const board = {
        version: 1, id: 'board', projectId: 'project', name: '白板样式验收', created_at: time, updated_at: time,
        viewport: { x: 0, y: 0, zoom: 1 },
        appearance: { fontFamily: 'sans', fontSize: 18, previewFontFamily: 'mono', previewFontSize: 16 },
        nodes: [
          { ...node('source', '起点', 82, 145, 158), flow: { nodeIds: ['step'] } },
          { ...node('overlap', '公式节点', 395, 218, 335), summary: '校验 $R=f$ 的边界条件。',
            docs: [{ path: 'docs/sample.md', title: '合成文档' }] },
          node('target', '终点', 795, 385, 158),
          { ...node('step', '流程步骤', 0, 0, 180), flowOwnerId: 'source' },
        ],
        edges: [{ id: 'calculation', from: 'source', to: 'target', directed: true, label: '计算',
          route: { kind: 'bent', control: { x: 550, y: 280 } }, created_at: time }],
      };
      localStorage.removeItem('lumen.fixture-navigation');
      localStorage.setItem('lumen.fixture-capture', JSON.stringify({ chats: null, boards: { board },
        documents: { 'docs/sample.md': '先核对公式，再保存结果。' } }));
    });
    await page.reload();
    await open();
    assert.ok(await label.evaluate(el => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return hit?.closest('.node-card')?.dataset.nodeId === 'overlap';
    }), 'an unselected label is covered by the node');
    const hit = canvas.locator('.edge-layer:not(.is-raised) .edge-hit');
    const exposed = await hit.evaluate(el => {
      const point = el.getPointAtLength(el.getTotalLength() * .15);
      const at = new DOMPoint(point.x, point.y).matrixTransform(el.getScreenCTM());
      return { x: at.x, y: at.y };
    });
    await page.mouse.click(exposed.x, exposed.y);
    await raised.waitFor();
    await page.waitForFunction(el => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return el.contains(hit);
    }, await label.elementHandle(), { timeout: 3000 });
    assert.equal(await canvas.locator('.edge.is-lifted .edge-line').evaluate(el => getComputedStyle(el).visibility), 'hidden');
    await page.screenshot({ path: path.join(evidence, 'selected-edge.png') });
    const bounds = await canvas.boundingBox();
    await page.mouse.click(bounds.x + bounds.width - 35, bounds.y + bounds.height - 85);
    await raised.waitFor({ state: 'detached', timeout: 1000 });
    assert.equal(await canvas.locator('.edge-line').evaluate(el => getComputedStyle(el).visibility), 'visible');
    await page.waitForFunction(el => {
      const box = el.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('.node-card')?.dataset.nodeId === 'overlap';
    }, await label.elementHandle(), { timeout: 1000 });
    console.log('Edges and labels rise together on selection and drop behind the node on deselection.');

    await page.mouse.dblclick(exposed.x, exposed.y);
    await textbox.waitFor();
    const editorBounds = await textbox.boundingBox();
    assert.ok(editorBounds.width >= 500 && editorBounds.height >= 110);
    const long = '先核对第一步的边界计算，再代入下一项，确认 $R=f$ 的条件成立。\n第二行保留推导上下文。';
    await textbox.fill(long);
    await page.screenshot({ path: path.join(evidence, 'edge-editor.png') });
    await textbox.press('Enter');
    await waitSaved('label', long);
    await page.mouse.dblclick(exposed.x, exposed.y);
    assert.equal(await textbox.inputValue(), long);
    await textbox.fill('取消这一段');
    await textbox.press('Escape');
    await textbox.waitFor({ state: 'hidden' });
    await waitSaved('label', long);
    console.log('The wider editor fits a multiline label, saves on Enter and cancels on Escape.');

    await page.mouse.click(bounds.x + bounds.width - 35, bounds.y + bounds.height - 85);
    await raised.waitFor({ state: 'detached' });
    const measureLabel = () => label.evaluate(el => ({
      box: el.getBoundingClientRect().toJSON(), width: el.offsetWidth, height: el.offsetHeight,
    }));
    const original = await measureLabel();
    const pan = async delta => {
      const x = bounds.x + (delta > 0 ? 36 : bounds.width - 36);
      const y = bounds.y + bounds.height - 125;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + delta, y, { steps: 15 });
      await page.mouse.up();
    };
    const checkPan = async delta => {
      await page.waitForFunction(({ el, x }) => Math.abs(el.getBoundingClientRect().x - x) < 1,
        { el: await label.elementHandle(), x: original.box.x + delta }, { timeout: 3000 });
      const current = await measureLabel();
      assert.equal(current.width, original.width);
      assert.equal(current.height, original.height);
      return current.box;
    };
    await pan(420);
    const right = await checkPan(420);
    assert.ok(right.left < bounds.x + bounds.width && right.right > bounds.x + bounds.width);
    await page.screenshot({ path: path.join(evidence, 'edge-label-clipped.png') });
    await pan(-420);
    await checkPan(0);
    await pan(-600);
    const left = await checkPan(-600);
    assert.ok(left.left < bounds.x && left.right > bounds.x);
    await pan(600);
    await checkPan(0);
    console.log('Displayed edge captions retain their size and wrapping when panned across either window edge.');

    const title = card('overlap').locator('.node-title');
    assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '18px');
    await appearanceFor(card('overlap'));
    assert.equal(await appearance.getByLabel('节点字体').inputValue(), '');
    assert.match(await appearance.getByLabel('节点字号').getAttribute('placeholder'), /18/);
    await appearance.getByLabel('节点字体').selectOption('serif');
    await appearance.getByLabel('节点字号').fill('28');
    await appearance.getByLabel('节点背景颜色').fill('#273b55');
    const sample = appearance.locator('.node-appearance-sample');
    const effect = appearance.getByLabel('节点背景特效');
    assert.deepEqual(await effect.locator('option').allTextContents(), ['无特效', '边缘流光', '静水折光', '星砂微光']);
    await effect.selectOption('water');
    const water = sample.locator('[data-effect="water"] canvas');
    await water.waitFor();
    const waterCanvas = await water.elementHandle();
    await page.waitForFunction(el => el.getContext('2d').getImageData(0, 0, el.width, el.height).data.some(value => value > 0),
      waterCanvas, { timeout: 3000 });
    const still = await water.evaluate(el => el.toDataURL());
    await page.waitForTimeout(120);
    assert.equal(await water.evaluate(el => el.toDataURL()), still);
    await page.screenshot({ path: path.join(evidence, 'node-water.png') });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(({ el, still }) => el.toDataURL() !== still, { el: waterCanvas, still }, { timeout: 3000 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await effect.selectOption('sand');
    const sand = sample.locator('[data-effect="sand"]');
    assert.equal(await sand.evaluate(el => getComputedStyle(el, '::before').animationPlayState), 'paused');
    await page.screenshot({ path: path.join(evidence, 'node-sand.png') });
    await effect.selectOption('rim');
    await sample.locator('[data-effect="rim"]').waitFor();
    await page.waitForFunction(el => {
      const text = getComputedStyle(el.querySelector('.markdown-body'));
      return getComputedStyle(el).backgroundColor === 'rgb(39, 59, 85)'
        && text.fontSize === '28px' && text.color === 'rgb(255, 255, 255)';
    }, await sample.elementHandle(), { timeout: 3000 });
    await page.screenshot({ path: path.join(evidence, 'node-appearance-panel.png') });
    await appearance.getByRole('button', { name: '保存', exact: true }).click();
    const settings = { fontFamily: 'serif', fontSize: 28, backgroundColor: '#273b55', backgroundEffect: 'rim' };
    await waitSaved('appearance', settings);
    assert.equal(await card('overlap').getAttribute('data-node-effect'), 'rim');
    assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '28px');
    assert.match(await title.evaluate(el => getComputedStyle(el).fontFamily), /Songti/);
    assert.equal(await title.evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)');
    assert.equal(await card('overlap').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(39, 59, 85)');
    assert.equal(await card('target').locator('.node-title').evaluate(el => getComputedStyle(el).fontSize), '18px');
    const body = card('overlap').locator('.node-document-opening .markdown-body').first();
    await body.waitFor();
    assert.equal(await body.evaluate(el => getComputedStyle(el).fontSize), '28px');

    await canvas.getByRole('button', { name: '撤销', exact: true }).click();
    await waitSaved('appearance', null);
    assert.equal(await card('overlap').getAttribute('data-node-effect'), null);
    await canvas.getByRole('button', { name: '重做', exact: true }).click();
    await waitSaved('appearance', settings);
    await page.evaluate(() => localStorage.removeItem('lumen.fixture-navigation'));
    await page.reload();
    await open();
    assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '28px');
    await appearanceFor(card('overlap'));
    assert.equal(await appearance.getByLabel('节点背景颜色').inputValue(), '#273b55');
    assert.equal(await effect.inputValue(), 'rim');
    await effect.selectOption('water');
    await appearance.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await card('overlap').getAttribute('data-node-effect'), 'rim');
    await appearanceFor(card('overlap'));
    await effect.selectOption('sand');
    await appearance.getByRole('button', { name: '保存', exact: true }).click();
    await waitSaved('appearance', { ...settings, backgroundEffect: 'sand' });
    assert.equal(await card('overlap').getAttribute('data-node-effect'), 'sand');
    await appearanceFor(card('overlap'));
    await appearance.getByRole('button', { name: '恢复默认', exact: true }).click();
    await appearance.getByRole('button', { name: '保存', exact: true }).click();
    await waitSaved('appearance', null);
    assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '18px');
    assert.equal(await body.evaluate(el => getComputedStyle(el).fontSize), '16px');
    console.log('All three node effects preview correctly. Motion preference, cancellation, undo, persistence and reset passed.');

    await card('overlap').locator('.node-title').click();
    await page.getByRole('button', { name: '开启专注视图', exact: true }).click();
    const focus = page.locator('.board-branch-focus [data-node-id="overlap"]');
    await focus.waitFor();
    await appearanceFor(focus);
    await appearance.getByLabel('节点字号').fill('26');
    await effect.selectOption('water');
    await appearance.getByRole('button', { name: '保存', exact: true }).click();
    await waitSaved('appearance', { fontSize: 26, backgroundEffect: 'water' });
    await focus.locator('[data-effect="water"] canvas').waitFor();
    assert.equal(await focus.locator('.node-title').evaluate(el => getComputedStyle(el).fontSize), '26px');
    await page.getByRole('button', { name: '退出专注视图', exact: true }).click();
    assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '26px');

    await card('source').locator('.node-title').click();
    const step = page.locator('.flow-panel [data-node-id="step"]');
    await step.waitFor();
    await appearanceFor(step);
    await appearance.getByLabel('节点字号').fill('24');
    await effect.selectOption('sand');
    await appearance.getByRole('button', { name: '保存', exact: true }).click();
    await waitSaved('appearance', { fontSize: 24, backgroundEffect: 'sand' }, 'step');
    await step.locator('[data-effect="sand"]').waitFor();
    assert.equal(await step.locator('.node-title').evaluate(el => getComputedStyle(el).fontSize), '24px');
    assert.deepEqual(errors, []);
    console.log('The flow and focus views open the same appearance editor and update the stored node.');
  } catch (error) {
    await page.screenshot({ path: path.join(evidence, 'failure.png') }).catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
