// Run against the isolated macOS fixture. Times are WebKit animation callbacks, not display FPS.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { webkit } = createRequire(import.meta.url)(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';

// Check real pointer capture separately, so forced geometry reads don't pollute timings.
async function checkLayers(page, canvas, heat) {
  const start = await canvas.evaluate((el, heat) => {
    const items = [heat ? '.heat-cell' : '.node-title', heat ? '.heat-arrows > g path' : '.edge-line',
      '.edge-label-hint, .edge-label-rendered'].map(selector => {
      const node = [...el.querySelectorAll(selector)].find(item => {
        const r = item.getBoundingClientRect();
        return r.x > 200 && r.x < 960 && r.y > 180 && r.y < 600;
      });
      if (!node) throw Error('Missing ' + selector);
      return { node, rect: node.getBoundingClientRect() };
    });
    window.panLayers = items;
    const first = items[0].rect;
    return { x: Math.round(first.x + first.width / 2), y: Math.round(first.y + first.height / 2) };
  }, heat);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const [dx, dy] of [[34, 20], [-16, 8], [11, -7]]) {
    await page.mouse.move(start.x + dx, start.y + dy, { steps: 5 });
    await page.waitForFunction(({ dx, dy }) => window.panLayers.every(({ node, rect }) => {
      const next = node.getBoundingClientRect();
      return node.isConnected && Math.abs(next.x - rect.x - dx) < .25 && Math.abs(next.y - rect.y - dy) < .25;
    }), { dx, dy }, { timeout: 2400 });
  }
  await page.mouse.up();
}

