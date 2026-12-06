// Actual App, synthetic storage bridge only. Browser plugin not available; project WebKit fallback.
const {webkit}=require(process.env.LSQ_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base=process.env.LSQ_UI_URL||'http://127.0.0.1:5198',out=path.resolve(process.env.LSQ_UI_EVIDENCE||'flow-composition-evidence');fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await webkit.launch({headless:true}),page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[],checks=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});
 const check=text=>{checks.push(text);console.log(text);};
 const state=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('lumen.fixture-capture')));
 const saved=()=>page.getByRole('button',{name:'已保存',exact:true}).waitFor();
 const card=id=>page.locator(`.canvas-world>[data-node-id="${id}"]`);
 const seed=async(nodes,edges=[],documents={},zoom=1)=>{
   await page.goto(base+'/scripts/knowledge-ui-fixture.html?mode=main&platform=macos&captureQA',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__fixtureReactMounted);
   await page.evaluate(({nodes,edges,documents,zoom})=>{const now=new Date().toISOString();localStorage.setItem('lumen.fixture-capture',JSON.stringify({documents,boards:{board:{version:1,id:'board',projectId:'project',name:'合成学习白板',nodes:nodes.map(n=>({title:'问题',x:100,y:160,w:260,docs:[],created_at:now,updated_at:now,...n})),edges:edges.map(e=>({directed:true,created_at:now,...e})),viewport:{x:0,y:0,zoom},created_at:now,updated_at:now}},chats:null}));localStorage.removeItem('lumen.fixture-navigation');}, {nodes,edges,documents,zoom});
   await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__fixtureReactMounted);await page.getByText('桌面夹',{exact:true}).dblclick();await page.getByText('合成学习白板',{exact:true}).click();await page.locator('.board-canvas-live').waitFor();
 };
 const blank=async()=>{const p=await page.evaluate(()=>{const r=document.querySelector('.board-canvas-live').getBoundingClientRect();for(const[x,y]of[[r.right-80,r.bottom-150],[r.x+20,r.bottom-60],[r.x+r.width*.65,r.y+90]]){const e=document.elementFromPoint(x,y);if(e?.closest('.board-canvas-live')&&!e.closest('.node-card,.node-panel,.flow-panel,button,.board-appearance,.canvas-toolbar,.document-editor-modal'))return{x,y};}throw Error('No canvas blank');});await page.mouse.click(p.x,p.y);await page.waitForTimeout(250);};
 const pasteText=async text=>{const before=JSON.stringify((await state()).boards);await page.evaluate(text=>{const data=new DataTransfer();data.setData('text/plain',text);(document.activeElement??window).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));},text);await page.waitForFunction(before=>JSON.stringify(JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards)!==before,before);await saved();};
 const pasteImage=async()=>{const before=JSON.stringify((await state()).boards);await page.evaluate(()=>{const c=document.createElement('canvas');c.width=240;c.height=80;const x=c.getContext('2d');x.fillStyle='#458d79';x.fillRect(0,0,240,80);const data=new DataTransfer();data.items.add(new File([Uint8Array.from(atob(c.toDataURL().split(',')[1]),v=>v.charCodeAt(0))],'sample.png',{type:'image/png'}));window.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));});await page.waitForFunction(before=>JSON.stringify(JSON.parse(localStorage.getItem('lumen.fixture-capture')).boards)!==before,before);await saved();};
 try{
  await seed([{id:'owner',title:'解方程'},{id:'right',title:'右侧节点',x:900}],[{id:'relation',from:'owner',to:'right',label:'要代入 OS，先作用一个 \\Lambda_c'}]);
  await page.locator('.edge-label-rendered .katex').waitFor();assert.equal(await page.locator('.edge-label-rendered .katex-error').count(),0);
  const ports=await page.locator('.edge-line').evaluate(e=>{const a=e.getPointAtLength(0),b=e.getPointAtLength(e.getTotalLength());return{a:{x:a.x,y:a.y},b:{x:b.x,y:b.y},d:e.getAttribute('d')};});assert.ok(Math.abs(ports.a.y-ports.b.y)<1);assert.match(ports.d,/^M [-\d.e+]+ [-\d.e+]+ L [-\d.e+]+ [-\d.e+]+$/i);check('horizontal neighbors connect side-to-side with one straight segment; relationship labels render full TeX');
  // Enlarged transparent connection pad is exercised 18 pixels outside the node.
  let b=await card('owner').boundingBox();await card('owner').locator('.node-anchor').hover({position:{x:40,y:22}});await page.mouse.down();await page.mouse.move(b.x+b.width+65,b.y+b.height/2+40,{steps:5});assert.equal(await page.locator('.edge-preview').count(),1);await page.keyboard.press('Escape');await page.mouse.up();check('connection handle activates 18 screen pixels beyond the visible node edge');
  // Straight -> bend -> straighten, one undo per completed gesture.
  await page.locator('.edge-label-rendered').click();let h=await page.locator('.edge-route-handle').boundingBox();await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();await page.mouse.move(h.x+h.width/2,h.y+155,{steps:10});await page.mouse.up();await saved();assert.equal((await state()).boards.board.edges[0].route.kind,'bent');
  await page.getByRole('button',{name:'撤销',exact:true}).click();await saved();assert.equal((await state()).boards.board.edges[0].route,undefined);await page.getByRole('button',{name:'重做',exact:true}).click();await saved();
  h=await page.locator('.edge-route-handle').boundingBox();b=await card('owner').boundingBox();await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();await page.mouse.move(h.x+h.width/2,b.y+b.height/2,{steps:10});await page.mouse.up();await saved();assert.equal((await state()).boards.board.edges[0].route.kind,'straight');check('edge drag bends and straightens; undo and redo preserve the route');
  await blank();for(let i=0;i<5;i++)await page.keyboard.press('Meta+-');await page.locator('.edge-label-hint').waitFor();assert.equal(await page.locator('.edge-label-hint i').count(),3);await saved();check('small captions become three softly glowing dots');
  await page.locator('.canvas-zoom-label').click();await blank();await card('owner').click();assert.equal(await page.locator('.node-panel').getByRole('button',{name:'白板设置',exact:true}).count(),0);await page.locator('.np-flow-attachment .btn').click();await page.locator('.flow-panel').waitFor();assert.equal(await page.locator('.flow-light-inner').count(),4);await saved();assert.ok((await state()).boards.board.nodes.find(n=>n.id==='owner').flow);assert.ok((await card('owner').getAttribute('class')).includes('has-flow'));
  await page.locator('.flow-panel').getByRole('button',{name:'编辑',exact:true}).click();
  for(const title of ['步骤 A','步骤 B','步骤 C']){await page.getByRole('button',{name:'＋ 添加步骤到末尾',exact:true}).click();await page.locator('.np-title').fill(title);await saved();}
  let s=await state(),owner=s.boards.board.nodes.find(n=>n.id==='owner'),order=owner.flow.nodeIds;
  assert.equal(order.length,3);assert.equal(await page.locator('.canvas-world>.node-card').count(),2);assert.equal(await page.locator('.flow-step').count(),3);assert.equal(s.boards.board.edges.filter(e=>order.includes(e.from)&&order.includes(e.to)).length,2);
  await page.locator('.flow-step').first().click({button:'right'});await page.getByText('在此步骤下方插入',{exact:true}).click();await page.locator('.np-title').fill('插入步骤');await saved();s=await state();owner=s.boards.board.nodes.find(n=>n.id==='owner');assert.equal(owner.flow.nodeIds[0],order[0]);assert.equal(owner.flow.nodeIds[2],order[1]);assert.equal(s.boards.board.edges.some(e=>e.from===order[0]&&e.to===order[1]),false);check('flow creation, append and insert produce exactly one adjacent chain; steps stay out of mother canvas');
  const quickMove=page.getByRole('button',{name:'快速移动',exact:true});
  await quickMove.click();assert.equal(await page.locator('.flow-step .node-card').last().evaluate(el=>el.classList.contains('is-selected')),false);
  order=owner.flow.nodeIds;const first=await page.locator('.flow-step').first().boundingBox(),last=await page.locator('.flow-step').last().boundingBox();await page.mouse.move(last.x+80,last.y+last.height/2);await page.mouse.down();await page.mouse.move(first.x+80,first.y+8,{steps:25});await page.waitForTimeout(220);const beforeRelease=await page.locator('.flow-step').evaluateAll(els=>Object.fromEntries(els.map(e=>[e.dataset.flowStep,e.getBoundingClientRect().top])));await page.mouse.up();const afterRelease=await page.locator('.flow-step').evaluateAll(els=>Object.fromEntries(els.map(e=>[e.dataset.flowStep,e.getBoundingClientRect().top])));for(const id of order)assert.ok(Math.abs(afterRelease[id]-beforeRelease[id])<40,JSON.stringify({id,beforeRelease,afterRelease}));await saved();s=await state();assert.equal(s.boards.board.nodes.find(n=>n.id==='owner').flow.nodeIds[0],order.at(-1));
  await quickMove.click();
  await page.getByRole('button',{name:'撤销',exact:true}).click();await saved();assert.deepEqual((await state()).boards.board.nodes.find(n=>n.id==='owner').flow.nodeIds,order);await page.getByRole('button',{name:'重做',exact:true}).click();await saved();check('quick move reorders an unselected step in flow edit mode with a single undo/redo step');
  await page.locator('.flow-step').first().click();await page.locator('.np-kicker').click();await pasteText('# 流程原文\n\n此文档完整保存到流程步骤。');await pasteImage();s=await state();const child=s.boards.board.nodes.find(n=>n.id===s.boards.board.nodes.find(n=>n.id==='owner').flow.nodeIds[0]);assert.equal(child.docs.filter(d=>!d.path.includes('question_')).length,2);check('flow steps share real Markdown and image attachments with normal nodes');
  for(const theme of ['light','dark','paper']){await page.evaluate(async theme=>{const m=await import('/src/settings.ts');m.applySettings({...m.DEFAULT_SETTINGS,theme,glass:false},'macos');},theme);await page.screenshot({path:out+'/flow-'+theme+'.png'});}
  await blank();assert.equal(await page.locator('.flow-panel').count(),0);assert.equal(await page.locator('.node-panel').count(),0);await card('owner').click();await page.locator('.flow-panel').waitFor();check('clicking mother canvas blank closes both panes; clicking owner reopens the mounted flow');
  // A partially visible step must select immediately in both view and edit modes.
  await seed([{id:'clip-owner',title:'局部可见测试',x:650,flow:{nodeIds:['clip-a','clip-b','clip-c']}},...['a','b','c'].map(id=>({id:'clip-'+id,title:'步骤 '+id,h:300,flowOwnerId:'clip-owner'}))]);await blank();await card('clip-owner').click();await page.locator('.flow-panel').waitFor();
  const tapPartial=async()=>{const at=await page.evaluate(()=>{const sc=document.querySelector('.flow-scroll'),step=document.querySelector('[data-flow-step="clip-b"]'),box=sc.getBoundingClientRect(),r=step.getBoundingClientRect();sc.scrollTop+=r.top-(box.bottom-24);const next=step.getBoundingClientRect();return{x:next.x+70,y:Math.max(box.top+8,next.y+9),scroll:sc.scrollTop};});await page.mouse.move(at.x,at.y);await page.mouse.down();await page.waitForTimeout(180);await page.mouse.up();assert.equal(await page.locator('.np-title').inputValue(),'步骤 b');assert.ok(Math.abs(await page.locator('.flow-scroll').evaluate(e=>e.scrollTop)-at.scroll)<2);};
  await tapPartial();await page.locator('.flow-panel').getByRole('button',{name:'编辑',exact:true}).click();await tapPartial();await saved();assert.deepEqual((await state()).boards.board.nodes.find(n=>n.id==='clip-owner').flow.nodeIds,['clip-a','clip-b','clip-c']);
  const marker=await page.locator('.flow-step').nth(1).evaluate(el=>{const n=el.querySelector('.flow-step-number').getBoundingClientRect(),c=el.querySelector('.node-card').getBoundingClientRect();return{inside:n.left>=c.left&&n.right<=c.right&&n.top>=c.top&&n.bottom<=c.bottom,right:n.left>c.left+c.width/2};});assert.deepEqual(marker,{inside:true,right:true});assert.equal(await page.locator('.flow-panel>footer').count(),0);assert.equal(await page.locator('.flow-add-fab').evaluate(e=>getComputedStyle(e).position),'absolute');
  check('partially visible flow steps select immediately without scrolling or reordering; number is inside right and append button floats');
  const flow = page.locator('.flow-panel');
  const scroller = flow.locator('.flow-scroll');
  const background = page.locator('.board-canvas-live > .canvas-world');
  const backgroundStyle = await background.getAttribute('style');
  const scrollTop = () => scroller.evaluate(el => el.scrollTop);
  const flowWidth = () => flow.evaluate(el => el.getBoundingClientRect().width);
  const clipOrder = ['clip-a', 'clip-b', 'clip-c'];
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
  };
  for (const editing of [true, false]) {
    if (!editing) await flow.getByRole('button', { name: '完成编辑', exact: true }).click();
    await scroller.evaluate(el => { el.scrollTop = 0; });
    const step = await flow.locator('[data-flow-step="clip-a"] .node-card').boundingBox();
    await drag({ x: step.x + 70, y: step.y + 180 }, { x: step.x + 70, y: step.y + 34 });
    assert.ok((await scrollTop()) >= 140);
    assert.equal(await page.locator('.np-title').inputValue(), '步骤 b');
    assert.deepEqual((await state()).boards.board.nodes.find(n => n.id === 'clip-owner').flow.nodeIds, clipOrder);
  }
  const widthBefore = await flowWidth();
  await scroller.hover({ position: { x: 100, y: 150 } });
  await page.mouse.wheel(0, -125);
  await page.waitForFunction(width => document.querySelector('.flow-panel').offsetWidth > width + 25, widthBefore);
  const widened = await flowWidth();
  await scroller.evaluate(el => {
    for (const [type, scale] of [['gesturestart', 1], ['gesturechange', 0.78], ['gestureend', 0.78]]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'scale', { value: scale });
      el.dispatchEvent(event);
    }
  });
  await page.waitForFunction(width => document.querySelector('.flow-panel').offsetWidth < width - 25, widened);
  assert.equal(await background.getAttribute('style'), backgroundStyle);
  await scroller.evaluate(el => { el.scrollTop = 0; });
  const scrollHandle = await scroller.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const gutter = rect.width - el.clientWidth;
    return { x: rect.right - gutter / 2, y: rect.top + el.clientHeight ** 2 / el.scrollHeight / 2, gutter };
  });
  assert.ok(scrollHandle.gutter >= 8);
  const resizeHandle = await flow.getByRole('separator', { name: '调整子白板宽度' }).boundingBox();
  assert.ok(scrollHandle.x < resizeHandle.x - 1);
  const widthWithoutResize = await flowWidth();
  await drag(scrollHandle, { x: scrollHandle.x, y: scrollHandle.y + 90 });
  await page.waitForFunction(() => document.querySelector('.flow-scroll').scrollTop > 70, null, { timeout: 3000 });
  assert.equal(await flowWidth(), widthWithoutResize);
  await drag({ x: resizeHandle.x + 4, y: resizeHandle.y + 120 }, { x: resizeHandle.x + 64, y: resizeHandle.y + 120 });
  assert.ok((await flowWidth()) > widthWithoutResize + 50);
  await scroller.hover({ position: { x: 100, y: 150 } });
  await page.mouse.wheel(0, -3000);
  await page.waitForFunction(() => {
    const flow = document.querySelector('.flow-panel').getBoundingClientRect();
    const panel = document.querySelector('.node-panel').getBoundingClientRect();
    return panel.left - flow.right >= 7 && panel.left - flow.right <= 9;
  });
  assert.equal(await background.getAttribute('style'), backgroundStyle);
  check('an unselected step pans the flow only; dual-finger event paths resize the flow; scrollbar and width grip can be dragged separately');
  await page.setViewportSize({width:720,height:720});const narrow=await page.locator('.flow-panel').boundingBox();assert.ok(narrow.x>=0&&narrow.x+narrow.width<=720);await page.screenshot({path:out+'/flow-720.png'});await page.setViewportSize({width:1440,height:960});
  // Mixed resource composition and clipboard scoping.
  await seed([{id:'plain',title:'标题和资源'}]);await blank();const original='# 剪贴板长文档\n\n这是超过二十个字的原始文本，保留所有空白与公式 $\\nu$。\n';await pasteText(original);await page.waitForFunction(()=>document.querySelectorAll('.canvas-world>.node-card').length===2);s=await state();const pasted=s.boards.board.nodes.find(n=>n.id!=='plain');assert.equal(pasted.title,Array.from(original.trim().replace(/^[#>*\s-]+/,'').replace(/\s+/g,' ')).slice(0,10).join(''));assert.equal(s.documents[pasted.docs[0].path],original);await card(pasted.id).locator('.node-document-opening .katex').waitFor();check('long canvas paste creates a named node and byte-for-byte mounted Markdown');
  await card('plain').click();await page.locator('.np-kicker').click();await pasteImage();await page.locator('.np-kicker').click();await pasteText('# 文档顺序\n\n第一个挂载资源控制白板预览。');s=await state();assert.equal(s.boards.board.nodes.length,2);assert.equal(s.boards.board.nodes.find(n=>n.id==='plain').docs.length,2);assert.equal(await card('plain').locator('.node-title').count(),1);assert.equal(await card('plain').locator('.sticker-image').count(),1);assert.equal(await card('plain').locator('.node-document-opening').count(),0);
  await page.locator('.doc-card').last().hover();await page.locator('.doc-card').last().getByRole('button',{name:/在白板预览/}).click();await saved();await card('plain').locator('.node-document-opening').waitFor();await page.locator('.np-title').fill('');await saved();assert.equal((await state()).boards.board.nodes.find(n=>n.id==='plain').title,'');assert.ok((await card('plain').getAttribute('class')).includes('is-content-only'));check('panel paste appends multiple mixed resources; primary ordering and empty-title document preview work');
  await page.locator('.board-settings-fab').click();await page.getByLabel('文档预览字体',{exact:true}).selectOption('serif');await page.getByLabel('文档预览字号',{exact:true}).evaluate(el=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'21');el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});await saved();assert.equal(await card('plain').locator('.node-document-opening').evaluate(e=>getComputedStyle(e).fontSize),'21px');await page.getByRole('button',{name:'关闭白板设置'}).click();check('document-opening font family and size are independently configurable per board');
  await blank();await pasteImage();await page.locator('.node-card.is-sticker').waitFor();const pure=page.locator('.canvas-world>.node-card.is-sticker');assert.equal(await pure.locator('.node-title,.node-badge').count(),0);const imageStyle=await pure.evaluate(e=>({shadow:getComputedStyle(e).boxShadow,ratio:e.offsetWidth/e.offsetHeight,border:getComputedStyle(e).borderTopWidth}));assert.notEqual(imageStyle.shadow,'none');assert.equal(imageStyle.border,'0px');assert.ok(Math.abs(imageStyle.ratio-3)<.01);check('untitled image keeps its exact aspect, clean pixels and a soft node shadow');
  await seed([{id:'grow',title:'短标题',w:160,h:64},{id:'empty',title:'不可全空',x:650}]);await blank();await card('grow').click();const tall='很长的标题含公式 \\Lambda_c 和不会溢出的完整内容'.repeat(4);await page.locator('.np-title').fill(tall);await saved();let dimensions=await card('grow').evaluate(e=>({h:e.offsetHeight,title:e.querySelector('.node-title').offsetHeight,overflow:e.querySelector('.node-card-content').scrollHeight>e.clientHeight}));assert.ok(dimensions.h>90);assert.equal(dimensions.overflow,false);
  await page.locator('.np-markdown-open').click();const body=Array.from({length:35},(_,i)=>`第${i+1}行完整问题，公式 $x_${i}^2$。`).join('\n\n');await page.getByRole('textbox',{name:'完整问题Markdown',exact:true}).fill(body);await page.getByRole('button',{name:'保存并关闭',exact:true}).click();await saved();await page.waitForFunction(()=>Number(document.querySelector('[data-node-id="grow"] .node-preview').dataset.previewPages)>1);assert.ok((await card('grow').boundingBox()).height<1000);assert.match(await card('grow').locator('.node-question').innerText(),/第35行/);await blank();await page.getByRole('button',{name:'整理布局',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.arrange-progress'));await saved();s=await state();const grown=s.boards.board.nodes.find(n=>n.id==='grow');assert.ok(grown.h>=280&&grown.h<1000);assert.equal(s.documents['docs/question_grow.md']??grown.summary,body);await page.getByRole('button',{name:'适配全部内容到屏幕',exact:true}).click();await saved();check('typing grows titles; long Markdown stays paginated; auto-arrange fits the page and preserves every source line');
  // Untitled blank nodes are corrected; no titled content can be resized below its measured content minimum.
  await seed([{id:'empty',title:'不可全空'}]);await blank();await card('empty').click();await page.locator('.np-title').fill('');await saved();assert.equal((await state()).boards.board.nodes.find(n=>n.id==='empty').title,'新问题');await page.keyboard.insertText('清空后重写中文标题');await saved();assert.equal(await page.locator('.np-title').inputValue(),'清空后重写中文标题');assert.equal((await state()).boards.board.nodes.find(n=>n.id==='empty').title,'清空后重写中文标题');check('a node with neither title nor resources is never saved as invisible');

  const longPanelTitle = '很长的节点标题下面仍然可以阅读正文和关联文档。'.repeat(50);
  const panelDoc = { path: 'docs/panel-scroll.md', title: '滚动测试文档', bytes: 24 };
  await seed([{ id: 'long-panel', title: longPanelTitle, docs: [panelDoc] }], [], { [panelDoc.path]: '# 合成文档' });
  await card('long-panel').click({ position: { x: 40, y: 24 } });
  const panelTitle = page.locator('.np-title');
  await page.waitForFunction(() => document.querySelector('.np-title')?.offsetHeight > document.querySelector('.np-body')?.clientHeight);
  const titleBounds = await panelTitle.boundingBox();
  const canvasWorld = page.locator('.board-canvas-live > .canvas-world');
  const cameraBeforeScroll = await canvasWorld.evaluate(el => el.style.transform);
  await page.mouse.move(titleBounds.x + 30, titleBounds.y + 25);
  await page.mouse.wheel(0, 480);
  await page.waitForFunction(() => document.querySelector('.np-body').scrollTop > 200);
  await page.mouse.wheel(0, 6000);
  await page.waitForFunction(() => {
    const button = document.querySelector('.np-body .doc-card-open');
    const bounds = button?.getBoundingClientRect();
    return bounds && button.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
  });
  assert.equal(await canvasWorld.evaluate(el => el.style.transform), cameraBeforeScroll);
  assert.equal(await panelTitle.inputValue(), longPanelTitle);
  check('wheel scrolling over a long node title reaches the attached document without moving the canvas');

  // Native ZIP drop bridge, using the exact actual-exporter fixture bytes verified by Rust.
  await seed([{id:'zip-neighbor',title:'保留原节点',x:50,y:500}]);await blank();
  const zip=fs.readFileSync(path.join(__dirname,'fixtures/answer-export-0.1.13.zip'));
  // Stored entries are emitted by fflate level 0; read their bodies for the browser-only storage bridge.
  const files={};for(let pos=0;pos<zip.length-30&&zip.readUInt32LE(pos)===0x04034b50;){const length=zip.readUInt32LE(pos+18),n=zip.readUInt16LE(pos+26),extra=zip.readUInt16LE(pos+28),start=pos+30+n+extra;files[zip.subarray(pos+30,pos+30+n).toString()]=zip.subarray(start,start+length);pos=start+length;}
  const crypto=require('node:crypto'),png=files['images/image-001.png'],hash=crypto.createHash('sha256').update(png).digest('hex'),zipHash=crypto.createHash('sha256').update(zip).digest('hex');
  await page.evaluate(({markdown,png,hash,zipHash,size})=>{window.__fixtureDocumentAssets={['docs/asset_'+hash+'.png']:png};window.__fixtureImportedDocument={markdown,scope:'synthetic-scope',attachment:{schema:'lumen-document/v1',kind:'markdown_bundle',images:{'images/image-001.png':{path:'docs/asset_'+hash+'.png',sha256:hash,size:png.length,media_type:'image/png'}},original:{path:'docs/asset_'+zipHash+'.zip',sha256:zipHash,size,media_type:'application/zip'},pages:0,extraction:'ready'}};const r=document.querySelector('.board-canvas-live').getBoundingClientRect();window.__fixtureEmit('tauri://drag-drop',{paths:['/synthetic/Answer.zip'],position:{x:r.x+420,y:r.y+150}});},{markdown:files['answer.md'].toString(),png:[...png],hash,zipHash,size:zip.length});
  await page.waitForFunction(()=>window.__fixtureBlankImports?.length===1);await page.locator('.node-document-opening img').waitFor();await page.waitForFunction(()=>document.querySelector('.node-document-opening img')?.naturalWidth===1);await page.waitForFunction(()=>document.querySelectorAll('.node-document-opening .katex').length>0);await saved();assert.equal((await state()).documents['docs/imported-answer.md'],files['answer.md'].toString());check('blank-canvas Answer Export ZIP drop renders offline image, table and math while preserving the original text');await page.screenshot({path:out+'/zip-import.png'});
  await seed([{id:'a',title:'A',x:100,y:100},{id:'b',title:'B',x:600,y:100}],[{id:'e',from:'a',to:'b',label:'有说明 $\\nu$'}],{},.12);await page.locator('.heat-cell').first().waitFor();await page.locator('.edge-label-hint').waitFor();assert.equal(await page.locator('.node-card').count(),0);check('overview heat mode retains a bounded caption hint instead of dropping the relationship information');
  assert.deepEqual(errors,[]);fs.writeFileSync(out+'/flow-composition-report.json',JSON.stringify({browser:'WebKit',fallback:'Browser plugin not available',checks,errors},null,2));console.log(JSON.stringify({checks:checks.length,errors}));
 }catch(e){await page.screenshot({path:out+'/failure.png'});fs.writeFileSync(out+'/failure.txt',e.stack+'\n'+JSON.stringify(errors));throw e;}finally{await browser.close();}
})();
