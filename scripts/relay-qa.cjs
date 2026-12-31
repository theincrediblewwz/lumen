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
    await page.goto(process.env.LSQ_UI_URL+'/scripts/knowledge-ui-fixture.html?platform=macos&nodes=1&navigationQA=1');
    await page.getByRole('button',{name:'菜单',exact:true}).waitFor();
    await page.evaluate(async()=>{
      const {encode,parcel,pairing}=await import('/src/relay/protocol.ts');
      const seed=encode(crypto.getRandomValues(new Uint8Array(32)));
      const native=window.__TAURI_INTERNALS__.invoke;
      const invitation=await pairing(seed);
      let notes=[],version=1;
      window.relayFixture={code:invitation.code,
        async fill(count){
          const texts=['把会议纪要整理成待办，周五和设计组确认。','第一点：补上草图中的标注。\n\n第二点：讨论移动端的交互细节。','周末去图书馆取书。'];
          notes=await Promise.all(Array.from({length:count},async(_,i)=>({
            ...await parcel(seed,'phone',[texts[i]||'长文字测试。'.repeat(200)]),
            seq:count-i,created:Date.now()-i*1380000,copied:i===1?1:0,
          })));
          version++;
        },
      };
      window.__TAURI_INTERNALS__.invoke=async(cmd,args)=>{
        if(cmd==='relay_bootstrap')return null;
        if(cmd==='relay_save')return;
        if(cmd==='relay_copy'){window.relayFixture.copied=args.text;return}
        if(cmd==='relay_call'){
          if(args.path==='claim')return {status:200,body:{box:invitation.box}};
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
    await input.fill('等会儿要补充的内容');
    await shot('native-list');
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
    assert.equal(await input.inputValue(),'等会儿要补充的内容');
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
    await button('连接设备').click();await page.keyboard.press('Escape');
    assert(await dialog.locator('.lr-list').evaluate(el=>el.scrollTop>0));
    await button('搜索').click();
    await dialog.getByLabel('搜索文字').fill('图书馆');
    assert.equal(await dialog.locator('article').count(),1);
    await page.keyboard.press('Escape');
    await button('清理已复制').click();await button('取消').click();
    await button('关闭快传').click();
    await dialog.waitFor({state:'hidden'});
    await page.setViewportSize({width:1100,height:720});
    await page.getByText('桌面夹',{exact:true}).dblclick();
    await page.getByText('合成学习白板',{exact:true}).dblclick();
    await page.locator('.node-card').first().waitFor();
    await open();
    await button('选白板节点').click();
    await dialog.getByText('我的问题',{exact:true}).click();
    await button('发送').click();
    assert.equal(await dialog.locator('pre').innerText(),'我的问题');
    await button('返回').click();
    await button('取消').click();
    assert.equal(await input.inputValue(),'等会儿要补充的内容');
    await page.mouse.click(65,150);
    await dialog.waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log('Desktop relay themes, focus, selection, ordering, draft, drill-in, scroll, search and dismissal passed');
  }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
