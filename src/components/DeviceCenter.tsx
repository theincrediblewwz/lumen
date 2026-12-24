import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowLeftRight, Check, ChevronRight, Ellipsis, FileText, Folder, FolderPlus, Inbox, Layers, Link2, Network, Pause, Play, Plus, RefreshCw, Smartphone, Trash2, Wifi, X } from 'lucide-react';
import { deviceCall, reviewRequest, type BoardLink } from './DeviceRequests';
import { useModalFocus } from './useModalFocus';
import './device-center.css';

type NetworkMode = 'tailscale' | 'lan';
type Board = { id:string; folder:string; name:string; markdown:boolean };
type Binding = Board & {empty:boolean; nodes:number; revision:string};
type Picker = {boards:Binding[]; unavailable:number};
function duplicateNames(items:Board[]) {
  const names=new Set<string>(), repeats=new Set<string>();
  for(const item of items) {
    const key=item.folder+' / '+item.name;
    if(names.has(key))repeats.add(key);
    names.add(key);
  }
  return repeats;
}
type Destination = { id:string; path:string };
type Peer = { destination?:string|null; destinationName?:string|null; id:string; name:string; transport:NetworkMode; paused:boolean; online:boolean; last:number;
  boards:string[]; pending:number; unaccepted:number; requests?:boolean; links?:BoardLink[] };
type Trash = { board:string; key:string; rev:number; title:string };
type Conflict = Omit<Trash,'title'> & {id:string; device:string; reason:string; mac:unknown; phone:unknown};
type Preview = { revision:string; boards:(Board & {nodes:number; documents:number; edges:number})[] };
type Snapshot = { boards:Board[]; devices:Peer[]; conflicts:Conflict[]; trash:Trash[];
  channels:Record<NetworkMode,{host?:string;error?:string}>; qr?:{id:string};
  invite?:{id:string; candidate?:{name:string;code:string}; expires:number} };
const call = <T = Snapshot,>(scope:string, op:string, args:object={}) =>
  deviceCall<T>(scope,op,args);

// Rebind only active private listeners after sleep, network changes and app restart.
export function startDeviceSync(scope:string) {
  if (!scope || !('__TAURI_INTERNALS__' in window)) return;
  let stopped=false, initialized=false, timer=0, generation=0;
  const check=()=>{
    clearTimeout(timer);
    const turn=++generation;
    void call<{active:boolean}>(scope, initialized?'rebind':'start').then(s=>{
      if (turn===generation) initialized=true;
      if (!stopped && turn===generation && s.active) timer=window.setTimeout(check,15000);
    }).catch(()=>{ if(!stopped && turn===generation) timer=window.setTimeout(check,30000); });
  };
  check();
  window.addEventListener('online',check);
  window.addEventListener('lumen:devices',check);
  return ()=>{ stopped=true;clearTimeout(timer);window.removeEventListener('online',check);window.removeEventListener('lumen:devices',check); };
}

function Transport({value,onChange}:{value:NetworkMode;onChange:(value:NetworkMode)=>void}) {
  return <div className="pocket-transport" role="group" aria-label="同步网络">
    <button type="button" aria-pressed={value==='tailscale'} onClick={()=>onChange('tailscale')}><Network size={15}/>Tailscale</button>
    <button type="button" aria-pressed={value==='lan'} onClick={()=>onChange('lan')}><Wifi size={15}/>局域网</button>
  </div>;
}

