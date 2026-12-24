import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeft, ArrowLeftRight, Check, ChevronRight, FileText, Inbox, Layers, Network, Pause, Play, Plus, RefreshCw, Smartphone, Trash2, Wifi, X } from 'lucide-react';
import { useModalFocus } from './useModalFocus';
import './device-center.css';

type NetworkMode = 'tailscale' | 'lan';
type Board = { id:string; folder:string; name:string; markdown:boolean };
type Peer = { id:string; name:string; transport:NetworkMode; paused:boolean; online:boolean; last:number;
  boards:string[]; pending:number; unaccepted:number };
type Trash = { board:string; key:string; rev:number; title:string };
type Conflict = Omit<Trash,'title'> & {id:string; device:string; reason:string; mac:unknown; phone:unknown};
type Preview = { revision:string; boards:(Board & {nodes:number; documents:number; edges:number})[] };
type Snapshot = { boards:Board[]; devices:Peer[]; conflicts:Conflict[]; trash:Trash[];
  channels:Record<NetworkMode,{host?:string;error?:string}>; qr?:{id:string};
  invite?:{id:string; candidate?:{name:string;code:string}; expires:number} };
const call = <T = Snapshot,>(scope:string, op:string, args:object={}) =>
  invoke<T>('device_center',{scope,request:{op,...args}});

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

