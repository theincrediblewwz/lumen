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
   const peer={id:'mock',name:'随手记 · 测试手机',transport:'lan',boards:[],last:0,online:true,pending:0,paused:false,requests:true,links:[]};
   const data={devices:[],boards:[{id:'a',name:'论文阅读',folder:'研究',empty:false,nodes:7,revision:'123'},
     {id:'b',name:'下周计划',folder:'日常',empty:true,nodes:0,revision:'456'}],
     channels:{lan:{host:'192.0.2.15'}},trash:[],conflicts:[]};
   let scope,serial=0;
   const now=()=>Math.floor(Date.now()/1000);
   const update=()=>window.__fixtureEmit('lumen://device-requests',scope);
   const request=(link,from,id)=>link.request={id,grant:link.grant,board:link.board,from,state:'pending',expires:now()+300};
   window.sim={
     calls:[],peer,failLater:false,
     bound(){for(const link of peer.links){link.bound=true;link.last=now()}update()},
     done(){peer.links[0].request.state='done';update()},
     incoming(){request(peer.links[0],'phone','phone-'+ ++serial);update()},
     legacy(){peer.requests=false;update()}
   };
   window.__TAURI_INTERNALS__.invoke=async(command,args)=>{
    if(command!=='device_center')return native(command,args);
    scope=args.scope;
    const q=args.request;
    const link=peer.links.find(l=>q.board===l.board&&l.grant===q.grant);
    switch(q.op){
      case 'binding_choices':return structuredClone({boards:data.boards.filter(b=>!peer.boards.includes(b.id)),unavailable:0});
      case 'bind':{
        const item=data.boards.find(b=>b.id===q.board);
        if(q.toMac!==item.empty||q.revision!==item.revision||peer.boards.includes(q.board))throw Error('重复或方向错误');
        peer.boards.push(q.board);
        peer.links.push({board:q.board,grant:'grant-'+q.board,bound:false,resumeUntil:0,last:0});
        break;
      }
      case 'questions':return structuredClone(peer.links.filter(l=>l.request?.from==='phone'&&l.request.state==='pending').map(l=>{
        const b=data.boards.find(b=>b.id===l.board);
        return {device:peer.id,transport:peer.transport,name:peer.name,title:b.name,folder:b.folder,request:l.request,later:l.request.later};
      }));
      case 'request_sync':
        if(!link.bound||!q.requestId||link.request?.state==='pending')throw Error('未绑定或重复请求');
        window.sim.calls.push('request');request(link,'mac',q.requestId);break;
      case 'answer_sync':case 'later_sync':
        if(q.requestId!==link.request.id||link.request.from!=='phone')throw Error('请求不匹配');
        if(q.op==='later_sync'){
          if(window.sim.failLater)throw Error('暂时只读');
          link.request.later=true;window.sim.calls.push('later')
        }
        else {link.request.state=q.accept?'approved':'declined';window.sim.calls.push(q.accept?'yes':'no')}
        return null;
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
  const open=async()=>{await button('菜单').click();await p.getByRole('menuitem',{name:/设备同步/}).click()};
  const more=()=>button('更多').click();
  const prompt=p.locator('.device-question');
  const closed=async()=>prompt.waitFor({state:'detached'});
  const incoming=async()=>{await p.evaluate(()=>window.sim.incoming());await prompt.waitFor()};
  await open();
  await button('配对手机').click();
  assert.equal(await button('Tailscale').getAttribute('aria-pressed'),'true');
  await button('局域网').click();await p.getByAltText('双向同步配对码').waitFor();
  await button('数字一致，确认配对').click();
  await button('日常 / 下周计划').waitFor();
  assert.equal(await button('研究 / 论文阅读').count(),0);
  await button('日常 / 下周计划').click();await shot('sync-import');
  await button('绑定').click();
  await p.getByText(/等待手机绑定/).waitFor();
  assert.equal(await button('同步').count(),0);
  await button('绑定').click();await button('手机 → Mac').click();
  assert.equal(await button('日常 / 下周计划').count(),0);
  await button('Mac → 手机').click();await button('研究 / 论文阅读').click();
  await shot('sync-preview');await button('绑定').click();
  await p.locator('.device-binding').nth(1).waitFor();
  await p.evaluate(()=>window.sim.bound());
  await button('同步').nth(1).waitFor();
  await p.waitForTimeout(210);await shot('sync-device');
  await button('同步').first().click();
  await p.getByText(/等待手机确认/).waitFor();
  assert.equal(await button('同步').count(),1);
  await p.evaluate(()=>window.sim.done());await button('同步').nth(1).waitFor();
  await button('关闭设备同步').click();
  await incoming();await p.waitForTimeout(225);await shot('sync-question');
  assert.match(await prompt.innerText(),/下周计划/);
  await button('稍后').click();await closed();
  await open();await button('查看请求').click();await prompt.waitFor();
  await button('确认同步').click();await closed();
  await p.getByText(/正在同步/).waitFor();await p.evaluate(()=>window.sim.done());
  await button('同步').nth(1).waitFor();
  await incoming();await p.keyboard.press('Escape');await closed();
  await button('查看请求').click();await button('拒绝').click();await closed();
  await p.getByText(/已拒绝/).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.sim.calls),['request','later','yes','later','no']);
  await p.evaluate(()=>window.sim.failLater=true);
  await incoming();await button('稍后处理').click();await closed();
  await button('查看请求').click();await button('拒绝').click();await closed();
  assert.deepEqual(await p.evaluate(()=>window.sim.calls),['request','later','yes','later','no','no']);
  const destination=p.getByRole('button',{name:/手机新建白板/});
  await more();await destination.click();
  assert.equal(await button('不允许新建').getAttribute('aria-pressed'),'true');
  await button('阅读 / 研究').click();await button('取消').click();await more();
  assert.match(await destination.innerText(),/未允许/);
  await destination.click();await p.getByRole('searchbox',{name:'搜索新建位置'}).fill('写作');
  assert.equal(await button('阅读 / 研究').count(),0);
  await button('写作 / 研究').click();await shot('sync-create');
  await button('允许在此新建').click();await more();
  assert.match(await destination.innerText(),/研究/);
  await button('暂停').click();await button('恢复').waitFor();
  assert(await button('同步').first().isDisabled());
  await button('恢复').click();
  await p.setViewportSize({width:390,height:490});await p.waitForTimeout(330);
  assert(await p.locator('.device-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await shot('sync-narrow');
  await more();await destination.click();
  assert.equal(await button('写作 / 研究').getAttribute('aria-pressed'),'true');
  await button('不允许新建').click();
  await button('关闭新建权限').click();await more();
  assert.match(await destination.innerText(),/未允许/);
  await p.getByRole('button',{name:/管理绑定/}).click();
  await button('预览同步范围').click();await button('确认范围').click();
  await button('同步').nth(1).waitFor();await p.evaluate(()=>window.sim.legacy());
  await button('通知手机').click();
  await p.getByText(/论文阅读 · 两端版本/).click();await button('保留电脑').click();
  await more();
  await button('解除配对').click();await button('确认解除').click();
  await button('配对手机').waitFor();
  await p.keyboard.press('Escape');await p.locator('.device-center').waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('Pair, both binding directions, request, popup outside center, later, Escape, review, accept, decline, read-only dismissal, legacy, pause, resume, conflicts, revoke and narrow layout passed.');
 }catch(e){await shot('sync-ui-error');console.error(e,errors);process.exitCode=1}
 finally{await browser.close()}
})();
