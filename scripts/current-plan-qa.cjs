// Isolated WebKit UI. All tool replies, files and IPC are synthetic. Native transactions have separate Rust tests.
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const out = process.env.LSQ_UI_EVIDENCE || 'output/playwright';
fs.mkdirSync(out, { recursive: true });
async function exercise(browser, doc, accept) {
  const page = await browser.newPage({ viewport: { width: doc ? 620 : 960, height: 710 } });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.addInitScript(() => {
    localStorage.setItem('lumen.fixture-board-policy', JSON.stringify({ enabled: true, revision: 12, keep: 20 }));
  });
  try {
    await page.goto(
      base +
        '/scripts/knowledge-ui-fixture.html?platform=macos&mode=ai&project=project&board=board&name=测试&captureQA=1&operationsQA=1&nodes=1',
    );
    const input = page.getByLabel('输入问题', { exact: true });
    await input.waitFor();
    await page.evaluate(async (doc) => {
      const events = await import('/src/sync/events.ts');
      events.registerEditorFlush(async () => {});
      events.registerLibraryRefresh(async () => {});
      const initial = window.__TAURI_INTERNALS__.invoke;
      const state = (window.planQA = { requests: [], reads: [], prepares: [], applies: 0, undos: 0, discards: 0 });
      const ref = { projectId: 'project', boardId: 'board' };
      const snapshot = await initial('board_load', ref);
      snapshot._disk_revision = 'r1';
      if (doc)
        Object.assign(snapshot, {
          name: '论文初稿',
          nodes: [],
          edges: [],
          markdownDocument: {
            version: 1,
            fileName: '论文.md',
            original: '# 研究目标\n初稿\n\n## 公式\n$x^2$\n',
          },
        });
      const receipt = { id: 'plan_test', changeCount: 1, currentBoard: ref, destinations: [] };
      window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        if (cmd === 'board_load') return structuredClone(snapshot);
        if (cmd === 'workspace_ai_latest') return null;
        if (cmd === 'workspace_ai_read') {
          state.reads.push(args);
          return { data: { rows: [{ edgeId: 'link', label: '原因' }] }, revisions: { 'index.json': 'r' } };
        }
        if (cmd === 'workspace_ai_prepare') {
          state.prepares.push(args);
          const op = args.batch.operations[0];
          if (doc && op.op !== 'replace_sections') throw Error('未生成章节修改');
          return {
            ...receipt,
            changes: [
              doc
                ? {
                    action: '修改 Markdown 章节',
                    location: '论文初稿 · 改写 研究目标',
                    before: '初稿\n',
                    after: op.replacement,
                    removes: false,
                  }
                : {
                    action: '更新连线',
                    location: '合成学习白板 · 提出问题 → 推导结果',
                    before: '原因',
                    after: '验证推导',
                    removes: false,
                  },
            ],
          };
        }
        if (cmd === 'workspace_ai_apply') {
          state.applies++;
          snapshot._disk_revision = 'r2';
          return receipt;
        }
        if (cmd === 'workspace_ai_discard') {
          state.discards++;
          return;
        }
        if (cmd === 'workspace_ai_undo') {
          state.undos++;
          return;
        }
        if (cmd === 'ai_chat_stream') {
          const request = JSON.parse(args.body);
          const n = state.requests.push(request) - 1;
          const op = doc
            ? { op: 'edit_section', sectionId: 'section-0', revision: 'r1', body: '本节讨论扰动如何沿流向传播。\n\n' }
            : { op: 'update_edge', edgeId: 'link', label: '验证推导' };
          const name = n ? 'propose_board_changes' : 'inspect_current_board';
          const params = n ? { operations: [op] } : { query: { kind: doc ? 'sections' : 'edges' } };
          const delta =
            n > 1
              ? { content: '交互检查完成' }
              : {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'plan-' + n,
                      type: 'function',
                      function: { name, arguments: JSON.stringify(params) },
                    },
                  ],
                };
          const data =
            'data: ' +
            JSON.stringify({ choices: [{ delta, finish_reason: n > 1 ? 'stop' : 'tool_calls' }] }) +
            '\n\ndata: [DONE]\n\n';
          window.__fixtureEmit('ai://chunk', { requestId: args.requestId, data });
          window.__fixtureEmit('ai://done', { requestId: args.requestId });
          return;
        }
        return initial(cmd, args);
      };
      window.dispatchEvent(new Event('focus'));
    }, doc);
    await input.fill(doc ? '请改写研究目标，保留公式小节。' : '把原因这条连线的名字改成验证推导。');
    await input.press('Enter');
    const dialog = page.getByRole('alertdialog', { name: '核对本板改动' });
    await dialog.waitFor();
    const text = await dialog.innerText();
    assert.ok(text.includes(doc ? '沿流向传播' : '验证推导'));
    const state = () => page.evaluate(() => window.planQA);
    const pending = await state();
    assert.equal(pending.applies, 0);
    assert.ok(pending.requests[0].tools.some((t) => t.function.name === 'propose_board_changes'));
    assert.equal(
      pending.requests[0].tools.some((t) => t.function.name === 'apply_board_operations'),
      !doc,
    );
    assert.equal(pending.prepares[0].grant.grantRevision, 12);
    assert.deepEqual(pending.prepares[0].batch.operations[0].board, { projectId: 'project', boardId: 'board' });
    if (doc) {
      assert.ok(!JSON.stringify(pending.requests).includes('$x^2$'));
      assert.ok(!pending.prepares[0].batch.operations[0].replacement.includes('公式'));
    } else assert.deepEqual(pending.prepares[0].expectedRevisions, { 'index.json': 'r' });
    if (!accept) await page.keyboard.press('Escape');
    else {
      await dialog.evaluate((el) =>
        Promise.all(
          [...(el.parentElement?.getAnimations() ?? []), ...el.getAnimations()].map((animation) =>
            animation.finished.catch(() => {}),
          ),
        ),
      );
      await page.screenshot({ path: path.join(out, doc ? 'section-edit.png' : 'board-proposal.png') });
      await dialog.getByRole('button', { name: '应用方案' }).click();
    }
    await page.getByText('交互检查完成', { exact: false }).first().waitFor();
    assert.equal((await state()).applies, Number(accept));
    if (accept) {
      await page.getByRole('button', { name: '撤销最近的本板方案' }).click();
      await page.getByRole('button', { name: '撤销方案', exact: true }).click();
      await page.waitForFunction(() => window.planQA.undos === 1);
    }
    assert.deepEqual(errors, []);
    console.log({ doc, accept, passed: true });
  } catch (e) {
    console.error(
      await page
        .locator('body')
        .innerText()
        .then((t) => t.slice(-400)),
      errors,
    );
    await page.screenshot({ path: path.join(out, 'current-fail.png') });
    throw e;
  } finally {
    await page.close();
  }
}
(async () => {
  const browser = await webkit.launch({ headless: true });
  try {
    for (const doc of [false, true]) for (const accept of [true, false]) await exercise(browser, doc, accept);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
