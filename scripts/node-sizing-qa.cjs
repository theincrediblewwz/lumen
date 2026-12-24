// Exercise the real board in an isolated WebKit fixture with synthetic notes.
const assert = require('node:assert/strict');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LSQ_UI_URL || 'http://localhost:5198';
const sample = '第一行\n第二行\n\n隔一行\n\n\n隔两行\n' + '这是新粘贴的长段落。'.repeat(46);

(async () => {
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const live = page.locator('.board-canvas-live');
  const card = live.locator('.node-card[data-node-id="a"]');
  const toggle = card.locator('.node-title-preview-toggle');
  const heat = live.locator('.heat-selection[data-heat-node="a"]');
  const saved = () => page.getByRole('button', { name: '已保存', exact: true }).waitFor();
  const board = () => page.evaluate(() => JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board);
  const open = async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__fixtureReactMounted);
    await page.getByText('桌面夹', { exact: true }).dblclick();
    await page.getByText('尺寸验证', { exact: true }).click();
    await live.waitFor();
  };
  const geometry = () => card.evaluate(el => ({
    width: el.offsetWidth, height: el.offsetHeight,
    padding: el.offsetHeight - el.querySelector('.node-card-content').offsetHeight,
  }));
  const center = async element => {
    const box = await element.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const checkLines = async target => {
    const rows = await target.evaluate(el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const top = [];
      while (walker.nextNode() && top.length < 4) {
        if (!walker.currentNode.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        top.push(range.getBoundingClientRect().top);
      }
      return top.map(y => Math.round((y - top[0]) / (top[1] - top[0])));
    });
    assert.deepEqual(rows, [0, 1, 3, 6]);
  };

  try {
    await page.goto(base + '/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&captureQA');
    await page.evaluate(() => {
      const time = new Date().toISOString();
      const node = { x:260, y:130, w:240, docs:[], created_at:time, updated_at:time };
      const graph = { version:1, id:'board', projectId:'project', name:'尺寸验证', edges:[],
        viewport:{x:95,y:105,zoom:.65}, created_at:time, updated_at:time,
        nodes:[{...node,id:'a',title:'原始标题'}, {...node,id:'b',title:'相邻节点',x:820,y:600}] };
      localStorage.setItem('lumen.fixture-capture', JSON.stringify({documents:{},boards:{board:graph},chats:null}));
    });
    page.setDefaultTimeout(10000);
    await open();
    await card.dblclick();
    const input = card.locator('.node-title-input');
    await input.fill(sample);
    assert.equal(await card.locator('.node-title').count(), 0);
    await toggle.click();
    await checkLines(card.locator('.node-title'));
    await toggle.click();
    assert.equal(await input.inputValue(), sample);
    assert.equal(await card.locator('.node-title').count(), 0);
    await page.mouse.click(45,500);
    await saved();
    await checkLines(card.locator('.node-title'));
    const size = await geometry();
    assert.ok(size.width >= 340 && size.width <= 610 && size.height < 1.35 * size.width && size.padding < 32);
    console.log('title, optional preview and spacing', size);
    await open();
    await card.waitFor();
    assert.equal((await board()).nodes[0].title, sample);
    await checkLines(card.locator('.node-title'));
    await card.dblclick({position:{x:45,y:32}});
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await page.mouse.click(45,500);
    await card.click({position:{x:65,y:24}});
    await page.locator('.np-close').click();
    const start = await card.boundingBox();
    const [x,y] = await center(card.locator('.corner-ne'));
    await page.mouse.move(x,y);
    await page.mouse.down();
    for (const [dx,dy] of [[0,40],[125,121],[125,127],[125,121],[126,129],[120,8]]) {
      await page.mouse.move(x+dx,y+dy);
      await page.waitForFunction(expected => Math.abs(
        document.querySelector('.node-card[data-node-id="a"]').getBoundingClientRect().top - expected) < 2, start.y+dy);
      const current = await geometry();
      assert.ok(current.padding < 32 && current.height < size.height);
    }
    await page.mouse.up();
    await saved();
    console.log('upper edge tracks the pointer', await geometry());
    await page.locator('.quick-move-toggle').click();
    for (let i=0; i<12; i++) await page.keyboard.press('Meta+-');
    await live.locator('.heat-cell[data-count="2"]').waitFor();
    await heat.waitFor();
    await page.waitForTimeout(450);
    const before = await board();
    const [hx,hy] = await center(heat);
    await page.mouse.move(hx,hy);
    await page.mouse.down();
    await page.mouse.move(hx+285,hy+95,{steps:12});
    await page.mouse.up();
    await saved();
    const after = await board();
    const [ex,ey] = await center(heat);
    assert.ok(Math.abs(ex-hx-285)<2 && Math.abs(ey-hy-95)<2);
    assert.deepEqual(after.nodes[1],before.nodes[1]);
    assert.deepEqual(after.viewport,before.viewport);
    assert.ok(after.nodes[0].x > before.nodes[0].x);
    await page.getByRole('button',{name:'撤销',exact:true}).click();
    await saved();
    assert.deepEqual((await board()).nodes,before.nodes);
    await page.getByRole('button',{name:'重做',exact:true}).click();
    await saved();
    assert.deepEqual((await board()).nodes,after.nodes);
    await page.locator('.quick-move-toggle').click();
    assert.equal(await heat.count(),0);
    console.log('merged heat drag and undo/redo', before.viewport.zoom);
    await open();
    assert.deepEqual((await board()).nodes, after.nodes);
    await page.locator('.canvas-zoom-label').click();
    await page.waitForTimeout(500);
    await page.mouse.click(45,500);
    await page.evaluate(text => {
      const paste = new Event('paste',{bubbles:true,cancelable:true});
      Object.defineProperty(paste,'clipboardData',{value:{files:[],getData:()=>text}});
      document.body.dispatchEvent(paste);
    }, sample);
    const doc = live.locator('.node-page-columns .markdown-body').first();
    await doc.waitFor();
    await checkLines(doc);
    await saved();
    assert.ok((await board()).nodes.at(-1).w > 420);
    console.log('canvas paste with Markdown document preserves line positions');
    // Reopen a legacy board with a stale explicit height, then a card whose
    // content actually exceeds the old 4000-unit resize cap at 48% zoom.
    await page.evaluate(text => {
      const fixture = JSON.parse(localStorage.getItem('lumen.fixture-capture'));
      const board = fixture.boards.board;
      const note = { ...board.nodes[0], title:text, x:80, y:100, h:9000, w:720, appearance:{fontSize:20} };
      board.nodes = [note, { ...note, id:'huge', x:1000, w:265, title:text.repeat(8) }];
      board.viewport = { zoom:.48, x:120, y:130 };
      localStorage.setItem('lumen.fixture-capture',JSON.stringify(fixture));
    }, sample);
    await open();
    await card.waitFor();
    assert.ok((await geometry()).padding < 32);
    const huge = live.locator('[data-node-id="huge"]');
    await huge.click({position:{x:40,y:25}});
    await page.locator('.np-close').click();
    const initial = await huge.boundingBox();
    assert.ok(initial.height > 4000 * .48);
    const [right, top] = await center(huge.locator('.corner-ne'));
    await page.mouse.move(right, top);
    await page.mouse.down();
    await page.mouse.move(right+5, top+8);
    await page.mouse.up();
    await saved();
    assert.ok(Math.abs((await huge.boundingBox()).y - initial.y - 8) < 2);
    console.log('48% zoom, stale height and oversized title resize');

    // A one-row measurement used to reset the entire panel to the top on
    // the first keystroke. Exercise both native sizing and the legacy path.
    for (const legacy of [false, true]) {
      if (legacy) {
        await page.addInitScript(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => args[0] === 'field-sizing' ? false : supports(...args);
        });
        await open();
        await page.addStyleTag({ content: '.np-title { field-sizing: fixed !important; }' });
      }
      await huge.click({position:{x:40,y:25}});
      const title = page.locator('.np-title');
      const body = page.locator('.np-body');
      const point = await body.evaluate(el => {
        el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
        const rect = el.getBoundingClientRect();
        return [rect.left + 80, rect.top + rect.height / 2];
      });
      await page.mouse.click(...point);
      const position = () => title.evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { scroll:el.closest('.np-body').scrollTop, top:el.getBoundingClientRect().top,
          caret:el.selectionStart, focused:el === document.activeElement, length:el.value.length };
      });
      const start = await position();
      assert.ok(start.focused && start.scroll > 500 && start.caret > 0 && start.caret < start.length);
      const check = async offset => {
        const now = await position();
        assert.ok(now.focused && now.caret === start.caret + offset);
        assert.ok(Math.abs(now.scroll - start.scroll) < 1 && Math.abs(now.top - start.top) < 1,
          JSON.stringify({ legacy, start, now }));
      };
      await page.keyboard.insertText('测');
      await check(1);
      await page.keyboard.press('Enter');
      await check(2);
      await page.keyboard.press('Backspace');
      await check(1);
      const snippet = '试文本\n另起一行';
      await page.keyboard.insertText(snippet);
      await saved();
      await check(1 + snippet.length);
      assert.equal((await board()).nodes.find(n => n.id === 'huge').title, await title.inputValue());
      await page.locator('.np-close').click();
      console.log('stable title caret and scroll offset', legacy ? 'legacy' : 'default', start.scroll);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
