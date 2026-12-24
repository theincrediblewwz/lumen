// WebKit visual/interaction test. Transport and disk interoperability are tested separately.
const {webkit}=require(process.env.LSQ_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const browser=await webkit.launch();
 const p=await browser.newPage({viewport:{width:1120,height:760}});
 p.setDefaultTimeout(4500);
 const button=name=>p.getByRole('button',{name,exact:true});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const shot=async name=>p.screenshot({path:path.join(process.env.LSQ_UI_EVIDENCE,name+'.png')});
 try{
  await p.goto(process.env.LSQ_UI_URL+'/scripts/knowledge-ui-fixture.html?platform=macos&nodes=1&navigationQA=1');
  await button('菜单').waitFor();
  await p.evaluate(()=>{
   const native=window.__TAURI_INTERNALS__.invoke;
   const peer={id:'mock',name:'随手记 · 测试手机',transport:'lan',boards:[],last:0,online:true,pending:0,paused:false};
   const data={devices:[],boards:[{id:'a',name:'论文阅读',folder:'研究'},{id:'b',name:'下周计划',folder:'日常'}],
     channels:{lan:{host:'192.0.2.15'}},trash:[],conflicts:[]};
   window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
    if(command!=='device_center')return native(command,args);
    const q=args.request;
    switch(q.op){
      case 'invite': data.invite={id:'mock',transport:q.transport};return {...data,qr:{id:'mock',v:'fixture'}};
      case 'poll': if(data.invite)data.invite.candidate={name:peer.name,code:'381792'};break;
      case 'approve': data.devices=[peer];data.invite=null;break;
      case 'preview':return {boards:data.boards.map(b=>({...b,nodes:7,edges:5,documents:3})),revision:'123'};
      case 'destinations':return [{id:'p1',path:'阅读 / 研究'},{id:'p2',path:'写作 / 研究'}];
      case 'allow_create':
        if(q.device!==peer.id||![null,'p2'].includes(q.project))throw Error('新建位置不正确');
        peer.destination=q.project;peer.destinationName=q.project?'研究':null;break;
      case 'select':peer.boards=q.boards;peer.pending=12;break;
      case 'pause':peer.paused=q.paused;break;
      case 'sync':data.conflicts=[{id:'c',board:'a',device:peer.name,key:'node:n',reason:'两端版本不同',mac:{title:'原稿'},phone:{title:'修改稿'},rev:2}];break;
      case 'resolve':data.conflicts=[];break;
      case 'forget':data.devices=[];break;
    }
    return structuredClone(data);
   };
  });
  await button('菜单').click();
  await p.getByRole('menuitem',{name:/设备同步/}).click();
  await button('配对手机').click();
  assert.equal(await button('Tailscale').getAttribute('aria-pressed'),'true');
  await button('局域网').click();await p.getByAltText('双向同步配对码').waitFor();
  await button('数字一致，确认配对').click();
  await button('研究 / 论文阅读').click();await button('日常 / 下周计划').click();
  await button('预览同步范围').click();await button('确认范围').waitFor();
  await shot('sync-preview');
  await button('确认范围').click();
  const destination=p.getByRole('button',{name:/手机新建白板/});
  await destination.click();
  assert.equal(await button('不允许新建').getAttribute('aria-pressed'),'true');
  await button('阅读 / 研究').click();await button('取消').click();
  assert.match(await destination.innerText(),/未允许/);
  await destination.click();await p.getByRole('searchbox',{name:'搜索新建位置'}).fill('写作');
  assert.equal(await button('阅读 / 研究').count(),0);
  await button('写作 / 研究').click();await shot('sync-create');
  await button('允许在此新建').click();await destination.waitFor();
  assert.match(await destination.innerText(),/研究/);
  await button('立即同步').click();
  await p.getByText('需要核对',{exact:false}).waitFor();await p.waitForTimeout(320);await shot('sync-device');
  await button('暂停').click();assert(await button('立即同步').isDisabled());
  await button('恢复').click();
  await p.setViewportSize({width:390,height:490});await p.waitForTimeout(330);
  assert(await p.locator('.device-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await shot('sync-narrow');
  await destination.click();
  assert.equal(await button('写作 / 研究').getAttribute('aria-pressed'),'true');
  await button('不允许新建').click();
  await button('关闭新建权限').click();await destination.waitFor();
  assert.match(await destination.innerText(),/未允许/);
  assert(await button('立即同步').isEnabled());
  await p.getByText(/论文阅读 · 两端版本/).click();await button('保留电脑').click();
  await button('解除配对').click();await button('确认解除').click();
  await button('配对手机').waitFor();
  await p.keyboard.press('Escape');await p.locator('.device-center').waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('Pair, select two, preview, pause, resume, conflicts, revoke, small window and Escape passed.');
 }catch(e){await shot('sync-ui-error');console.error(e,errors);process.exitCode=1}
 finally{await browser.close()}
})();
