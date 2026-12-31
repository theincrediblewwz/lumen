// Desktop-only regression checks. The browser profile, credentials and records
// exist only in this test. The relay never makes a network call.
const {webkit}=require(process.env.LSQ_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
  const browser=await webkit.launch();
  const page=await browser.newPage({viewport:{width:1120,height:760}});
  const errors=[];
  page.setDefaultTimeout(5000);
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  const dialog=page.locator('.lr-desktop');
  const button=name=>dialog.getByRole('button',{name,exact:true});
  const open=async()=>{
    await page.getByRole('button',{name:'菜单',exact:true}).click();
    await page.getByRole('menuitem',{name:/随手记快传/}).click();
  };
  const shot=async name=>{
    await page.waitForTimeout(290);
    const rect=await dialog.boundingBox();
    assert(rect && rect.x>=0 && rect.y>=0 && rect.x+rect.width<=page.viewportSize().width);
    assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.LSQ_UI_EVIDENCE)await page.screenshot({path:path.join(process.env.LSQ_UI_EVIDENCE,name+'.png')});
  };
  try{
    await page.goto(process.env.LSQ_UI_URL+'/scripts/knowledge-ui-fixture.html?platform=macos&nodes=1&navigationQA=1&markdownBoardQA=1');
    await page.getByRole('button',{name:'菜单',exact:true}).waitFor();
    await page.evaluate(async()=>{
      const {encode,parcel,pairing,readRows}=await import('/src/relay/protocol.ts');
      const seed=encode(crypto.getRandomValues(new Uint8Array(32)));
      const native=window.__TAURI_INTERNALS__.invoke;
      const invitation=await pairing(seed);
      let notes=[],version=1;
      window.relayFixture={code:invitation.code,sent:[],
        async fill(count){
          const texts=['把会议纪要整理成待办，周五和设计组确认。','补上草图中的标注。\n\n讨论移动端的交互细节。','周末去图书馆取书。'];
          notes=await Promise.all(Array.from({length:count},async(_,i)=>({
            ...await parcel(seed,'phone',[texts[i]||'长文字测试。'.repeat(200)]),
            seq:count-i,created:Date.now()-i*1380000,copied:i===1?1:0,
          })));
          version++;
        },
      };
      window.__TAURI_INTERNALS__.invoke=async(cmd,args)=>{
        if(cmd==='relay_bootstrap')return null;
        if(cmd==='board_load'){
          const board=await native(cmd,args);
          board.nodes.push({...board.nodes[0],id:'second',x:420,y:148,title:'下一步'});
          return board;
        }
        if(cmd==='relay_save'){sessionStorage.setItem('fixture.session',args.value);return;}
        if(cmd==='relay_copy'){window.relayFixture.copied=args.text;return}
        if(cmd==='relay_call'){
          if(args.path==='claim')return {status:200,body:{box:invitation.box}};
          if(args.path==='notes'){
            const [row]=await readRows(seed,[args.data]);
            window.relayFixture.sent.push(row.text);
            return {status:200,body:{seq:1}};
          }
          if(args.path.startsWith('notes?')){
            return args.path.endsWith('='+version)?{status:204,body:null}:{status:200,body:{version,notes}};
          }
          if(args.path==='copied'||args.path==='pair'||args.path==='cancel')return {status:200,body:{}};
          throw Error('Unexpected relay command '+args.path);
        }
        return native(cmd,args);
      };
      localStorage.setItem('lumen.autoCopy','off');
    });
    await open();
    await dialog.getByText('连接随手记').waitFor();
    await shot('native-connect');
    const code=await page.evaluate(()=>window.relayFixture.code);
    await dialog.getByLabel('连接码').fill('https://relay.example.workers.dev/#pair='+code);
    await button('连接').click();
    await button('已连接').waitFor();
    await shot('native-empty');
    await page.evaluate(()=>window.relayFixture.fill(3));
    await button('已连接').click();
    await button('多选').waitFor();
    const input=dialog.getByLabel('快传文字');
    await shot('native-list');
    assert.equal(await input.count(),0);
    await button('临时发送').click();
    await input.fill('等会儿要补充的内容');
    await shot('native-compose');
    await page.keyboard.press('Escape');
    assert.equal(await input.count(),0);
    await page.evaluate(()=>document.documentElement.dataset.theme='paper');
    await button('多选').click();
    await dialog.locator('article').nth(2).click();
    await dialog.locator('article').nth(0).click();
    await shot('native-pick');
    await button('发送').click();
    assert.match(await dialog.locator('pre').innerText(),/^第一点：周末.*\n\n第二点：把会议/);
    await shot('native-review');
    await page.keyboard.press('Escape');
    await button('合并复制').click();
    assert.match(await page.evaluate(()=>window.relayFixture.copied),/^第一点：周末/);
    await button('取消').click();
    await button('临时发送').click();
    assert.equal(await input.inputValue(),'等会儿要补充的内容');
    await button('返回').click();
    await page.evaluate(()=>document.documentElement.dataset.theme='dark');
    await page.setViewportSize({width:380,height:520});
    await button('连接设备').click();
    await shot('native-device');
    await button('生成连接码').click();
    await dialog.locator('img').waitFor();
    await shot('native-qr');
    await button('返回').click();
    await page.evaluate(()=>window.relayFixture.fill(15));
    await button('已连接').click();
    await dialog.locator('article').nth(14).waitFor();
    await dialog.locator('.lr-list').evaluate(el=>{el.scrollTop=el.scrollHeight});
    await shot('native-narrow');
    assert(await dialog.locator('.lr-list').evaluate(el=>el.scrollTop>0));
    await button('连接设备').click();
    await dialog.getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    assert(await dialog.locator('.lr-list').evaluate(el=>el.scrollTop>0));
    await button('搜索').click();
    await dialog.getByLabel('搜索文字').fill('图书馆');
    assert.equal(await dialog.locator('article').count(),1);
    await page.keyboard.press('Escape');
    await button('清理已复制').click();await button('取消').click();
    await button('关闭快传').click();
    await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>{window.relayFixture.copied='';return window.relayFixture.fill(16)});
    await page.waitForFunction(()=>window.relayFixture.copied.startsWith('把会议'),null,{timeout:8500});
    assert.equal(await dialog.count(),0);
    await page.evaluate(async()=>{
      await window.relayFixture.fill(18);
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(()=>window.relayFixture.copied.startsWith('第一点：补上草图'));
    assert.match(await page.evaluate(()=>window.relayFixture.copied), /第二点：把会议纪要/);
    await page.setViewportSize({width:1100,height:720});
    await page.getByText('桌面夹',{exact:true}).dblclick();
    await page.getByText('合成学习白板',{exact:true}).dblclick();
    await page.locator('.node-card').first().waitFor();
    const one=page.locator('.node-card[data-node-id="synthetic-node"]');
    const two=page.locator('.node-card[data-node-id="second"]');
    await one.click({button:'right'});
    await page.getByRole('menuitem',{name:'快传到其他设备'}).click();
    await page.waitForFunction(()=>window.relayFixture.sent.length===1);
    assert.equal(await dialog.count(),0);
    await page.keyboard.press('Escape');
    await two.click({modifiers:['Meta']});
    await one.click({modifiers:['Shift']});
    assert.equal(await two.getAttribute('data-relay-rank'),'1');
    assert.equal(await one.getAttribute('data-relay-rank'),'2');
    await two.click({button:'right'});
    const multi=page.getByRole('menuitem',{name:'快传所选 2 个节点'});
    await multi.waitFor();
    if(process.env.LSQ_UI_EVIDENCE)await page.screenshot({path:path.join(process.env.LSQ_UI_EVIDENCE,'native-ordered.png')});
    await multi.click();
    await page.waitForFunction(()=>window.relayFixture.sent.length===2);
    assert.deepEqual(await page.evaluate(()=>window.relayFixture.sent),['我的问题','第一点：下一步\n\n第二点：我的问题']);
    assert.equal(await dialog.count(),0);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-relay-rank]').count(),0);
    await open();
    await button('选白板节点').click();
    await dialog.getByText('我的问题',{exact:true}).click();
    await button('发送').click();
    assert.equal(await dialog.locator('pre').innerText(),'我的问题');
    await button('返回').click();
    await button('取消').click();
    await button('临时发送').click();
    assert.equal(await input.inputValue(),'等会儿要补充的内容');
    await button('返回').click();
    await button('临时发送').click();
    await button('发送').click();
    await button('临时发送').waitFor();
    assert.equal(await input.count(),0);
    assert.equal(await page.evaluate(()=>window.relayFixture.sent[2]),'等会儿要补充的内容');
    await page.mouse.click(65,150);
    await dialog.waitFor({state:'hidden'});
    // Only the selected section, excluding its child text, should cross devices.
    await page.evaluate(()=>{
      window.__fixtureMarkdownSource='# 第一节\n正文\n\n## 子章节\n不要分享\n\n# 第二节\n其他内容';
      window.__fixtureDocumentFiles='E:/synthetic/快传章节.md';
    });
    await require('./titlebar-qa.cjs').mainAction(page,'导入');
    await page.getByRole('menuitem',{name:'文档展开模式…'}).click();
    const first=page.getByRole('article',{name:'第一节',exact:true});
    const second=page.getByRole('article',{name:'第二节',exact:true});
    await first.click({button:'right'});
    await page.getByRole('menuitem',{name:'快传到其他设备'}).click();
    await page.waitForFunction(()=>window.relayFixture.sent.length===4);
    assert.equal(await page.evaluate(()=>window.relayFixture.sent[3]),'# 第一节\n正文');
    await second.locator('.markdown-card-title').click({modifiers:['Meta']});
    await first.click({button:'right'});
    await multi.click();
    await page.waitForFunction(()=>window.relayFixture.sent.length===5);
    assert.equal(await page.evaluate(()=>window.relayFixture.sent[4]),'第一点：# 第一节\n正文\n\n第二点：# 第二节\n其他内容');
    // Reopen the app with a saved synthetic session. Do not open the relay.
    await page.evaluate(async()=>{
      const {parcel}=await import('/src/relay/protocol.ts');
      const {seed}=JSON.parse(sessionStorage.getItem('fixture.session'));
      sessionStorage.setItem('fixture.packet', JSON.stringify({...await parcel(seed,'phone',['甲','乙']),seq:19,created:Date.now(),copied:0}));
    });
    await page.addInitScript(()=>{
      let internals;
      Object.defineProperty(window,'__TAURI_INTERNALS__',{configurable:true,get(){return internals},set(value){
        internals=value;
        const invoke=value.invoke;
        value.invoke=async(cmd,args)=>{
          if(cmd==='relay_session')return sessionStorage.getItem('fixture.session');
          if(cmd==='relay_copy'){window.autoReceived=args.text;return;}
          if(cmd==='relay_call')return {status:200,body:{version:20,notes:[JSON.parse(sessionStorage.getItem('fixture.packet'))]}};
          return invoke(cmd,args);
        };
      }});
    });
    await page.reload();
    await page.waitForFunction(()=>window.autoReceived);
    assert.equal(await page.evaluate(()=>window.autoReceived),'第一点：甲\n\n第二点：乙');
    assert.equal(await dialog.count(),0);
    assert.deepEqual(errors,[]);
    console.log('Desktop relay themes, focus, selection, ordering, temporary send, canvas multi-selection, restart receiver, scroll and search passed');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
