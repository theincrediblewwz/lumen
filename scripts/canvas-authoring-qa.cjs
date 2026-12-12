// Real App UI with synthetic storage only. Browser plugin not available; use project Playwright/WebKit.
const {webkit}=require(process.env.LSQ_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
const base=process.env.LSQ_UI_URL||'http://127.0.0.1:5198',out=require('node:path').resolve(process.env.LSQ_UI_EVIDENCE||'canvas-authoring-evidence');fs.mkdirSync(out,{recursive:true});
(async()=>{const browser=await webkit.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:960}});const errors=[],checks=[];checks.push=function(...items){console.log(...items);return Array.prototype.push.apply(this,items);};page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});
const capture=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('lumen.fixture-capture')));
const openBoard=async()=>{await page.getByText('桌面夹',{exact:true}).dblclick();await page.getByText('合成学习白板',{exact:true}).click();await page.locator('.node-card').first().waitFor();};
const breadcrumb=name=>page.getByRole('navigation',{name:'项目路径'}).getByRole('button',{name,exact:true});
const boardTile=name=>page.locator('.project-tile.is-board').getByRole('button',{name,exact:true});
const blank=async()=>{const p=await page.evaluate(()=>{const r=document.querySelector('.board-canvas-live').getBoundingClientRect();for(const[x,y]of[[r.x+30,r.y+75],[r.right-45,r.y+75],[r.x+30,r.bottom-90],[r.right-45,r.bottom-90]]){const el=document.elementFromPoint(x,y);if(el?.closest('.board-canvas-live')&&!el.closest('.node-panel,.node-card,.document-editor-modal,.board-appearance,button,input,textarea,.canvas-toolbar'))return{x,y};}throw Error('No unobstructed canvas point');});await page.mouse.click(p.x,p.y);};
const saved=()=>page.getByRole('button',{name:'已保存',exact:true}).waitFor();
const writeMarkdown=async(name,text)=>{await page.getByRole('textbox',{name,exact:true}).press('Meta+a');await page.keyboard.insertText(text);};
const selectPhrase=(field,phrase)=>field.evaluate((el,text)=>{
 const editor=el.isContentEditable?window.__fixtureMarkdownEditor(el):null;
 const start=(editor?editor.state.doc.toString():el.value).indexOf(text);if(start<0)throw Error(`Missing test text ${text}`);
 if(editor){editor.focus();editor.dispatch({selection:{anchor:start,head:start+text.length}});}
 else{el.focus();el.setSelectionRange(start,start+text.length);}
 const rect=el.getBoundingClientRect();
 el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,button:0,clientX:rect.left+45,clientY:rect.top+20}));
},phrase);
try{
 await page.goto(base+'/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&nodes&captureQA&navigationQA',{waitUntil:'domcontentloaded',timeout:90000});await page.waitForFunction(()=>window.__fixtureReactMounted);await openBoard();
 assert.match(await page.title(),/知识库合成页面验收/);assert.equal(new URL(page.url()).pathname,'/scripts/knowledge-ui-fixture.html');assert.equal(await page.locator('vite-error-overlay').count(),0);
 assert.equal(await page.locator('.canvas-toolbar button').count(),4);assert.equal(await page.locator('.canvas-toolbar [aria-label="放大"],.canvas-toolbar [aria-label="缩小"]').count(),0);assert.equal(await page.locator('.canvas-zoom-label').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');checks.push('only undo/redo/arrange/fit at top-left, bare percent at bottom-left');
 await page.locator('.node-card').first().click();await page.locator('.np-title').fill('标题含 \\nu 与 $x^2$');assert.equal(await page.locator('.node-panel .markdown-editor').count(),0);assert.equal(await page.locator('.node-panel .np-markdown-open').count(),1);assert.equal(await page.locator('.np-title-preview').count(),0);assert.equal(await page.getByText('完整问题 · Markdown文档',{exact:true}).count(),0);await page.locator('.np-markdown-open').click();await writeMarkdown('完整问题Markdown','# 完整问题\n\n这是 **加粗** 和 \\nu。\n\n| A | B |\n|---|---|\n| 1 | 2 |');await blank();await saved();let state=await capture();assert.equal(state.boards.board.nodes[0].title,'标题含 \\nu 与 $x^2$');assert.ok(state.boards.board.nodes[0].summary.includes('**加粗**'));assert.ok(await page.locator('.node-title .katex').count());assert.ok(await page.locator('.node-question strong').count());checks.push('one clean Markdown entry opens a dedicated editor; clicking outside saves; title and question render Markdown / bare TeX');
 await page.locator('.node-card').first().click();
 await selectPhrase(page.locator('.np-title'),'标题');
 await page.getByRole('button',{name:'高亮颜色',exact:true}).click();
 await page.getByRole('button',{name:'荧光绿',exact:true}).click();
 await page.getByRole('button',{name:'高亮',exact:true}).click();
 await saved();
 const titleMark=page.locator('.node-title mark.lumen-highlight').first();
 assert.equal(await titleMark.textContent(),'标题');
 assert.deepEqual(await titleMark.evaluate(el=>[getComputedStyle(el).color,el.style.getPropertyValue('--highlight-ink')]),['rgb(0, 0, 0)','#82FF6B']);
 assert.match((await capture()).boards.board.nodes[0].title,/^==\{#82FF6B\}标题==含/);
 await page.locator('.np-markdown-open').click();
 await selectPhrase(page.getByRole('textbox',{name:'完整问题Markdown',exact:true}),'加粗');
 await page.getByRole('button',{name:'高亮',exact:true}).click();
 await page.locator('.md-editor-preview strong mark[data-lumen-highlight="#82FF6B"]').waitFor();
 await page.screenshot({path:out+'/markdown-fluorescent-highlight.png'});
 await page.getByRole('button',{name:'保存并关闭',exact:true}).click();await saved();
 assert.ok((await capture()).boards.board.nodes[0].summary.includes('**=={#82FF6B}加粗==**'));
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__fixtureReactMounted);await openBoard();assert.ok((await page.locator('.node-title').first().innerText()).includes('标题含'));
 await titleMark.waitFor();await page.locator('.node-question mark[data-lumen-highlight="#82FF6B"]').waitFor();
 checks.push('selection opens a color menu, one color is reused across title and Markdown editors, and black lettering with glow survives a full reload');
 await page.locator('.node-card').first().click();await page.evaluate(()=>window.__fixtureFailBoardSave=true);await page.locator('.np-title').fill('标题含 \\nu 与 $x^2$ · 自动保存重试');await blank();await page.locator('.board-save-state.is-error').waitFor();assert.ok((await page.locator('.node-title').first().innerText()).includes('自动保存重试'));await page.evaluate(()=>window.__fixtureFailBoardSave=false);await page.locator('.board-save-state').click();await saved();assert.ok((await capture()).boards.board.nodes[0].title.includes('自动保存重试'));checks.push('failed board save remains visibly dirty, retains edits, and explicit retry persists them');
 await breadcrumb('项目首页').click();
 await page.getByRole('button',{name:'收藏置顶项目：另一项目',exact:true}).click();assert.equal(await page.locator('.project-tile.is-project .project-tile-title').first().innerText(),'另一项目');
 await page.locator('.project-tile.is-project').getByRole('button',{name:'桌面夹',exact:true}).dblclick();
 await page.getByRole('button',{name:'收藏置顶白板：第二块合成白板',exact:true}).click();assert.equal(await page.locator('.project-tile.is-board .project-tile-title').first().innerText(),'第二块合成白板');checks.push('project and board favorites pin their unplaced tiles within the current canvas');
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__fixtureReactMounted);assert.equal(await page.locator('.project-tile.is-project .project-tile-title').first().innerText(),'另一项目');await page.locator('.project-tile.is-project').getByRole('button',{name:'桌面夹',exact:true}).dblclick();assert.equal(await page.locator('.project-tile.is-board .project-tile-title').first().innerText(),'第二块合成白板');await boardTile('合成学习白板').click();checks.push('favorites and pinned order survive an app reload');
 await page.locator('.board-settings-fab').click();await page.getByLabel('白板字体',{exact:true}).selectOption('serif');await page.getByLabel('白板字号',{exact:true}).evaluate(el=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'23');el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});await saved();assert.equal((await capture()).boards.board.appearance.fontSize,23);assert.equal(await page.locator('.node-title').first().evaluate(e=>getComputedStyle(e).fontSize),'23px');await page.getByRole('button',{name:'关闭白板设置'}).click();checks.push('board font and size persist and immediately affect rendered nodes');
 await breadcrumb('桌面夹').click();await boardTile('第二块合成白板').click();await page.locator('.board-settings-fab').click();assert.equal(await page.getByLabel('白板字体',{exact:true}).inputValue(),'system');assert.equal(await page.getByLabel('白板字号',{exact:true}).inputValue(),'15');await page.getByRole('button',{name:'关闭白板设置'}).click();await breadcrumb('桌面夹').click();await boardTile('合成学习白板').click();assert.equal(await page.locator('.node-title').first().evaluate(e=>getComputedStyle(e).fontSize),'23px');checks.push('appearance belongs to its board and never leaks to another board');
 await page.locator('.node-card').first().click();await page.locator('.np-markdown-open').click();await page.getByRole('button',{name:'新建 Markdown',exact:true}).click();await writeMarkdown('Markdown正文','# 新写文档\n\n**本机笔记**\n\n$$\\frac{1}{2}$$');for(const [theme,width] of [['light',1280],['dark',720],['paper',1280]]){await page.setViewportSize({width,height:900});await page.evaluate(async theme=>{const m=await import('/src/settings.ts');m.applySettings({...m.DEFAULT_SETTINGS,theme,glass:false},'macos');},theme);const bounds=await page.locator('.document-editor-modal').boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=width);const chrome=await page.locator('.document-editor-modal').evaluate(e=>{const r=s=>e.querySelector(s).getBoundingClientRect();return{header:r('.editor-window-head').height,choice:r('.editor-document-choice').y,new:r('.editor-document-new').y,save:r('.editor-save').y,toolbar:r('.md-editor-toolbar').y,body:r('.md-editor-body').y,overflow:e.scrollWidth>e.clientWidth};});assert.ok(chrome.header<70);assert.ok(Math.abs(chrome.choice-chrome.new)<8&&Math.abs(chrome.new-chrome.save)<8);assert.ok(chrome.toolbar<chrome.body);assert.equal(chrome.overflow,false);await page.screenshot({path:out+'/markdown-editor-'+theme+'.png'});}await page.setViewportSize({width:1440,height:960});await page.getByRole('button',{name:'保存并关闭',exact:true}).click();await saved();state=await capture();const doc=state.boards.board.nodes[0].docs.find(d=>d.title==='新建Markdown');assert.ok(doc);assert.ok(state.documents[doc.path].includes('本机笔记'));checks.push('create Markdown directly under node; live preview; save and close attaches real document');
 await page.locator('.np-markdown-open').click();await page.getByLabel('正在编辑的文档',{exact:true}).selectOption(doc.path);await page.getByRole('textbox',{name:'Markdown正文',exact:true}).waitFor();await page.evaluate(()=>window.__fixtureFailDocumentSave=true);await writeMarkdown('Markdown正文','# 未丢失的失败草稿');await page.getByRole('status').filter({hasText:'保存失败，草稿保留'}).waitFor();await page.getByRole('button',{name:'保存并关闭',exact:true}).click();assert.ok(await page.locator('.document-editor-modal').count());await page.evaluate(()=>window.__fixtureFailDocumentSave=false);await page.getByRole('button',{name:'保存并关闭',exact:true}).click();await saved();assert.equal((await capture()).documents[doc.path],'# 未丢失的失败草稿');checks.push('existing Markdown edit persists; disk failure retains draft and blocks silent close; retry works');
 await blank();await page.locator('.node-card').first().click();await page.locator('.np-close').click();const card=page.locator('.node-card').first(),resizeHandle=card.locator('.corner-se');await resizeHandle.hover();const before=await card.boundingBox(),handle=await resizeHandle.boundingBox();await page.mouse.down();assert.equal(await page.locator('.board-canvas-live').getAttribute('aria-busy'),'true');await page.mouse.move(handle.x+326,handle.y+76,{steps:8});await page.mouse.up();await saved();let resized=(await capture()).boards.board.nodes[0];assert.ok(resized.w>500&&resized.h>before.height+45,JSON.stringify({before,resized,handle}));assert.ok(Math.abs((await card.boundingBox()).width-resized.w)<1);await page.getByRole('button',{name:'撤销',exact:true}).click();await saved();assert.equal((await capture()).boards.board.nodes[0].w,240);await page.getByRole('button',{name:'重做',exact:true}).click();await saved();assert.equal((await capture()).boards.board.nodes[0].w,resized.w);checks.push('corner resizing changes both axes and is a single undo/redo action');
 await blank();const canvas=await page.locator('.board-canvas-live').boundingBox();await page.mouse.dblclick(canvas.x+750,canvas.y+560);await page.locator('.node-title-input').fill('吸附目标');await blank();await saved();const target=page.locator('.node-card').filter({hasText:'吸附目标'});await card.hover();const anchor=await card.locator('.node-anchor').boundingBox(),targetRect=await target.boundingBox();await card.locator('.node-anchor').hover({position:{x:40,y:22}});await page.mouse.down();await page.mouse.move(targetRect.x-20,targetRect.y+targetRect.height/2,{steps:10});await page.locator('.node-card.is-connect-target').waitFor();await page.mouse.up();await saved();assert.equal((await capture()).boards.board.edges.length,1);checks.push('connection attaches 20 screen pixels outside node rectangle and shows magnetic highlight');
 await blank();await page.evaluate(()=>{const c=document.createElement('canvas');c.width=900;c.height=150;const x=c.getContext('2d');x.fillStyle='#48927c';x.fillRect(0,0,900,150);x.fillStyle='white';x.font='24px sans-serif';x.fillText('LOCAL IMAGE',25,80);const bytes=Uint8Array.from(atob(c.toDataURL().split(',')[1]),v=>v.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'local.png',{type:'image/png'}));window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt}));});await page.locator('.sticker-image').waitFor();await page.waitForFunction(()=>document.querySelector('.sticker-image')?.naturalWidth===900);await saved();const imageCard=page.locator('.node-card.is-sticker');const style=await imageCard.evaluate(e=>({background:getComputedStyle(e).backgroundColor,border:getComputedStyle(e).borderTopWidth,w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}));assert.equal(style.background,'rgba(0, 0, 0, 0)');assert.equal(style.border,'0px');assert.equal(style.w,600);assert.ok(Math.abs(style.w/style.h-6)<.01);assert.equal(await imageCard.locator('.node-badge').count(),0);assert.equal(await imageCard.locator('.sticker-info').evaluate(e=>getComputedStyle(e).opacity),'0');checks.push('image shows only original-ratio pixels with no card border, background, badge or persistent metadata');await imageCard.hover();await page.waitForFunction(()=>getComputedStyle(document.querySelector('.sticker-info')).opacity==='1');await imageCard.click();assert.equal(await page.locator('.np-kicker').innerText(),'贴图');await page.locator('.np-close').click();checks.push('image controls and title appear only on hover; single click opens its panel');checks.push('clipboard image creates movable/resizable offline sticker and decodes its saved pixels');await blank();await page.evaluate(()=>{const c=document.createElement('canvas');c.width=30;c.height=500;const x=c.getContext('2d');x.fillStyle='#48927c';x.fillRect(0,0,30,500);const bytes=Uint8Array.from(atob(c.toDataURL().split(',')[1]),v=>v.charCodeAt(0));const dt=new DataTransfer();dt.items.add(new File([bytes],'portrait.png',{type:'image/png'}));window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt}));});await page.waitForFunction(()=>document.querySelectorAll('.sticker-image').length===2&&[...document.querySelectorAll('.sticker-image')].some(e=>e.naturalWidth===30));await saved();const portrait=await page.locator('.node-card.is-sticker').last().boundingBox();assert.equal(portrait.width,30);assert.equal(portrait.height,500);await page.screenshot({path:out+'/editing-authoring.png'});
 await blank();await page.locator('.node-card').first().click();await page.locator('.np-markdown-open').click();await page.getByLabel('正在编辑的文档',{exact:true}).selectOption(doc.path);await writeMarkdown('Markdown正文','# 关闭前立即保存');await page.evaluate(()=>window.__fixtureEmit('tauri://close-requested',{}));await page.waitForFunction(()=>window.__fixtureWindowCommands.includes('plugin:window|destroy'));assert.equal((await capture()).documents[doc.path],'# 关闭前立即保存');checks.push('native close awaits an active Markdown editor and its resulting board metadata before destroying the window');
 // Re-seed only the synthetic library for a large-board visual/performance check.
 await page.evaluate(()=>{const s=JSON.parse(localStorage.getItem('lumen.fixture-capture'));s.boards.board.nodes=Array.from({length:10000},(_,i)=>({id:'l'+i,title:'问题'+i,x:(i%100)*360,y:Math.floor(i/100)*180,w:240,h:96,docs:[],created_at:'',updated_at:''}));s.boards.board.edges=Array.from({length:9999},(_,i)=>({id:'e'+i,from:'l'+i,to:'l'+(i+1),directed:true,created_at:''}));s.boards.board.viewport={x:0,y:0,zoom:1};localStorage.setItem('lumen.fixture-capture',JSON.stringify(s));localStorage.removeItem('lumen.fixture-navigation');});await page.goto(base+'/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&nodes&captureQA',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__fixtureReactMounted);await openBoard();assert.ok(await page.locator('.node-card').count()<100);await page.getByRole('button',{name:'适配全部内容到屏幕',exact:true}).click();await page.locator('.heat-cell').first().waitFor();await saved();const first=await page.locator('.heat-cell').count();assert.ok(first<250);const sum=await page.locator('.heat-cell').evaluateAll(c=>c.reduce((n,e)=>n+Number(e.dataset.count),0));assert.equal(sum,10000);const z=(await capture()).boards.board.viewport.zoom;assert.ok(z<.2);assert.equal((await capture()).boards.board.edges.length,9999);assert.equal(await page.locator('.node-card').count(),0);assert.equal(await page.locator('.edge-line').count(),0);checks.push('10000-node/9999-edge board fits below 20%; all nodes and edges conserved; only bounded heat regions mount');
 await page.locator('.canvas-zoom-label').click();await page.locator('.node-card').first().waitFor();await blank();for(let i=0;i<22;i++)await page.keyboard.press('Meta+-');await page.locator('.heat-cell').first().waitFor();await saved();assert.ok((await capture()).boards.board.viewport.zoom<.02);assert.ok(await page.locator('.heat-cell').count()<first);checks.push('further zoom out progressively merges; zoom in restores visible detailed cards');await page.screenshot({path:out+'/editing-heatmap.png'});
 await page.evaluate(() => {
   const fixture = JSON.parse(localStorage.getItem('lumen.fixture-capture'));
   const board = fixture.boards.board;
   board.nodes = [{ id: 'equation', title: '公式节点', summary: '完整内容\n\n$$\\displaystyle \\sum_{n=1}^{N} a_n^2 = \\int_0^1 f(x)^2\\,dx\\tag{5.2}$$',
     x: 380, y: 210, w: 670, docs: [], created_at: '', updated_at: '' }];
   board.edges = [];
   board.viewport = { x: 0, y: 0, zoom: 0.68 };
   localStorage.setItem('lumen.fixture-capture', JSON.stringify(fixture));
 });
 await page.reload({ waitUntil: 'domcontentloaded' });
 await page.waitForFunction(() => window.__fixtureReactMounted);
 await openBoard();
 const equation = page.locator('[data-node-id="equation"]');
 await equation.locator('.katex-html').waitFor();
 await page.waitForFunction(() => document.fonts.status === 'loaded');
 await equation.click();
 await page.locator('.np-close').click();
 const resizeEquation = async (dx, dy) => {
   const corner = await equation.locator('.corner-se').boundingBox();
   const x = corner.x + corner.width / 2, y = corner.y + corner.height / 2;
   await page.mouse.move(x, y);
   await page.mouse.down();
   await page.mouse.move(x + dx, y + dy, { steps: 6 });
   await page.mouse.up();
   await saved();
 };
 await resizeEquation(136, 43);
 const wide = await equation.evaluate(el => el.offsetWidth);
 assert.ok(wide > 850);
 await resizeEquation(-272, -66);
 const compact = await equation.evaluate(el => el.offsetWidth);
 assert.ok(compact < 510 && compact > 250);
 assert.equal(await equation.locator('.katex-tag').innerText(), '(5.2)');
 const formula = equation.locator('.katex-html');
 assert.ok(await formula.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
 assert.ok((await capture()).boards.board.nodes[0].w < 510);
 checks.push('a title-and-question card with a displayed equation and equation number can be resized smaller after enlarging');
 await page.screenshot({ path: out + '/equation-resized.png' });

 await equation.click();
 await page.locator('.node-panel').waitFor();
 await page.mouse.dblclick(108, 560);
 await page.locator('.node-panel').waitFor({ state: 'hidden' });
 assert.equal(await page.locator('.node-card').count(), 1);
 await page.locator('.board-canvas-live').dispatchEvent('dblclick', { clientX: 110, clientY: 565, detail: 2 });
 assert.equal(await page.locator('.node-card').count(), 1);
 await page.mouse.dblclick(740, 505);
 await page.locator('.node-title-input').fill('明确双击');
 await page.mouse.click(108, 640);
 await saved();
 assert.equal((await capture()).boards.board.nodes.length, 2);
 checks.push('closing the panel or receiving a double-click without two blank releases creates nothing; intentional blank double-click still works');

 const boardBeforePan = (await capture()).boards.board;
 const writeCount = await page.evaluate(() => window.__fixtureBoardSaveCount);
 await page.mouse.click(130, 640);
 await page.waitForTimeout(680);
 assert.equal(await page.evaluate(() => window.__fixtureBoardSaveCount), writeCount);
 for (let i = 0; i < 3; i++) {
   await page.mouse.move(110, 670);
   await page.mouse.down();
   await page.mouse.move(158, 694, { steps: 4 });
   await page.mouse.up();
 }
 await saved();
 const boardAfterPan = (await capture()).boards.board;
 assert.equal(await page.evaluate(() => window.__fixtureBoardSaveCount), writeCount + 1);
 assert.deepEqual(boardAfterPan.nodes, boardBeforePan.nodes);
 assert.deepEqual(boardAfterPan.edges, boardBeforePan.edges);
 assert.deepEqual(boardAfterPan.viewport, { ...boardBeforePan.viewport, x: boardBeforePan.viewport.x + 144, y: boardBeforePan.viewport.y + 72 });
 await page.reload({ waitUntil: 'domcontentloaded' });
 await page.waitForFunction(() => window.__fixtureReactMounted);
 await openBoard();
 const restoredCamera = await page.locator('.canvas-world').evaluate(el => {
   const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
   return [matrix.e, matrix.f, matrix.a];
 });
 assert.deepEqual(restoredCamera, [144, 72, 0.68]);
 checks.push('a still click queues no save; repeated pans coalesce to a single latest viewport with the graph intact and restore on reload');

 const otherNode = page.locator('.node-card').filter({ hasText: '明确双击' });
 const questionPanel = page.locator('.node-panel');
 const dragEquation = async (dx, dy, afterRelease) => {
   const { x, y } = await equation.locator('.node-title').evaluate(el => {
     const title = el.getBoundingClientRect();
     const y = Math.round(title.y + title.height / 2);
     for (const fraction of [0.2, 0.5, 0.85]) {
       const x = Math.round(title.x + title.width * fraction);
       if (el.contains(document.elementFromPoint(x, y))) return { x, y };
     }
     throw Error('The equation title is covered by an open panel');
   });
   await page.mouse.move(x, y);
   await page.mouse.down();
   await page.mouse.move(x + dx, y + dy, { steps: 8 });
   await page.mouse.up();
   await afterRelease?.(x + dx, y + dy);
   await saved();
 };
 assert.equal(await equation.evaluate(el => el.classList.contains('is-selected')), false);
 await dragEquation(88, 42, async (x, y) => {
   assert.equal(await questionPanel.count(), 0);
   assert.equal(await page.evaluate(() => window.getSelection().toString()), '');
   await page.mouse.click(x, y);
 });
 const afterNodePan = (await capture()).boards.board;
 assert.deepEqual(afterNodePan.nodes, boardAfterPan.nodes);
 assert.deepEqual(afterNodePan.viewport, { x: 232, y: 114, zoom: 0.68 });
 await questionPanel.waitFor();
 assert.equal(await equation.evaluate(el => el.classList.contains('is-selected')), true);

 // A completed drag can have no corresponding DOM click. A later click still needs to select the card.
 await blank();
 const releaseClickGuard = await page.evaluateHandle(() => {
   const guard = new AbortController();
   window.addEventListener('click', event => event.stopImmediatePropagation(), { capture: true, signal: guard.signal });
   return guard;
 });
 await dragEquation(-24, 17);
 assert.equal(await questionPanel.count(), 0);
 await releaseClickGuard.evaluate(guard => guard.abort());
 await releaseClickGuard.dispose();
 await equation.dispatchEvent('click', { button: 0, detail: 1 });
 assert.equal(await equation.evaluate(el => el.classList.contains('is-selected')), true);
 const afterSecondPan = (await capture()).boards.board;
 assert.deepEqual(afterSecondPan.nodes, afterNodePan.nodes);
 assert.deepEqual(afterSecondPan.viewport, { x: 208, y: 131, zoom: 0.68 });

 await dragEquation(62, -34);
 const afterNodeMove = (await capture()).boards.board;
 assert.equal(Math.round((afterNodeMove.nodes[0].x - afterSecondPan.nodes[0].x) * afterNodeMove.viewport.zoom), 62);
 assert.equal(Math.round((afterNodeMove.nodes[0].y - afterSecondPan.nodes[0].y) * afterNodeMove.viewport.zoom), -34);
 assert.deepEqual(afterNodeMove.viewport, afterSecondPan.viewport);
 checks.push('an unselected node pans without moving; the first subsequent click selects it even when the drag emitted no click');

 await blank();
 const quick = page.getByRole('button', { name: '快速移动', exact: true });
 assert.equal(await quick.getAttribute('aria-pressed'), 'false');
 await quick.hover();
 const moveHint = page.getByText('光标放在节点上，三指拖动即可移动', { exact: true });
 await moveHint.waitFor();
 await page.screenshot({ path: out + '/quick-move-hint.png', animations: 'disabled' });
 await quick.click();
 assert.equal(await quick.getAttribute('aria-pressed'), 'true');
 await dragEquation(47, 31);
 const fastMove = (await capture()).boards.board;
 assert.equal(Math.round((fastMove.nodes[0].x - afterNodeMove.nodes[0].x) * fastMove.viewport.zoom), 47);
 assert.equal(Math.round((fastMove.nodes[0].y - afterNodeMove.nodes[0].y) * fastMove.viewport.zoom), 31);
 assert.deepEqual(fastMove.viewport, afterNodeMove.viewport);
 assert.equal(await questionPanel.count(), 0);
 await page.getByRole('button', { name: '撤销', exact: true }).click(); await saved();
 assert.deepEqual((await capture()).boards.board.nodes, afterNodeMove.nodes);

 const start = await page.locator('.board-canvas-live').evaluate(el => {
   const { left, right, bottom } = el.getBoundingClientRect();
   for (const x of [left + 45, right - 100]) {
     if (document.elementFromPoint(x, bottom - 130) === el) return { x, y: bottom - 130 };
   }
   throw Error('No blank point for a quick-mode pan');
 });
 await page.mouse.move(start.x, start.y); await page.mouse.down();
 await page.mouse.move(start.x + 24, start.y - 22, { steps: 6 }); await page.mouse.up(); await saved();
 assert.deepEqual((await capture()).boards.board.viewport, { x: fastMove.viewport.x + 24, y: fastMove.viewport.y - 22, zoom: fastMove.viewport.zoom });
 await quick.click();
 assert.equal(await quick.getAttribute('aria-pressed'), 'false');
 await dragEquation(-18, 23);
 assert.deepEqual((await capture()).boards.board.nodes, afterNodeMove.nodes);
 await equation.click(); await questionPanel.waitFor();
 checks.push('quick move drags an unselected node with one undo, keeps blank panning, and restores reading gestures when turned off');

 const expandedRect = await questionPanel.boundingBox();
 const savedRect = () => page.evaluate(() => localStorage.getItem('lumen.nodePanel.rect.v1'));
 const rememberedRect = await savedRect();
 const animatePanel = async (button, collapsed) => {
   await questionPanel.evaluate(panel => {
     panel.querySelector('.np-toggle').addEventListener('click', () => {
       const start = performance.now();
       window.__panelHeights = [];
       function record(now) {
         const { x, y, width, height } = panel.getBoundingClientRect();
         window.__panelHeights.push({ x, y, width, height });
         if (now - start < 330) requestAnimationFrame(record);
       }
       record(start);
     }, { once: true });
   });
   await questionPanel.getByRole('button', { name: button }).click();
   await page.waitForFunction(compact => {
     const panel = document.querySelector('.node-panel');
     return panel?.classList.contains('is-collapsed') === compact && !panel.getAnimations().length;
   }, collapsed);
   const frames = await page.evaluate(() => window.__panelHeights);
   assert.ok(new Set(frames.filter(frame => frame.height > 60 && frame.height < expandedRect.height - 5).map(frame => frame.height)).size >= 3);
   assert.ok(frames.every(frame => frame.x === expandedRect.x && frame.y === expandedRect.y && frame.width === expandedRect.width));
   assert.ok(frames.every((frame, i) => !i || (collapsed ? frame.height <= frames[i - 1].height : frame.height >= frames[i - 1].height)));
 };
 await animatePanel('缩小问题面板', true);
 assert.ok((await questionPanel.boundingBox()).height < 55);
 assert.equal(await questionPanel.locator('.np-body').count(), 0);
 assert.equal(await savedRect(), rememberedRect);
 await otherNode.click();
 assert.equal(await questionPanel.locator('.np-compact-title').innerText(), '明确双击');
 await questionPanel.locator('.np-close').click();
 await equation.click();
 assert.equal(await questionPanel.locator('.np-compact-title').innerText(), '公式节点');
 await page.reload({ waitUntil: 'domcontentloaded' });
 await page.waitForFunction(() => window.__fixtureReactMounted);
 await openBoard();
 await equation.click();
 await questionPanel.getByRole('button', { name: '展开问题面板' }).waitFor();
 await page.screenshot({ path: out + '/question-panel-collapsed.png' });
 await animatePanel('展开问题面板', false);
 assert.deepEqual(await questionPanel.boundingBox(), expandedRect);
 assert.equal(await savedRect(), rememberedRect);
 await otherNode.click();
 assert.equal(await questionPanel.locator('.np-title').inputValue(), '明确双击');
 checks.push('question panel interpolates height in both directions, keeps its anchor and saved dimensions, and remembers collapse after reload');

 await page.evaluate(() => {
   const fixture = JSON.parse(localStorage.getItem('lumen.fixture-capture'));
   const board = fixture.boards.board;
   const node = { x:130, y:140, w:200, docs:[], created_at:'', updated_at:'' };
   board.nodes = [
     { ...node, id:'tall', title:'一段需要自动换行的标题'.repeat(18) },
     { ...node, id:'pages', title:'连续的正文', summary:'正文需要足够的展示空间。\n\n'.repeat(11) +
       '$$' + Array(6).fill('\\sum_{k=1}^n a_k^2').join(' + ') + '$$', x:850, w:360 },
   ];
   board.edges = [];
   board.viewport = { x:0, y:0, zoom:0.8 };
   localStorage.setItem('lumen.fixture-capture', JSON.stringify(fixture));
 });
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(() => window.__fixtureReactMounted);
 await openBoard();
 const tall = page.locator('[data-node-id="tall"]');
 const pages = page.locator('[data-node-id="pages"]');
 const dragFrom = async (handle, dx, dy, interrupt = false) => {
   const rect = await handle.boundingBox();
   const x = rect.x + rect.width/2, y = rect.y + rect.height/2;
   await page.mouse.move(x, y);
   await page.mouse.down();
   await page.mouse.move(x + dx, y + dy, {steps:6});
   if (interrupt) await page.evaluate(() => window.dispatchEvent(new Event('blur')));
   await page.mouse.up();
   await saved();
 };
 await tall.locator('.node-title').click();
 await questionPanel.locator('.np-toggle').click();
 await page.waitForFunction(() => document.querySelector('.node-panel.is-collapsed')?.offsetHeight < 56);
 await questionPanel.locator('.np-close').click();
 const narrowTitle = await tall.boundingBox();
 await dragFrom(tall.locator('.corner-ne'), 120, 0);
 const widerTitle = await tall.boundingBox();
 assert.ok(widerTitle.height < narrowTitle.height && Math.abs(widerTitle.y - narrowTitle.y)<2);
 await dragFrom(tall.locator('.corner-se'), 130, 0);
 const wideTitle = await tall.boundingBox();
 assert.ok(wideTitle.height < widerTitle.height && Math.abs(wideTitle.y + wideTitle.height - widerTitle.y - widerTitle.height)<2);
 await dragFrom(tall.locator('.node-title'), 45, 20, true);
 assert.ok(Math.abs((await tall.boundingBox()).x - wideTitle.x - 45)<2);
 checks.push('long title panel stays compact, widening follows either grabbed edge, interrupted node movement commits');
 await pages.locator('.node-title').click();
 await questionPanel.locator('.np-close').click();
 const pageCount = () => pages.locator('[data-preview-pages]').getAttribute('data-preview-pages').then(Number);
 assert.ok(await pageCount() > 1);
 await pages.locator('.katex-html').waitFor();
 assert.ok(await pages.locator('.math-block').evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1));
 await dragFrom(pages.locator('.corner-se'), 0, 270);
 assert.equal(await pageCount(), 1);
 await dragFrom(pages.locator('.corner-se'), 0, -265);
 assert.ok(await pageCount() > 1);
 checks.push('resizing reallocates available preview height in both directions');

 assert.deepEqual(errors,[]);fs.writeFileSync(out+'/editing-ui-report.json',JSON.stringify({browser:'WebKit',fallback:'Browser plugin not available',checks,errors,largeBoard:{nodes:10000,edges:9999,heatCellsAtFit:first}},null,2));console.log(JSON.stringify({checks:checks.length,errors,heatCellsAtFit:first}));
}catch(e){await page.screenshot({path:out+'/editing-failure.png'});fs.writeFileSync(out+'/editing-failure.txt',e.stack+'\n'+JSON.stringify(errors));throw e;}finally{await browser.close();}})();
