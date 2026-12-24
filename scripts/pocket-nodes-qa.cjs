const { boardTool } = require('./titlebar-qa.cjs');
// Synthetic workspace only, no connection to the user's library.
const { webkit } = require(process.env.LSQ_PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const base = process.env.LSQ_UI_URL || 'http://127.0.0.1:5198';
const out = process.env.LSQ_UI_EVIDENCE;
const created_at = new Date().toISOString();
const sample = {version:1, id:'notes', projectId:'incoming', name:'随手记', pocketId:'book',
  created_at,updated_at:created_at,viewport:{x:0,y:0,zoom:1},edges:[],
  nodes:[
    { id:'note',marks:[{id:'am',resource:'title',quote:'联调',offset:0,points:[],wide:false,color:'#ffcc33'}],title:'联调之后整理两端的笔记，把需要确认的事项交给同事。',check:true,done:false,x:100,y:155,w:260 },
    { id:'list',marks:[{id:'ac',cell:{rowId:'flower',column:1},quote:'买花',offset:0,points:[],wide:true,color:'#00cc99'}],title:'采购',x:100,y:360,w:464,check:false,done:false,checklist:{
      headers:['时间','事项','备注'],widths:[88,186,122],
      rows:[{id:'flower',done:true,cells:[{text:'09:30'},{text:'买花'},{text:'带花瓶'}]}] } }
  ].map(n=>({...n,docs:[],created_at,updated_at:created_at,pocketId:n.id,pocketRev:1,pocketText:n.title,
    pocketState:{check:n.check,done:n.done,checklist:n.checklist??null}}))};
(async()=>{
  const browser = await webkit.launch();
  const page = await browser.newPage({viewport:{width:1280,height:1040}});
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  const button = name=>page.getByRole('button',{name,exact:true});
  const item = name=>page.getByRole('menuitem',{name,exact:true});
  const snap = async name=>out && page.screenshot({path:out+'/'+name+'.png',animations:'disabled'});
  const board = sample;
  board.nodes.push({id:'old',x:670,y:182,w:270,created_at,updated_at:created_at,docs:[],
    title:'☑ 旧记录',pocketId:'legacy',pocketRev:2,pocketText:'☑ 旧记录'});
  await page.addInitScript(({board,created_at})=>{
    if (!localStorage.getItem('lumen.fixture-navigation'))
      localStorage.setItem('lumen.fixture-navigation',JSON.stringify({boards:[board],
        projects:[{id:board.projectId,name:'临时白板',created_at}], layout:{version:1,projects:{},boards:{}}}));
  },{board,created_at});
  const open=async()=>{
    await button('临时白板').dblclick();
    await button('随手记').click();
    await page.locator('.task-toggle').first().waitFor();
    await page.waitForTimeout(380);
  };
  try {
    await page.goto(base+'/scripts/knowledge-ui-fixture.html?platform=macos&navigationQA=1&captureQA=1');
    await open();
    for(const id of ['note','list']){
      const stroke=page.locator('[data-node-id="'+id+'"] .ink polyline[points]').first();
      await stroke.waitFor({state:'attached',timeout:3000});
      assert((await stroke.getAttribute('points')).length>6);
    }
    const task=page.locator('.task-toggle').first();
    // The toggle sits at the top left. Only the first line wraps around it.
    const lines=await task.evaluate(mark=>{
      const heading=mark.closest('.task-heading');
      const range=document.createRange();
      range.selectNodeContents(heading.querySelector('.node-title p'));
      const [first,second]=range.getClientRects();
      const box=mark.getBoundingClientRect();
      return {gap:first.left-box.right, inset:second.left-box.left,
        offset:(box.top+box.bottom-first.top-first.bottom)/2};
    });
    assert(lines.gap>=3 && Math.abs(lines.inset)<=1 && Math.abs(lines.offset)<5,JSON.stringify(lines));
    assert.equal(await task.getAttribute('aria-checked'),'false');
    const card=page.locator('[data-node-id="note"]').first();
    const panel=page.getByRole('dialog',{name:'节点外观'});
    const openStyle=async()=>{
      await card.locator('.node-title').click({button:'right'});
      await item('节点外观…').click();
      await panel.waitFor();
    };
    const choose=async(style,name)=>{
      await panel.getByRole('button',{name,exact:true}).click();
      assert.equal(await panel.locator('.node-appearance-sample').getAttribute('data-task-style'),style);
      assert.equal(await panel.locator('.task-choices [aria-pressed=true]').count(),1);
    };
    assert.equal(await card.getAttribute('data-task-style'),'sky');
    assert.equal(await page.locator('[data-node-id="list"],[data-node-id="old"]').evaluateAll(els=>els.some(el=>el.hasAttribute('data-task-style'))),false);
    await openStyle();
    await choose('mint','薄荷光环');
    await panel.getByRole('button',{name:'取消'}).click();
    assert.equal(await card.getAttribute('data-task-style'),'sky');
    await openStyle();
    await choose('mint','薄荷光环');
    await panel.getByRole('button',{name:'保存'}).click();
    assert.equal(await card.getAttribute('data-task-style'),'mint');
    await boardTool(page,'撤销');
    assert.equal(await card.getAttribute('data-task-style'),'sky');
    await boardTool(page,'重做');
    assert.equal(await card.getAttribute('data-task-style'),'mint');
    await openStyle();
    await choose('amber','暖橙微光');
    await snap('task-appearance');
    await panel.getByRole('button',{name:'保存'}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('lumen.fixture-navigation')).boards[0].nodes
      .some(n=>n.id==='note' && n.appearance?.taskStyle==='amber'));
    await page.reload(); await open();
    assert.equal(await card.getAttribute('data-task-style'),'amber');
    await openStyle();
    await panel.getByRole('button',{name:'恢复默认'}).click();
    await panel.getByRole('button',{name:'保存'}).click();
    assert.equal(await card.getAttribute('data-task-style'),'sky');
    assert(await page.getByLabel('完成事项').isChecked());
    assert.equal(await page.locator('.cl-cell textarea').nth(1).inputValue(),'买花');
    await task.click();
    assert.equal(await task.getAttribute('aria-checked'),'true');
    await boardTool(page, '撤销');
    assert.equal(await task.getAttribute('aria-checked'),'false');
    await task.click();
    await snap('native-pocket');
    const old=page.locator('[data-node-id=old] .node-title').first();
    for(const action of ['取消','转换为待办']) {
      await old.click({button:'right'});
      await item('预览转换为待办…').click();
      await page.getByRole('alertdialog').getByRole('button',{name:action,exact:true}).click();
      assert.equal(await old.innerText(), action==='取消'?'☑ 旧记录':'旧记录');
    }
    await page.mouse.click(768,448,{button:'right'});
    await item('在此新建待办').click();
    await page.locator('.node-title-input').fill('桌面任务');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('lumen.fixture-navigation')).boards[0].nodes
      .some(n=>n.title==='桌面任务' && n.check===true));
    await page.reload(); await open();
    assert.equal(await page.locator('.task-toggle').count(),3);
    assert.equal(await page.locator('.task-toggle[aria-checked=true]').count(),2);
    await button('菜单').click();
    await page.getByRole('menuitem',{name:/^设置/}).click();
    const prefs=page.getByRole('dialog',{name:'设置',exact:true});
    for(const [i,name] of ['外观','编辑与 AI','本地存储','跨设备同步'].entries()){
      await prefs.getByRole('button',{name,exact:true}).click();
      await page.waitForTimeout(180);
      assert(await prefs.locator('.settings-body:visible').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await snap('preferences-'+i);
    }
    await page.keyboard.press('Escape');
    assert.deepEqual(errors,[]);
    console.log('Native list and tasks, completion, undo, legacy conversion, save/reload and preferences passed.');
  }catch(e){await snap('pocket-nodes-error');throw e;}
  finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