type View = 'home'|'pair'|'bind'|'options'|'destination'|'boards'|'resume'|'remove'|'conflict'|'trash';
function syncStatus(link:BoardLink) {
  if (!link.bound) return '等待手机绑定';
  if (link.resumeUntil*1000>Date.now()) return '等待手机恢复绑定';
  const r=link.request;
  if (r?.state==='declined') return r.from==='mac'?'手机已拒绝':'已拒绝';
  if (r?.state==='expired') return '请求已过期';
  if (r?.state==='approved') return '正在同步';
  if (r?.state==='pending') return r.from==='mac'?'等待手机确认':'手机请求同步';
  return link.last?'上次同步 '+new Date(link.last*1000).toLocaleString(undefined,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'已绑定';
}
const fieldNames:Record<string,string>={title:'正文',text:'文档',x:'横坐标',y:'纵坐标',w:'宽度',appearance:'外观',color:'颜色',check:'待办',done:'已完成',heatLabel:'热力名称',checklist:'清单',reminder:'提醒',from:'起点',to:'终点',label:'连线名',directed:'有方向',docs:'附件',order:'顺序',body:'文档附件'};
function differences(c:Conflict) {
  const mac=c.mac as Record<string,unknown>|null;
  const incoming=c.phone as Record<string,unknown>|null;
  const display=(v:unknown)=>v==null?'无':typeof v==='boolean'?(v?'是':'否'):typeof v==='string'?v:JSON.stringify(v,null,2);
  return <div className="device-changes">
    {incoming==null&&<p>手机已删除此项。采用手机修改会同时移除相关连线。</p>}
    {mac==null&&<p>电脑已删除此项，或原记录尚未到达。</p>}
    {Object.keys(incoming??mac??{}).map(k=><div key={k}><strong>{fieldNames[k]??k}</strong>
      <p>电脑</p><pre>{mac==null?'已删除':display(mac[k])}</pre><p>{c.device||'手机'}</p><pre>{incoming==null?'已删除':display(incoming[k])}</pre>
    </div>)}
  </div>;
}
export function DeviceCenter({scope,close,inbox}:{scope:string; close:()=>void; inbox:()=>void}) {
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [view,setView]=useState<View>('home');
  const [id,setId]=useState('');
  const [mode,setMode]=useState<NetworkMode>('tailscale');
  const [qr,setQr]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [selection,setSelection]=useState<string[]>([]);
  const [filter,setFilter]=useState('');
  const [picker,setPicker]=useState<Picker>();
  const [toMac,setToMac]=useState(true);
  const [pick,setPick]=useState<Binding>();
  const [projects,setProjects]=useState<Destination[]>([]);
  const [destination,setDestination]=useState<string|null>(null);
  const [preview,setPreview]=useState<Preview>();
  const [conflict,setConflict]=useState<Conflict>();
  const [resume,setResume]=useState<BoardLink>();
  const session=useRef('');
  const alive=useRef(true);
  const serial=useRef(0);
  const card=useModalFocus(close);
  const peer=snapshot?.devices.find(d=>d.id===id);
  const boardName=(key:string)=>snapshot?.boards.find(b=>b.id===key)?.name??'原白板不可用';
  const cancel=(device=session.current)=>{
    if(device)void call(scope,'cancel',{device}).catch(()=>{});
    if(session.current===device)session.current='';
  };
  const home=()=>{cancel();setQr('');setView('home');setError('');setNotice('');setPreview(undefined);setFilter('');};
  async function run(op:string,args:object={},done?:(s:Snapshot)=>void) {
    const current=++serial.current;
    if(op!=='poll'){setBusy(true);setError('');setNotice('');}
    try {
      const data=await call<Snapshot>(scope,op,args);
      if (!alive.current || current!==serial.current) { if(data?.qr)cancel(data.qr.id);return; }
      setSnapshot(data);
      if(data?.qr){
        session.current=data.qr.id;
        const code=await (await import('qrcode')).default.toDataURL(JSON.stringify(data.qr),{scale:7, margin:3});
        if(alive.current&&current===serial.current)setQr(code);
      }
      if(op!=='poll'&&op!=='open')window.dispatchEvent(new Event('lumen:devices'));
      done?.(data);
    }catch(e){if(alive.current&&current===serial.current)setError(String(e));}
    finally{if(alive.current&&current===serial.current)setBusy(false);}
  }
  useEffect(()=>{
    alive.current=true;
    void run('open');
    return ()=>{alive.current=false;serial.current++;cancel();};
  },[scope]);
  useEffect(()=>{
    if(busy||!snapshot || !(view==='pair'&&snapshot.invite&&session.current || view==='home'&&snapshot.devices.length))return;
    const poll=()=>void run('poll');
    const timer=setTimeout(poll,view==='pair'?1200:5000);
    if(view==='home')window.addEventListener('lumen:device-status',poll);
    return ()=>{clearTimeout(timer);window.removeEventListener('lumen:device-status',poll);};
  },[busy,view,snapshot]);
  const pair=(transport:NetworkMode)=>{
    cancel();setMode(transport);setView('pair');setQr('');
    void run('invite',{transport});
  };
  const choose=(d:Peer)=>{
    setSelection(d.boards.filter(key=>snapshot?.boards.some(b=>b.id===key)));
    setId(d.id);setView('boards');setFilter('');setPreview(undefined);
  };
  async function bindPicker(d:Peer) {
    const current=++serial.current;
    setBusy(true);setNotice('');setError('');
    try {
      const options=await call<Picker>(scope,'binding_choices',{device:d.id});
      if(!alive.current||serial.current!==current)return;
      setId(d.id);setPicker(options);setPick(undefined);setFilter('');
      setToMac(options.boards.some(b=>b.empty));setView('bind');
    } catch(e) {
      if(alive.current&&serial.current===current){setView('home');setError(String(e));}
    } finally {
      if(alive.current&&serial.current===current)setBusy(false);
    }
  }
  const choices=view==='bind'?picker?.boards.filter(b=>b.empty===toMac)??[]:[];
  const repeats=duplicateNames(choices);
  const filtered=choices.filter(b=>(b.name+b.folder).toLowerCase().includes(filter.trim().toLowerCase()));
  async function chooseDestination(d:Peer) {
    const current=++serial.current;
    setBusy(true);setNotice('');setError('');
    try {
      const available=await call<Destination[]>(scope,'destinations');
      if(!alive.current||serial.current!==current)return;
      setProjects(available);
      setDestination(d.destination??null);
      setId(d.id);setFilter('');setView('destination');
    } catch(e) {
      if(alive.current&&serial.current===current)setError(String(e));
    } finally {
      if(alive.current&&serial.current===current)setBusy(false);
    }
  }
  const matches=projects.filter(p=>p.path.toLowerCase().includes(filter.trim().toLowerCase()));
  const chosen=projects.find(p=>p.id===destination);
  async function checkSelection(){
    setBusy(true);setError('');
    try{setPreview(await call<Preview>(scope,'preview',{boards:selection}));}
    catch(e){setError(String(e));}finally{setBusy(false);}
  }
  const invite=snapshot?.invite?.id===session.current?snapshot.invite:undefined;
  const titles={home:'设备同步',pair:'配对新手机',options:'更多',bind:'绑定白板',destination:'手机新建白板',boards:preview?'确认绑定范围':'管理绑定',resume:'恢复原绑定',conflict:'核对冲突',remove:'解除配对',trash:'已删除的内容'};
  const extras=<>
    {!!snapshot?.trash.length&&<button className="device-line device-link" onClick={()=>setView('trash')}><Trash2 size={15}/>已删除的内容 · {snapshot.trash.length}</button>}
    <button className="device-line device-link device-legacy" onClick={inbox}><Inbox size={17}/>随手记收件箱<span>单次接收 · 安卓 0.7 及以前</span><ChevronRight size={15}/></button>
  </>;
  return createPortal(<div className="settings-overlay pocket-overlay" onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <div ref={card} className="settings-card glass-surface device-center" role="dialog" aria-modal="true" aria-label="设备同步" onKeyDown={e=>e.stopPropagation()}>
      <div className="settings-head">
        <h2>{view==='home'?<ArrowLeftRight size={18}/>:<button disabled={busy} onClick={home} aria-label="返回设备列表"><ArrowLeft size={18}/></button>}{titles[view]}</h2>
        <button className="settings-close" aria-label="关闭设备同步" onClick={close}><X size={18}/></button>
      </div>
      <div className="device-body" key={view+!!preview}>
        {view==='home'&&<>
          {snapshot&&!snapshot.devices.length&&<section className="device-welcome">
            <Smartphone size={30} strokeWidth={1.5}/>
            <h3>让手机和电脑共用白板</h3>
            <p>扫码配对，选择要绑定的白板。双方都能发起同步，每次由对方确认。</p>
            <button className="btn btn-primary" disabled={busy} onClick={()=>pair(mode)}><Plus size={15}/>配对手机</button>
          </section>}
          {snapshot?.devices.map(d=><section className="device-peer" key={d.id}>
            <div className="device-identity">
              <span className="device-icon"><Smartphone size={21}/></span>
              <div><strong>{d.name}</strong>
                <small data-live={d.online&&!d.paused}>{d.paused?'已暂停':d.online?'已连接':'等待手机连接'} · {d.transport==='lan'?'局域网':'Tailscale'}</small>
              </div>
              {d.paused?<button className="device-bind" disabled={busy} onClick={()=>void run('pause',{device:d.id,paused:false})}><Play size={14}/>恢复</button>
                :<button className="device-bind" disabled={busy} onClick={()=>void bindPicker(d)}><Link2 size={15}/>绑定</button>}
              <button className="device-more" aria-label="更多" title="设备选项" disabled={busy} onClick={()=>{setId(d.id);setView('options');setNotice('');}}><Ellipsis size={18}/></button>
            </div>
            {!d.paused&&snapshot.channels[d.transport]?.error&&<p className="device-danger">{snapshot.channels[d.transport].error}</p>}
            {!d.boards.length&&<p>绑定后，在这里同步白板。</p>}
            {d.requests ? <>
              {d.links?.map(link=>{
                const r=link.request;
                const board=snapshot.boards.find(b=>b.id===link.board);
                const incoming=r?.state==='pending'&&r.from==='phone';
                const restoring=link.resumeUntil*1000>Date.now();
                const ready=link.bound&&!restoring&&r?.state!=='pending'&&r?.state!=='approved';
                const title=board?.name??'原白板不可用';
                const repeated=board&&snapshot.boards.some(b=>b.name===title&&b.id!==board.id);
                return <div className="device-binding" key={link.grant}>
                  {board?.markdown?<FileText size={17}/>:<Layers size={17}/>}
                  <div><strong title={title}>{title}</strong>
                    {board&&<small className="device-link-status"><span>{board.folder}{repeated?' · '+link.board.slice(-6):''}</span>{syncStatus(link)}</small>}</div>
                  {board&&incoming&&<button disabled={busy||d.paused} className="btn btn-primary" onClick={()=>reviewRequest(d.id,r)}>查看请求</button>}
                  {board&&ready&&<button disabled={busy||d.paused} className="btn btn-primary" title={'向手机请求同步「'+title+'」一次'}
                    onClick={()=>void run('request_sync',{device:d.id,board:link.board,grant:link.grant,requestId:crypto.randomUUID()})}>
                    <ArrowLeftRight size={14}/>同步</button>}
                  {board&&restoring&&<button className="btn" disabled={busy} onClick={()=>void run('resume_link',{device:d.id,board:link.board,grant:link.grant,allow:false})}>取消恢复</button>}
                </div>;
              })}

            </> : !!d.boards.length&&<>
              <p>{d.boards.map(boardName).join('、')}</p>
              <p>{d.online?'旧版手机使用原有同步方式，不会弹出确认。':'等待手机连接并确认同步方式。'}</p>
              <button disabled={busy||d.paused||!d.online} className="btn" onClick={()=>void run('sync',{device:d.id},()=>setNotice('已通知手机检查更新'))}>
                <RefreshCw size={14}/>通知手机</button>
            </>}
          </section>)}
          {!!snapshot?.conflicts.length&&<h3>需要核对 · {snapshot.conflicts.length}</h3>}
          {snapshot?.conflicts.map(f=><button key={f.id} className="device-line device-link" onClick={()=>{setConflict(f);setView('conflict');}}>
            <span>{boardName(f.board)} · {f.reason}</span><ChevronRight size={16}/></button>)}
          {!snapshot?.devices.length&&extras}
        </>}
        {view==='options'&&peer&&<>
          <div className="device-options">
            <h3>{peer.name}</h3>
            <Transport value={peer.transport} onChange={transport=>{if(transport!==peer.transport)void run('network',{device:id,transport});}}/>
            <p>{peer.paused?'已暂停':snapshot?.channels[peer.transport]?.host||'等待连接'} · Mac 待发送 {peer.pending} 项</p>
            {!!peer.boards.length&&<button className="device-line device-link" disabled={busy} onClick={()=>choose(peer)}>
              <Layers size={16}/><span>管理绑定</span>{peer.boards.length}<ChevronRight size={15}/></button>}
            {peer.requests&&peer.links?.some(l=>l.bound)&&<button className="device-line device-link" disabled={busy||peer.paused}
              onClick={()=>{setResume(undefined);setView('resume');}}><Link2 size={15}/><span>恢复原绑定</span><ChevronRight size={15}/></button>}
            <button className="device-line device-link device-destination" onClick={()=>void chooseDestination(peer)} disabled={busy}>
              <FolderPlus size={16}/>手机新建白板<span>{peer.destination ? peer.destinationName || '位置已失效' : '未允许'}</span><ChevronRight size={15}/>
            </button>
            <button className="device-line device-link" disabled={busy} onClick={()=>void run('pause',{device:id,paused:!peer.paused},home)}>
              {peer.paused?<Play size={16}/>:<Pause size={16}/>}{peer.paused?'恢复':'暂停'}</button>
            <button className="device-line device-link" disabled={busy} onClick={()=>pair(mode)}><Plus size={16}/>配对其他手机</button>
            {extras}
            <button className="device-line device-link device-danger" disabled={busy} onClick={()=>setView('remove')}>解除配对</button>
          </div>
        </>}
        {view==='bind'&&peer&&picker&&<>
          <div className="pocket-transport device-direction" role="group" aria-label="首次导入方向">
            {[true,false].map(receive=><button key={String(receive)} type="button" aria-pressed={toMac===receive} disabled={busy}
              onClick={()=>{setToMac(receive);setFilter('');setPick(undefined);setError('');}}>
              {receive?'手机 → Mac':'Mac → 手机'}</button>)}
          </div>
          <p className="device-instruction">{toMac?'选择 Mac 空白板，再在手机上选择要导入的白板。':pick?.markdown?'请在手机上单独接收这篇文档。':'选择 Mac 白板，再在手机上选择空白板接收。'}</p>
          {choices.length>6&&<input type="search" aria-label="搜索白板" placeholder="搜索白板或文件夹" className="input" value={filter}
            onChange={e=>{setFilter(e.target.value);setPick(undefined);}}/>}
          {filtered.map(b=>{
            const suffix=repeats.has(b.folder+' / '+b.name)?' · '+b.id.slice(-6):'';
            const label=b.folder+' / '+b.name+suffix;
            return <button key={b.id} className="device-line device-link device-choice" aria-pressed={pick?.id===b.id}
              aria-label={label} title={label} onClick={()=>setPick(b)} disabled={busy}>
              {b.markdown?<FileText size={16}/>:<Layers size={16}/>}
              <span><strong>{b.name}</strong><small>{b.folder}{suffix}</small></span>
              {!b.empty&&<small>{b.nodes} 个节点</small>}{pick?.id===b.id&&<Check size={16}/>}
            </button>;
          })}
          {!filtered.length&&<p>{filter?'没有匹配的白板':toMac?'暂无可绑定的空白板。可以在项目里新建，或允许手机在指定项目中新建。':'没有可发送的未绑定白板。'}</p>}
          {toMac&&!choices.length&&<button className="device-line device-link" disabled={busy}
            onClick={()=>void chooseDestination(peer)}><FolderPlus size={16}/><span>选择手机新建位置</span><ChevronRight size={15}/></button>}
          {!!picker.unavailable&&<p>{picker.unavailable} 块白板暂时无法读取。</p>}
        </>}
        {view==='pair'&&<div className="device-pair">
          <Transport value={mode} onChange={t=>{if(t!==mode)pair(t);}}/>
          {invite?.candidate?<><h3>{invite.candidate.name}</h3><p>核对手机上显示的六位数字，一致后再配对。</p>
            <strong className="device-pin">{invite.candidate.code}</strong>
            <button className="btn btn-primary" disabled={busy} onClick={()=>void run('approve',{device:invite.id,code:invite.candidate!.code},s=>{
              session.current='';setQr('');const d=s.devices.find(d=>d.id===invite.id);if(d)void bindPicker(d);else home();})}>数字一致，确认配对</button></>:
           <>{invite&&qr&&<img alt="双向同步配对码" width={246} height={246} src={qr}/>}
             <p>{invite?'请用支持双向同步的随手记扫码。配对码 2 分钟内有效。':'双方需要连接同一网络。'}</p>
             <p>安卓 0.7 仍使用单次收件，双向同步需要手机端升级。</p>
             <button disabled={busy} className="btn" onClick={()=>pair(mode)}><RefreshCw size={14}/>刷新配对码</button></>}
        </div>}
        {view==='destination'&&peer&&<>
          <h3>{peer.name}</h3>
          <p>允许手机在一个项目里新建并同步白板。项目中原有的白板仍需单独授权。</p>
          <button className="device-line device-link" aria-pressed={destination===null} onClick={()=>setDestination(null)}>
            <X size={15}/><span>不允许新建</span>{destination===null&&<Check size={15}/>}
          </button>
          {projects.length>0&&<input type="search" placeholder="搜索新建位置" aria-label="搜索新建位置" className="input device-path-search" value={filter} onChange={e=>setFilter(e.target.value)}/>}
          {matches.map(p=><button key={p.id} className="device-line device-link device-path" aria-pressed={destination===p.id}
            onClick={()=>setDestination(p.id)}>
            <Folder size={16}/><span>{p.path}</span>{destination===p.id&&<Check size={15}/>}
          </button>)}
          {!matches.length&&<p>{projects.length?'没有匹配的项目':'请先创建一个项目，再允许手机新建白板。'}</p>}
          {chosen&&!matches.includes(chosen)&&<p>已选位置 · {chosen.path}</p>}
          {peer.destination&&!peer.destinationName&&<p>原位置已失效，请重新选择或关闭新建权限。</p>}
          <p>更换位置或关闭权限会保留已绑定的白板。</p>
        </>}
        {view==='resume'&&peer&&<>
          <p>仅在手机解除绑定后找回原来的白板时使用。请在手机上选择原绑定，避免再次导入副本。</p>
          {peer.links?.filter(l=>l.bound).map(l=>
            <button key={l.grant} className="device-line device-link" aria-pressed={resume?.grant===l.grant}
              disabled={busy||!snapshot?.boards.some(b=>b.id===l.board)||l.request?.state==='approved'||l.request?.state==='pending'}
              onClick={()=>setResume(l)}>
              <Layers size={16}/><span>{snapshot?.boards.find(b=>b.id===l.board)?.folder} / {boardName(l.board)}</span>{resume?.grant===l.grant&&<Check size={15}/>}
            </button>)}
          <p>允许后，{peer.name} 可在 5 分钟内重新读取所选白板，并恢复一次双向同步，包含删除。只允许你正在操作的手机。</p>
        </>}
        {view==='boards'&&peer&&<>
          {!preview?<><input type="search" placeholder="搜索白板或文件夹" className="input" value={filter} onChange={e=>setFilter(e.target.value)}/>
            {snapshot?.boards.filter(b=>peer.boards.includes(b.id)&&(b.name+b.folder).toLowerCase().includes(filter.toLowerCase())).map(b=>
              <button key={b.id} className="device-line device-link" aria-pressed={selection.includes(b.id)} onClick={()=>setSelection(sel=>sel.includes(b.id)?sel.filter(k=>k!==b.id):[...sel,b.id])}>
                {b.markdown?<FileText size={15}/>:<Layers size={15}/>}<span>{b.folder} / {b.name}</span>{selection.includes(b.id)&&<Check size={15}/>}</button>)}
          </>:<><h3>保留与 {peer.name} 的 {selection.length} 个绑定</h3>
            <p>取消勾选会停止同步，保留两端已有内容。</p>
            {preview.boards.map(b=><div className="device-line" key={b.id}><span>{b.name}</span><small>{b.markdown?'Markdown 文档':b.nodes+' 节点 · '+b.edges+' 连线 · '+b.documents+' 附件'}</small></div>)}</>}
        </>}
        {view==='remove'&&peer&&<><h3>解除与 {peer.name} 的配对？</h3><p>立即撤销访问，双方已有的白板和未处理冲突会保留。下次需要重新扫码。</p></>}
        {view==='conflict'&&conflict&&<><h3>{boardName(conflict.board)} · {conflict.reason}</h3>
          {differences(conflict)}
          <p>选择后保留双方记录。采用手机修改会更新电脑原件，删除会移入回收站。</p></>}
        {view==='trash'&&snapshot?.trash.map(t=><div className="device-line" key={t.board+t.key}>
          <span>{boardName(t.board)} / {t.title||t.key}</span>
          <button disabled={busy} className="btn" onClick={()=>void run('restore',t)}>恢复</button></div>)}
      </div>
      {(notice||error)&&<p className="device-note" role="status" data-error={!!error}>{error||notice}</p>}
      {['bind','boards','destination','conflict','remove','resume'].includes(view)&&<div className="pocket-actions">
        <button disabled={busy} className="btn" onClick={()=>preview?setPreview(undefined):home()}>{preview?'重选':'取消'}</button>
        {view==='bind'&&<button className="btn btn-primary" disabled={busy||!pick}
          onClick={()=>pick&&void run('bind',{device:id,board:pick.id,toMac,revision:pick.revision},home)}>绑定</button>}
        {view==='resume'&&<button className="btn btn-primary" disabled={busy||!resume}
          onClick={()=>resume&&void run('resume_link',{device:id,board:resume.board,grant:resume.grant,allow:true},home)}>允许恢复一次</button>}
        {view==='destination'&&peer&&<button className="btn btn-primary" disabled={busy||destination===(peer.destination??null)}
          onClick={()=>void run('allow_create',{device:id,project:destination},home)}>
          {destination?'允许在此新建':'关闭新建权限'}</button>}
        {view==='boards'&&<button className="btn btn-primary" disabled={busy} onClick={()=>preview?
          void run('select',{device:id,boards:selection,previous:peer?.boards,revision:preview.revision},home):void checkSelection()}>{preview?'确认范围':'预览同步范围'}</button>}
        {view==='remove'&&<button disabled={busy} className="btn device-danger" onClick={()=>void run('forget',{device:id},home)}>确认解除</button>}
        {view==='conflict'&&conflict&&(['mac','phone'] as const).map(choice=><button key={choice} className="btn" disabled={busy} onClick={()=>void run('resolve',{choice,conflict:conflict.id,rev:conflict.rev,board:conflict.board},home)}>{choice==='mac'?'保留电脑':'采用手机'}</button>)}
      </div>}
    </div>
  </div>,document.body);
}
