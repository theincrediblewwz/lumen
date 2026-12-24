// Real React flows with delayed synthetic IPC; no personal files or providers.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium,webkit}=require(process.env.LSQ_PLAYWRIGHT_MODULE||'playwright');
const base=process.env.LSQ_UI_URL||'http://127.0.0.1:5198',output=process.env.LSQ_UI_EVIDENCE||'output/playwright';fs.mkdirSync(output,{recursive:true});
let browser,page;const errors=[],checks=[];
const url=(mode='ai',extra='')=>`${base}/scripts/knowledge-ui-fixture.html?platform=macos&mode=${mode}&project=project&board=board&name=生命周期&captureQA=1&nodes=1&keychainQA=1${extra}`;
async function shot(name){await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});}
async function ready(){await page.locator('.ai-msg').first().waitFor();await page.evaluate(async()=>{const e=await import('/src/sync/events.ts');e.registerEditorFlush(async()=>{});e.registerLibraryRefresh(async()=>{});});}
async function send(text){await page.getByRole('textbox',{name:'输入问题',exact:true}).fill(text);await page.getByRole('textbox',{name:'输入问题',exact:true}).press('Enter');}
async function done(){await page.waitForFunction(()=>{const r=[...document.querySelectorAll('.ai-root')].find(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');return r&&!r.querySelector('.ai-progress')&&!r.querySelector('button[aria-label="停止"]')&&!r.querySelector('.ai-input')?.disabled;});}
const latest=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('lumen.fixture-capture')).chats.conversations.at(-1));
(async()=>{
 const engine=process.env.LSQ_UI_BROWSER||'chromium';browser=await(engine==='webkit'?webkit:chromium).launch({headless:true,...(engine==='chromium'&&process.env.LSQ_UI_CHANNEL?{channel:process.env.LSQ_UI_CHANNEL}:{})});const context=await browser.newContext({viewport:{width:1180,height:820}});page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(url());await ready();await page.evaluate(()=>{window.__fixtureStreamDelay=500;window.__fixtureReasoning=600;window.__fixtureChatSaveDelay=900;});await send('生命周期完整回答');
 await page.locator('.ai-progress').filter({hasText:'正在等待模型响应'}).waitFor();for(const name of ['新对话','历史对话','设置'])assert.equal(await page.getByRole('button',{name,exact:true}).isDisabled(),false);
 await page.evaluate(()=>window.__fixtureEmit('tauri://close-requested',{}));await page.waitForFunction(()=>window.__fixtureWindowCommands.includes('plugin:window|hide'));assert.equal(await page.evaluate(()=>window.__fixtureWindowCommands.includes('plugin:window|destroy')),false);
 await page.locator('.ai-progress').filter({hasText:'模型正在思考'}).waitFor();assert.equal((await page.locator('.ai-root').innerText()).includes('synthetic private reasoning'),false);await shot('lifecycle-01-reasoning-status');
 await page.locator('.ai-progress').filter({hasText:'正在保存对话'}).waitFor();assert.equal(await page.getByRole('button',{name:'新对话',exact:true}).isDisabled(),false);await page.keyboard.press('Escape');await done();assert.ok((await latest()).messages.some(m=>m.role==='assistant'&&m.content.includes('合成凭据验收通过')));
 checks.push('navigation stays available during preparation/generation/final save; native chat close hides its running controller; progress stays public and reasoning text private');
 await page.evaluate(()=>{window.__fixtureChatSaveDelay=0;window.__fixtureStreamDelay=0;window.__fixtureReasoning=0;window.__fixtureFailFinalSave=true;});await send('保存失败仍保留回答');await page.getByRole('button',{name:'重试保存对话',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'新对话',exact:true}).isDisabled(),false);assert.ok((await page.locator('.ai-messages').innerText()).includes('合成凭据验收通过'));await shot('lifecycle-02-save-retry');await page.evaluate(()=>{window.__fixtureFailFinalSave=false;});await page.getByRole('button',{name:'重试保存对话',exact:true}).click();await done();assert.ok((await latest()).messages.some(m=>m.content==='保存失败仍保留回答'));
 checks.push('failed final persistence retains the complete answer and allows navigation while keeping a retryable controller');
 await page.evaluate(()=>{window.__fixtureChatsReadDelay=1400;window.__fixtureEmit('lumen://library-changed',{});});await page.waitForFunction(()=>window.__fixtureOldReadStarted);await send('旧读取不能覆盖新回答');await done();await page.waitForFunction(()=>window.__fixtureOldReadReturned);assert.ok((await page.locator('.ai-messages').innerText()).includes('旧读取不能覆盖新回答'));assert.ok((await latest()).messages.some(m=>m.content==='旧读取不能覆盖新回答'));
 checks.push('a history read started before a complete newer generation cannot overwrite its final answer after returning');
 await page.goto(url('ai-fallback'));await page.waitForFunction(()=>window.__fixtureReactMounted===true);const openOverlay=()=>page.evaluate(async()=>{const{OPEN_AI_EVENT}=await import('/src/ai/aiWindow.ts');window.dispatchEvent(new CustomEvent(OPEN_AI_EVENT,{detail:{projectId:'project',boardId:'board',boardName:'原白板'}}));});await openOverlay();await ready();await page.evaluate(()=>{window.__fixtureStreamDelay=800;});await send('浮层保持原会话');await page.locator('.ai-progress').filter({hasText:'正在等待模型响应'}).waitFor();await page.locator('.ai-overlay-backdrop:visible').click({position:{x:3,y:3}});assert.equal(await page.locator('.ai-overlay-panel:visible').count(),0);await page.waitForFunction(()=>JSON.parse(localStorage.getItem('lumen.fixture-capture')).chats.conversations.some(c=>c.messages.some(m=>m.content==='浮层保持原会话')&&c.messages.at(-1).role==='assistant'));await openOverlay();await page.locator('.ai-messages').filter({hasText:'浮层保持原会话'}).waitFor();await done();await page.getByRole('button',{name:'关闭',exact:true}).click();assert.equal(await page.locator('.ai-overlay-panel:visible').count(),0);
 checks.push('fallback backdrop hides rather than destroys its running conversation; reopening shows the completed durable answer');
 // Use the actual App flush/refresh bridge, including a dirty viewport save.
 await page.evaluate(()=>localStorage.setItem('lumen.fixture-board-policy',JSON.stringify({enabled:true,revision:1,keep:20})));
 await page.goto(url('main','&operationsQA=1'));await page.locator('.project-tile.is-project').filter({hasText:'桌面夹'}).dblclick();await page.locator('.project-tile.is-board').filter({hasText:'合成学习白板'}).click();await page.locator('.node-card').first().waitFor();
 await page.evaluate(async()=>{const {OPEN_AI_EVENT}=await import('/src/ai/aiWindow.ts');window.dispatchEvent(new CustomEvent(OPEN_AI_EVENT,{detail:{projectId:'project',boardId:'board',boardName:'主窗口白板'}}));window.__fixtureStreamDelay=350;window.__fixtureWriteBatches=2;});await page.locator('.ai-msg').first().waitFor();await send('连续两批建树');await page.locator('.ai-progress').filter({hasText:'正在等待模型响应'}).waitFor();await page.evaluate(()=>window.__fixtureEmit('tauri://close-requested',{}));assert.equal(await page.evaluate(()=>window.__fixtureWindowCommands.includes('plugin:window|destroy')),false);
 // Save a viewport while the provider runs, as the canvas does on pan/focus.
 await page.evaluate(async()=>{const {api}=await import('/src/api.ts');const board=await api.boardLoad('project','board');board.viewport={x:77,y:23,zoom:1.3};await api.boardSave(board);});await done();assert.equal(await page.evaluate(()=>window.__fixtureOperationCalls.length),2);assert.equal((await page.locator('.ai-root').innerText()).includes('本批未写入'),false);assert.ok((await latest()).messages.some(m=>m.content.includes('已完成整理')));await shot('lifecycle-03-two-batches');
 checks.push('actual main editor flush/refresh supports two successive AI batches despite viewport changes; main close cannot destroy an active fallback chat');
 // Reject real changes; this is a different contract from presentation rebasing.
 await page.evaluate(()=>{window.__fixtureWriteBatches=1;window.__fixtureOperationCalls.length=0;window.__fixtureStreamDelay=600;});await send('业务并发保护');await page.locator('.ai-progress').filter({hasText:'正在等待模型响应'}).waitFor();await page.evaluate(async()=>{const {api}=await import('/src/api.ts');const board=await api.boardLoad('project','board');board.nodes[0].title='用户刚修改的标题';await api.boardSave(board);});await done();assert.equal(await page.evaluate(()=>window.__fixtureOperationCalls.length),0);await page.getByText(/白板内容已被修改/).waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards.board.nodes[0].title),'用户刚修改的标题');
 checks.push('real node edits while waiting are rejected without a write or overwrite');
 await page.locator('.ai-icon-btn[aria-label=设置]').click();const address=page.getByLabel('API 地址',{exact:false});await address.fill('https://gateway.example/openai?region=cn');await page.locator('.ai-endpoint').filter({hasText:'https://gateway.example/openai/chat/completions?region=cn'}).waitFor();await address.fill('https://gateway.example/v1/chat/completions?region=cn');assert.equal((await page.locator('.ai-endpoint').innerText()).split('chat/completions').length-1,2);await shot('lifecycle-04-resolved-endpoint');
 checks.push('settings previews the effective endpoint for custom prefixes and complete URLs while preserving query parameters');
 await page.goto(url());
 const draft = page.getByRole('textbox',{name:'输入问题',exact:true});
 await draft.fill('用来测试切换的草稿');
 await page.getByRole('button',{name:'新对话',exact:true}).click();
 const draftBadge = page.locator('.ai-background-task').filter({hasText:'草稿'});
 await draftBadge.waitFor();
 for (const width of [1180, 520]) {
  await page.setViewportSize({width,height:720});
  const bounds = await draftBadge.boundingBox();
  assert.ok(bounds.x >= 78 && bounds.x + bounds.width <= width);
 }
 await shot('lifecycle-05-draft-clear-of-window-controls');
 await draftBadge.click();
 assert.equal(await draft.inputValue(),'用来测试切换的草稿');
 checks.push('the Mac chat draft stays clear of window controls and restores its original input when clicked');
 await page.goto(url('ai','&timingQA=1'));
 await ready();
 await page.evaluate(async()=>{
  const {api}=await import('/src/api.ts');
  const board=await api.boardSnapshot('project','board');
  const template=board.nodes[0];
  board.nodes.push({...template,id:'fresh-node',title:'窗口打开后新增',docs:[]},{...template,id:'untitled-node',title:'',docs:[],summary:'无标题节点的正文'});
  // Model the case where the independent chat has not received an editor event.
  await window.__TAURI_INTERNALS__.invoke('board_save',{board,expectedRevision:board._disk_revision});
  window.__fixtureStreamDelay=350;
  window.__fixtureBodyDelay=420;
  window.__fixtureReasoning=450;
  window.__fixtureRetry={delayMs:300};
  window.__fixtureTokenDelay=18;
  window.__fixtureChatSaveDelay=160;
  window.__fixtureProgress=[];
  const observe=new MutationObserver(()=>{
   const progress=document.querySelector('.ai-progress')?.textContent;
   if(progress&&window.__fixtureProgress.at(-1)!==progress)window.__fixtureProgress.push(progress);
  });
  observe.observe(document.body,{childList:true,subtree:true,characterData:true});
 });
 await send('请引用刚新增的节点');
 await done();
 const stages=await page.evaluate(()=>window.__fixtureProgress);
 const expected=['自动重试','等待首个流数据块','模型正在思考','正在生成回答','正在保存对话'];
 const stageIndexes=expected.map(label=>stages.findIndex(stage=>stage.includes(label)));
 assert.ok(stageIndexes.every((index,i)=>index>=0&&(i===0||stageIndexes[i-1]<index)),JSON.stringify(stages));
 const citation=page.locator('.ai-msg-assistant [data-node-id="fresh-node"]').last();
 assert.equal(await citation.textContent(),'窗口打开后新增');
 assert.equal(await page.locator('.ai-msg-assistant [data-node-id="untitled-node"]').last().textContent(),'无标题节点');
 assert.equal(await page.locator('.ai-msg-assistant [data-node-id="missing-node"].is-missing').last().textContent(),'未知节点');
 const timing=page.locator('.ai-response-timing');
 await timing.locator('summary').click();
 const measurements=await timing.locator('dt').evaluateAll(labels=>Object.fromEntries(labels.map(label=>[label.textContent,label.nextElementSibling.textContent])));
 const ms=label=>parseFloat(measurements[label])*(measurements[label].includes('毫秒')?1:1000);
 assert.ok(ms('等待服务响应头')>=590);
 assert.ok(ms('收到首个流数据块')-ms('等待服务响应头')>=340);
 assert.ok(ms('收到首段正文')-ms('收到思考信号')>=340);
 assert.ok(ms('保存原始提问')>=120&&ms('保存回答与释放会话')>=120);
 assert.ok(ms('点击发送到收到首段正文')>=ms('收到首段正文'));
 assert.equal(ms('自动重试 · 1 次预定等待'),300);
 fs.writeFileSync(path.join(output,'synthetic-response-timing.json'),JSON.stringify({measurements,realProviderCalls:0},null,2)+'\n');
 assert.equal((await timing.innerText()).includes('synthetic private reasoning'),false);
 await shot('lifecycle-06-response-timings');
 checks.push('response details measure retry delay, headers, first body, reasoning, visible answer and save, without recording response contents');
 await timing.locator('summary').click();
 await page.evaluate(async()=>{
  const {api}=await import('/src/api.ts');
  const board=await api.boardLoad('project','board');
  board.nodes.find(node=>node.id==='fresh-node').title='保存后即时更新';
  await api.boardSave(board);
 });
 await page.getByText('保存后即时更新',{exact:true}).first().waitFor();
 assert.equal(await citation.textContent(),'保存后即时更新');
 await page.locator('.ai-conversation-tools summary').click();
 await page.getByText('把本对话存为新节点',{exact:true}).waitFor();
 await page.getByText('把本对话存为已有节点的文档',{exact:true}).waitFor();
 await page.setViewportSize({width:520,height:720});
 const actions=page.locator('.ai-conversation-action-list');
 assert.ok(await actions.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
 await shot('lifecycle-07-conversation-actions');
 await page.keyboard.press('Escape');
 await actions.waitFor({state:'detached'});
 await page.locator('.ai-conversation-tools summary').click();
 await actions.waitFor();
 await page.locator('.ai-input').click();
 await actions.waitFor({state:'detached'});
 await shot('lifecycle-07b-composer');
 checks.push('old-window captions use the new send snapshot and live saved titles, distinguish untitled and nonexistent nodes, and state both conversation destinations at narrow widths');
 await page.setViewportSize({width:1180,height:820});
 await page.evaluate(()=>{
  const config=JSON.parse(localStorage.getItem('lumen.ai.v1'));
  delete config.toolRounds;delete config.boardWriteBatches;
  Object.assign(config,{contextBudget:8000,memoryMode:'off'});
  localStorage.setItem('lumen.ai.v1',JSON.stringify(config));
  localStorage.setItem('lumen.fixture-board-policy',JSON.stringify({enabled:true,revision:3,keep:20}));
 });
 const budgetUrl=url('ai','&budgetQA=1');
 await page.goto(budgetUrl);await ready();
 await page.getByRole('button',{name:'新对话',exact:true}).click();
 await page.evaluate(()=>{window.__fixtureBudgetScenario={prefix:'多批整理',round:0,batches:8};});
 await send('请整理合成白板上的八项内容');
 await page.getByText('合成整理全部完成。',{exact:true}).waitFor();
 await done();
 assert.equal(await page.evaluate(()=>window.__fixtureOperationCalls.length),8);
 assert.ok(await page.evaluate(()=>window.__fixtureCatalogRequests.some(r=>r.messages.some(m=>m.content.includes('轮工具记录已压缩')))));
 await page.getByRole('button',{name:'设置',exact:true}).click();
 const rounds=page.getByRole('spinbutton',{name:'单次发送的工具轮次',exact:true});
 const batches=page.getByRole('spinbutton',{name:'单次发送的白板写入批次',exact:true});
 assert.equal(await rounds.inputValue(),'64');
 assert.equal(await batches.inputValue(),'96');
 await rounds.fill('2');
 await batches.fill('96');
 await page.getByRole('button',{name:'保存',exact:true}).click();
 await rounds.waitFor({state:'hidden'});
 await page.evaluate(()=>{window.__fixtureBudgetScenario={prefix:'暂停并续做',round:0,batches:7};});
 await send('合成暂停任务');
 const pause=page.locator('.ai-reply-pause');
 await pause.waitFor();
 await done();
 assert.match(await pause.innerText(),/已保存 2 批白板操作。.*工具轮次上限/);
 assert.equal(await page.locator('.ai-msg-assistant').last().evaluate(el=>el.classList.contains('is-error')),false);
 assert.equal(await page.evaluate(()=>window.__fixtureOperationCalls.length),10);
 assert.equal(await page.evaluate(()=>window.__fixtureCatalogRequests.at(-1).tool_choice),'none');
 assert.ok((await latest()).messages.at(-1).pause.includes('收尾说明'));
 await page.goto(budgetUrl);await ready();
 await pause.waitFor();
 const resume=page.getByRole('button',{name:'继续未完成部分',exact:true});
 await resume.click();
 assert.match(await page.getByRole('textbox',{name:'输入问题',exact:true}).inputValue(),/先检查当前白板和已保存回执/);
 assert.ok(await page.evaluate(()=>window.__fixtureCatalogRequests.length===0));
 await shot('lifecycle-08-resumable-limit');
 checks.push('default budgets complete eight large write batches; a saved two-round limit survives reopening with receipts and a continuation draft, rejecting a late tool call');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'chat-lifecycle-qa.json'),JSON.stringify({checks,errors,realProviderCalls:0,realCredentialsRead:0,nativeFilesystemVerifiedSeparately:true},null,2));await browser.close();console.log(JSON.stringify({pass:true,checks:checks.length,output}));
})().catch(async error=>{if(page){await shot('lifecycle-failure').catch(()=>{});fs.writeFileSync(path.join(output,'lifecycle-failure.txt'),await page.locator('body').ariaSnapshot().catch(()=>''));}if(browser)await browser.close();console.error(error);process.exitCode=1;});
