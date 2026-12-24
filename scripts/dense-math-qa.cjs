// Run against the local fixture with LSQ_UI_URL. All records live in an isolated browser context.
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';

async function check() {
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const created_at = new Date().toISOString();
      const nodes = Array.from({ length: 500 }, (_, i) => ({
        id: 'n' + i, x: 240 + i % 23 * 300, y: 125 + Math.floor(i / 23) * 145, w: 228,
        title: i === 0
          ? '长公式 $f(x)=\\sum_{k=1}^{n}\\frac{1}{1+x^k}+\\int_{0}^{1}a(x)g(x)\\,dx+\\frac{d}{dt}h(t)$'
          : '第 ' + i + ' 题，推导 $a_{' + i + '} = \\frac{1}{1+x^2}$ 的导数',
        docs: [], created_at, updated_at: created_at,
      }));
      const edges = nodes.slice(1).map((n, i) => ({
        id: 'e' + i, from: nodes[i].id, to: n.id, directed: true, created_at,
      }));
      const board = {
        version: 1, id: 'a', projectId: 'notes', name: '压力白板', nodes, edges,
        viewport: { x: 0, y: 0, zoom: 0.36 }, created_at, updated_at: created_at,
      };
      localStorage.setItem('lumen.fixture-navigation', JSON.stringify({
        projects: [{id: 'notes', name: '项目样本', created_at}], boards: [board],
        layout: {version: 1, projects: {}, boards: {}},
      }));
    });
    await page.goto(base + '/scripts/knowledge-ui-fixture.html?platform=macos&navigationQA=1');
    const tile = name => page.locator('.project-canvas').getByRole('button', {name, exact: true});
    await tile('项目样本').dblclick();
    await tile('压力白板').click();
    await page.locator('.board-canvas-live .node-title .katex').first().waitFor();
    const results = await page.evaluate(async () => {
      await document.fonts.ready;
      const el = document.querySelector('.board-canvas-live');
      const frame = () => new Promise(requestAnimationFrame);
      const settle = () => new Promise(resolve => setTimeout(resolve, 460));
      function inspect() {
        const world = el.querySelector('.canvas-world');
        if (el.querySelector('.heat-region')) {
          if (world.getAttribute('aria-hidden') !== 'true' || world.querySelector('[tabindex="0"]'))
            throw Error('Hidden card is keyboard reachable');
          const first = world.querySelector('.node-card');
          if (first) {
            const r = first.getBoundingClientRect();
            if (first.contains(document.elementFromPoint(r.left + 5, r.top + 5)))
              throw Error('Hidden card intercepted the pointer');
          }
          return 'heat';
        }
        if (world.querySelector('.node-card')?.tabIndex !== 0) throw Error('Lost the restored card tab stop');
        const cards = el.querySelectorAll('.canvas-world .node-card');
        for (const card of cards) {
          const html = card.querySelector('.node-title .katex-html');
          const box = card.getBoundingClientRect();
          if (!html?.childElementCount || card.querySelector('.katex-error') ||
              getComputedStyle(html).visibility !== 'visible') throw Error('Missing formula in ' + card.dataset.nodeId);
          for (const part of html.children) {
            const r = part.getBoundingClientRect();
            if (!r.width || !r.height || r.top < box.top - 1 || r.bottom > box.bottom + 1 ||
                r.left < box.left - 1 || r.right > box.right + 1) throw Error('Clipped formula in ' + card.dataset.nodeId);
          }
        }
        return cards.length;
      }
      await settle();
      const samples = [inspect()];
      for (const [count, deltaY] of [[16,-12], [14,12], [6,12], [6,-12], [1,480], [1,-480]]) {
        const world = el.querySelector('.canvas-world');
        const before = world.style.transform;
        for (let i = 0; i < count; i++) {
          el.dispatchEvent(new WheelEvent('wheel', {
            bubbles: true, cancelable: true, deltaY, clientX: 530, clientY: 420,
          }));
          await frame();
        }
        await settle();
        if (world.style.transform === before) throw Error('No zoom');
        samples.push(inspect());
      }
      return samples;
    });
    assert.ok(results[0] > 180 && results[1] > 100 && results[2] > 180);
    assert.equal(results[3], 'heat');
    assert.equal(results[5], 'heat');
    assert.equal(results[4], results[2]);
    assert.equal(results[6], results[2]);
    assert.deepEqual(errors, []);
    console.log('WebKit zoom with complete formulas:', results);
  } finally {
    await browser.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