async function sample(browser, kind) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.addInitScript(kind => {
      const created_at = new Date().toISOString();
      const docs = kind === 'documents', heat = kind === 'heat';
      const documents = {};
      const columns = heat ? 36 : 23;
      const nodes = Array.from({ length: heat ? 1200 : 500 }, (_, i) => {
        const path = 'docs/page-' + i + '.md';
        if (docs) documents[path] = '第 ' + i + ' 页\n\n推导过程 $x^2 + y^2$\n\n$$\\sum_{k=1}^n k=\\frac{n(n+1)}{2}$$';
        return {
          id: 'n' + i, x: 80 + i % columns * (docs ? 430 : 300), y: 80 + Math.floor(i / columns) * (docs ? 350 : 145),
          w: docs ? 360 : 228,
          title: kind === 'math' ? '第 ' + i + ' 题，推导 $a_{' + i + '} = \\frac{1}{1+x^2}$ 的导数' : '第 ' + i + ' 条笔记',
          docs: docs ? [{ title: '笔记', path, bytes: documents[path].length }] : [],
          heatLabel: heat && i % 11 === 0 ? { name: '章节' + i, color: '#328144', fontSize: 16 } : undefined,
          created_at, updated_at: created_at,
        };
      });
      const edges = nodes.slice(1).map((n, i) => ({
        id: 'e' + i, from: nodes[i].id, to: n.id, directed: true, created_at,
        label: i % 2 ? '联系 ' + i : undefined,
      }));
      const board = {
        version: 1, id: 'board', projectId: 'project', name: '平移测试', nodes, edges,
        viewport: { x: 0, y: 0, zoom: { plain: .72, math: .36, documents: .45, heat: .2 }[kind] },
        created_at, updated_at: created_at,
      };
      localStorage.setItem('lumen.fixture-capture', JSON.stringify({ documents, boards: { board }, chats: null }));
    }, kind);
    await page.goto(base + '/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&captureQA');
    await page.getByText('桌面夹', { exact: true }).dblclick();
    await page.getByText('平移测试', { exact: true }).click();
    const live = page.locator('.board-canvas-live');
    await live.locator(kind === 'heat' ? '.heat-region' : kind === 'plain' ? '.node-card' : '.node-card .katex').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(950);
    const start = await live.evaluate(el => {
      const { left, top } = el.getBoundingClientRect();
      for (let y = 410; y < 560; y += 5) for (let x = 1040; x < 1210; x += 5) {
        const p = { x: Math.round(left + x), y: Math.round(top + y) };
        if (document.elementFromPoint(p.x, p.y) === el) return p;
      }
      throw Error('No blank space');
    });
    await page.mouse.move(start.x, start.y);
    await live.evaluate(el => el.addEventListener('pointerdown', event => { window.panPointer = event.pointerId; }, { once: true }));
    await page.mouse.down();
    const result = await live.evaluate(async (el, start) => {
      const world = el.querySelector('.heat-pan') || el.querySelector('.canvas-world');
      const count = el.querySelectorAll('.heat-region, .node-card').length;
      const transforms = [], intervals = [];
      let writes = 0;
      const observer = new MutationObserver(records => { writes += records.length; });
      observer.observe(el, { subtree: true, attributeFilter: ['style', 'transform'] });
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      let last = performance.now();
      const dx = -720, dy = -144, steps = 120;
      let stale = 0;
      for (let i = 1; i <= steps; i++) {
        el.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, pointerId: window.panPointer, isPrimary: true, pointerType: 'mouse', buttons: 1,
          clientX: start.x + dx * i / steps, clientY: start.y + Math.round(dy * i / steps + 68 * Math.sin(i * Math.PI / 40)),
        }));
        await frame();
        const now = performance.now();
        intervals.push(now - last);
        last = now;
        const matrix = new DOMMatrixReadOnly(world.style.transform);
        transforms.push(matrix.e);
        if (Math.abs(matrix.e - dx * i / steps) > 1) stale++;
      }
      observer.disconnect();
      intervals.sort((a, b) => a - b);
      const quantile = n => +intervals[Math.ceil(steps * n) - 1].toFixed(1);
      return {
        count, dx, dy, steps, writes, stale, positions: new Set(transforms).size,
        median: quantile(.5), p95: quantile(.95), worst: quantile(1),
        over25: intervals.filter(t => t > 25).length, total: Math.round(intervals.reduce((a,b) => a + b)),
      };
    }, start);
    await page.mouse.move(start.x + result.dx, start.y + result.dy);
    await page.mouse.up();
    await page.waitForFunction(x => JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board.viewport.x === x, result.dx, {timeout: 4200});
    const state = await live.evaluate((el, kind) => {
      const board = JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board;
      const m = new DOMMatrixReadOnly((el.querySelector('.heat-pan') || el.querySelector('.canvas-world')).style.transform);
      if (kind === 'math') {
        const cards = new Map([...el.querySelectorAll('.node-card')].map(card => [card.dataset.nodeId, card]));
        for (const node of board.nodes) {
          const x = node.x * m.a + m.e, y = node.y * m.a + m.f;
          if (x < 0 || y < 0 || x > el.clientWidth || y > el.clientHeight) continue;
          const card = cards.get(node.id);
          const box = card?.getBoundingClientRect();
          const html = card?.querySelector('.node-title .katex-html');
          if (!html?.childElementCount || card.querySelector('.katex-error')) throw Error('Missing math ' + node.id);
          for (const part of html.children) {
            const r = part.getBoundingClientRect();
            if (!r.width || !r.height || r.left < box.left - 1 || r.right > box.right + 1 ||
              r.top < box.top - 1 || r.bottom > box.bottom + 1) throw Error('Clipped math ' + node.id);
          }
        }
      }
      return { x: m.e, y: m.f, saved: board.viewport, nodes: board.nodes.length,
        labels: el.querySelectorAll('.edge-label-hint,.edge-label-rendered').length, math: el.querySelectorAll('.katex').length };
    }, kind);
    assert.deepEqual([state.x, state.y, state.saved.y], [result.dx, result.dy, result.dy]);
    assert.equal(state.nodes, kind === 'heat' ? 1200 : 500);
    assert.ok(state.labels && result.positions > 0);
    if (kind === 'math' || kind === 'documents') assert.ok(state.math > 0);
    if (!process.env.LSQ_PAN_BASELINE) {
      assert.equal(result.positions, result.steps, 'Pointer samples did not all reach the camera');
      assert.equal(result.stale, 0, 'Camera lagged behind the previous input frame');
      if (kind === 'math' || kind === 'plain') assert.ok(result.writes < result.steps * 10, 'Per-label writes returned');
      if (kind !== 'documents') await checkLayers(page, live, kind === 'heat');
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({kind, ...result, ...state}));
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await webkit.launch();
  try {
    const selected = process.argv.slice(2);
    for (const kind of selected.length ? selected : ['plain', 'math', 'documents', 'heat']) await sample(browser, kind);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