type View = 'home'|'pair'|'boards'|'remove'|'conflict'|'trash';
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
  const [preview,setPreview]=useState<Preview>();
  const [conflict,setConflict]=useState<Conflict>();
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
    const timer=setTimeout(()=>void run('poll'),view==='pair'?1200:5000);
    return ()=>clearTimeout(timer);
  },[busy,view,snapshot]);
  const pair=(transport:NetworkMode)=>{
    cancel();setMode(transport);setView('pair');setQr('');
    void run('invite',{transport});
  };
  const choose=(d:Peer)=>{
    setSelection(d.boards.filter(key=>snapshot?.boards.some(b=>b.id===key)));
    setId(d.id);setView('boards');setFilter('');setPreview(undefined);
  };
  async function checkSelection(){
    setBusy(true);setError('');
    try{setPreview(await call<Preview>(scope,'preview',{boards:selection}));}
    catch(e){setError(String(e));}finally{setBusy(false);}
  }
  const invite=snapshot?.invite?.id===session.current?snapshot.invite:undefined;
  const titles={home:'设备同步',pair:'配对新手机',boards:preview?'确认同步范围':'选择白板',conflict:'核对冲突',remove:'解除配对',trash:'已删除的内容'};
  return createPortal(<div className="settings-overlay pocket-overlay" onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <div ref={card} className="settings-card glass-surface device-center" role="dialog" aria-modal="true" aria-label="设备同步" onKeyDown={e=>e.stopPropagation()}>
      <div className="settings-head">
        <h2>{view==='home'?<ArrowLeftRight size={18}/>:<button disabled={busy} onClick={home} aria-label="返回设备列表"><ArrowLeft size={18}/></button>}{titles[view]}</h2>
        <button className="settings-close" aria-label="关闭设备同步" onClick={close}><X size={18}/></button>
      </div>
      <div className="device-body" key={view+!!preview}>
        {view==='home'&&<>
          {!snapshot?.devices.length&&<section className="device-welcome">
            <Smartphone size={30} strokeWidth={1.5}/>
            <h3>让手机和电脑共用白板</h3>
            <p>配对后，只同步你选中的白板。离线修改会在重连后合并。</p>
            <button className="btn btn-primary" disabled={busy} onClick={()=>pair(mode)}><Plus size={15}/>配对手机</button>
          </section>}
          {snapshot?.devices.map(d=><section className="device-peer" key={d.id}>
            <div className="device-line"><Smartphone size={20}/><strong>{d.name}</strong>
              <small>{d.paused?'已暂停':d.online?'已连接':'等待手机连接'}</small>
            </div>
            <p>{d.last?'上次同步 '+new Date(d.last*1000).toLocaleString():'尚未同步'} · 待发送 {d.pending} 项{d.unaccepted?' · 待手机确认 '+d.unaccepted+' 块':''}</p>
            <Transport value={d.transport} onChange={transport=>{if(transport!==d.transport)void run('network',{device:d.id,transport});}}/>
            {!d.paused&&<p>{snapshot.channels[d.transport]?.error||snapshot.channels[d.transport]?.host}</p>}
            <button className="device-line device-link" onClick={()=>choose(d)} disabled={busy}><Layers size={16}/>同步范围 <span>{d.boards.length?d.boards.map(boardName).join('、'):'选择白板'}</span><ChevronRight size={15}/></button>
            <div className="device-actions">
              <button disabled={busy||d.paused||!d.boards.length} className="btn btn-primary" onClick={()=>void run('sync',{device:d.id},()=>setNotice(d.online?'已通知手机拉取更新':'已检查本地改动，等待手机重连'))}><RefreshCw size={14}/>立即同步</button>
              <button disabled={busy} className="btn" onClick={()=>void run('pause',{device:d.id,paused:!d.paused})}>{d.paused?<Play size={14}/>:<Pause size={14}/>}{d.paused?'恢复':'暂停'}</button>
              <button className="device-danger" onClick={()=>{setId(d.id);setView('remove');}}>解除配对</button>
            </div>
          </section>)}
          {!!snapshot?.devices.length&&<button className="device-line device-link" disabled={busy} onClick={()=>pair(mode)}><Plus size={16}/>配对其他手机</button>}
          {!!snapshot?.conflicts.length&&<h3>需要核对 · {snapshot.conflicts.length}</h3>}
          {snapshot?.conflicts.map(f=><button key={f.id} className="device-line device-link" onClick={()=>{setConflict(f);setView('conflict');}}>
            <span>{boardName(f.board)} · {f.reason}</span><ChevronRight size={16}/></button>)}
          {!!snapshot?.trash.length&&<button className="device-line device-link" onClick={()=>setView('trash')}><Trash2 size={15}/>已删除的内容 · {snapshot.trash.length}</button>}
          <button className="device-line device-link device-legacy" onClick={inbox}><Inbox size={17}/>随手记收件箱<span>单次接收 · 安卓 0.7 及以前</span><ChevronRight size={15}/></button>
        </>}
        {view==='pair'&&<div className="device-pair">
          <Transport value={mode} onChange={t=>{if(t!==mode)pair(t);}}/>
          {invite?.candidate?<><h3>{invite.candidate.name}</h3><p>核对手机上显示的六位数字，一致后再配对。</p>
            <strong className="device-pin">{invite.candidate.code}</strong>
            <button className="btn btn-primary" disabled={busy} onClick={()=>void run('approve',{device:invite.id,code:invite.candidate!.code},s=>{
              session.current='';setQr('');const d=s.devices.find(d=>d.id===invite.id);if(d)choose(d);else home();})}>数字一致，确认配对</button></>:
           <>{invite&&qr&&<img alt="双向同步配对码" width={246} height={246} src={qr}/>}
             <p>{invite?'请用支持双向同步的随手记扫码。配对码 2 分钟内有效。':'双方需要连接同一网络。'}</p>
             <p>安卓 0.7 仍使用单次收件，双向同步需要手机端升级。</p>
             <button disabled={busy} className="btn" onClick={()=>pair(mode)}><RefreshCw size={14}/>刷新配对码</button></>}
        </div>}
        {view==='boards'&&peer&&<>
          {!preview?<><input type="search" placeholder="搜索白板或文件夹" className="input" value={filter} onChange={e=>setFilter(e.target.value)}/>
            {snapshot?.boards.filter(b=>(b.name+b.folder).toLowerCase().includes(filter.toLowerCase())).map(b=>
              <button key={b.id} className="device-line device-link" aria-pressed={selection.includes(b.id)} onClick={()=>setSelection(sel=>sel.includes(b.id)?sel.filter(k=>k!==b.id):[...sel,b.id])}>
                {b.markdown?<FileText size={15}/>:<Layers size={15}/>}<span>{b.folder} / {b.name}</span>{selection.includes(b.id)&&<Check size={15}/>}</button>)}
          </>:<><h3>与 {peer.name} 同步 {selection.length} 块白板</h3>
            <p>手机确认后，两端改动会写回原白板。移出范围会停止同步，两边已有内容都保留。</p>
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
      {['boards','conflict','remove'].includes(view)&&<div className="pocket-actions">
        <button disabled={busy} className="btn" onClick={()=>preview?setPreview(undefined):home()}>{preview?'重选':'取消'}</button>
        {view==='boards'&&<button className="btn btn-primary" disabled={busy} onClick={()=>preview?
          void run('select',{device:id,boards:selection,revision:preview.revision},home):void checkSelection()}>{preview?'确认范围':'预览同步范围'}</button>}
        {view==='remove'&&<button disabled={busy} className="btn device-danger" onClick={()=>void run('forget',{device:id},home)}>确认解除</button>}
        {view==='conflict'&&conflict&&(['mac','phone'] as const).map(choice=><button key={choice} className="btn" disabled={busy} onClick={()=>void run('resolve',{choice,conflict:conflict.id,rev:conflict.rev,board:conflict.board},home)}>{choice==='mac'?'保留电脑':'采用手机'}</button>)}
      </div>}
    </div>
  </div>,document.body);
}
