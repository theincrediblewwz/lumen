import {useEffect,useImperativeHandle,type Ref,useRef,useState,type ComponentType,type ReactNode} from 'react';
import {ArrowUp, PenLine, Check, CheckSquare, Copy, Ellipsis, Link2, ListChecks, Network, MonitorSmartphone, QrCode, Search, Send, Square, Trash2, X, Inbox} from 'lucide-react';
import {useRelay,type Host} from './useRelay';
import {organize} from './protocol';

type Item={id:string;text:string};
export interface FrameProps {
  ready: boolean;
  online: boolean;
  feedback: string;
  title?: string;
  children: ReactNode;
  refresh(): void;
  devices(): void;
  dismiss(): void;
  back(): void;
  leave(): void;
  clearAction(): void;
}

type Props={host:Host;Frame:ComponentType<FrameProps>;initialCode?:string;visible:boolean;close?:()=>void;sources?:Item[];sender?:Ref<(parts:string[])=>boolean>};
type Sheet='devices'|'remove'|'forget'|'manual'|'send'|'compose';
type Invite=Awaited<ReturnType<ReturnType<typeof useRelay>['invite']>>;
const label=(ts:number)=>new Date(ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

export function Relay({host,Frame,initialCode='',visible,close,sources,sender}:Props) {
  const r=useRelay(host,initialCode);
  // The canvas shares this session and retry packet with the panel. A context
  // menu action never needs a second receiver or a visible dialog.
  useImperativeHandle(sender, () => parts => {
    if (!host.native || r.loading || !r.session) return false;
    if (r.busy) r.notice('正在发送，请稍后重试');
    else void r.send(parts);
    return true;
  });
  const [draft,setDraft]=useState('');
  const [code,setCode]=useState('');
  const [search,setSearch]=useState('');
  const [finding,setFinding]=useState(false);
  const [picking,setPicking]=useState(false);
  const [board,setBoard]=useState(false);
  const [selected,setSelected]=useState<string[]>([]);
  const [trash,setTrash]=useState<string[]>([]);
  const [sheet,setSheet]=useState<Sheet>();
  const [invite,setInvite]=useState<Invite>();
  const [qr,setQr]=useState('');
  const [seconds,setSeconds]=useState(0);
  const [action,setAction]=useState('');
  const [working,setWorking]=useState(false);
  const [manual,setManual]=useState('');
  const hold=useRef<number>();
  const held=useRef(false);
  const start=useRef({x:0,y:0});
  const activeInvite=useRef<Invite>();
  const panel=useRef<HTMLDivElement>(null);
  const list=board?(sources||[]):r.notes;
  const rows=list.filter(x=>x.text.toLowerCase().includes(search.trim().toLowerCase()));
  const chosen=selected.flatMap(id=>list.filter(n=>n.id===id));
  const copied=r.notes.filter(n=>n.copied);
  const ready=r.session&&!r.loading;
  const handleError=(err:unknown)=>r.notice((err as Error).message||'操作未完成，请重试');
  function expire(){
    const ticket=activeInvite.current;
    activeInvite.current=undefined;setQr('');setInvite(undefined);
    if(ticket) void ticket.cancel();
  }
  function dismiss(){expire();setSheet(undefined);setManual('');}
  function reset() {setPicking(false);setSelected([]);setAction('');setSearch('');setFinding(false);setBoard(false);}
  function leave(){dismiss();reset();close?.();}
  function toggle(id:string) {
    setPicking(true);
    if(selected.length===50&&!selected.includes(id))return r.notice('每次最多选择 50 条');
    setSelected(old=>old.includes(id)?old.filter(a=>a!==id):[...old,id]);
  }
  function askDelete(ids:string[]) {setAction('');setTrash(ids);setSheet('remove');}
  async function run(task:()=>Promise<unknown>){
    if(working) return;
    setWorking(true);
    try {await task();}catch(err){handleError(err);}finally{setWorking(false);}
  }
  async function generate() {
    expire();
    const token=await r.invite();
    if(!panel.current?.querySelector('.lr-address')){void token.cancel();return;}
    activeInvite.current=token;
    const QR=await import('qrcode');
    const url=await QR.toDataURL(token.link,{width:320,margin:2,color:{dark:'#12372f',light:'#ffffff'}});
    if(activeInvite.current!==token)return;
    setInvite(token);setQr(url);setSeconds(180);
  }
  async function send(parts:string[],fromDraft=false){
    if(await r.send(parts)){
      if(fromDraft)setDraft('');
      reset();dismiss();
    }
  }
  useEffect(()=>{
    if(!invite)return;
    const end=Date.now()+180000;
    const t=window.setInterval(()=>{const left=Math.ceil((end-Date.now())/1000);
      if(left<=0)expire();else setSeconds(left)},1000);
    return ()=>clearInterval(t);
  },[invite]);
  useEffect(()=>{if(!visible) dismiss();},[visible]);
  function back(){
    if(sheet) dismiss();
    else if(action) setAction('');
    else if(finding){setFinding(false);setSearch('');}
    else if(picking) reset();
    else leave();
  }
  useEffect(()=>{
    if(!visible||host.native)return;
    const escape=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.isComposing)return;
      e.stopImmediatePropagation();
      back();
    };
    window.addEventListener('keydown',escape,true);
    return ()=>window.removeEventListener('keydown',escape,true);
  });
  if(!visible) return r.toast ? <div className="lr-floating" role="status">{r.toast}</div>
    : r.manual ? <button className="lr-floating" onClick={()=>void r.retryCopy()}>收到快传 · 点击复制</button> : null;
  const title=sheet&&({
    compose:'临时发送',devices:'连接设备',manual:'收到快传',send:'按此顺序发送',forget:'断开本机？',remove:'删除 '+trash.length+' 条快传？',
  })[sheet];
  return <Frame feedback={r.toast} ready={!!ready} online={r.online} title={title} refresh={r.reload}
    devices={()=>{r.notice('');setSheet('devices')}} dismiss={dismiss} back={back} leave={leave} clearAction={()=>setAction('')}>
    {!ready?<div className="lr-lock">
      <div className="lr-emblem"><Link2 size={30}/></div>
      <h2>{r.loading?'正在连接…':'连接随手记'}</h2>
      {!r.loading&&<><p>{host.native?(host.site?'在已连接的设备上生成连接码，粘贴到这里。连接后可回到白板右键快传。':'在已连接的设备上生成连接码，复制连接链接并粘贴到这里。'):<>在已连接的设备上打开「连接设备」，<br/>扫描二维码，或在这里输入一次性连接码。</>}</p>
      <form onSubmit={e=>{e.preventDefault();void r.connect(code)}}>
        <input aria-label="连接码" value={code} onChange={e=>setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder={host.native?'连接码或连接链接':'输入 20 位连接码'}/>
        <button className="lr-primary" disabled={r.busy||!code.trim()}>{r.busy?'连接中…':'连接'}</button></form>
      {r.error&&<p role="alert">{r.error}</p>}</>}
    </div>:<main className="lr-body">
      {r.error&&<p role="alert">{r.error}</p>}
      {r.manual&&<button className="lr-banner" onClick={async()=>{if(!await r.retryCopy()){setManual(r.manual);setSheet('manual')}}}>收到快传 · 点击复制</button>}
      {(!host.native||list.length>0||picking||finding)&&<div className="lr-tools">
        <h2>{board?'白板节点':'收件箱'}<small>{list.length}</small></h2>
        <span className="lr-space"/>
        {host.native&&!picking&&copied.length>0&&<button title="清理已复制的快传" aria-label="清理已复制" onClick={()=>askDelete(copied.map(n=>n.id))}><Trash2/></button>}
        <button title="搜索" aria-label="搜索" onClick={()=>{setSearch('');setFinding(!finding)}}>{finding?<X/>:<Search/>}</button><i/>
        <button onClick={()=>picking?reset():setPicking(true)}>{picking?<CheckSquare/>:host.native?<ListChecks/>:<Square/>}{picking?'取消':'多选'}</button>
      </div>}
      {finding&&<input type="search" value={search} onChange={e=>setSearch(e.target.value)} aria-label="搜索文字" placeholder="搜索文字" autoFocus/>}
      {picking&&<div className="lr-selected"><strong>已选 {chosen.length}</strong><span className="lr-space"/>
        {!board&&<><button disabled={!chosen.length} aria-label="删除所选" onClick={()=>askDelete(chosen.map(n=>n.id))}><Trash2/></button>
        <button disabled={!chosen.length} onClick={()=>void r.copy(chosen as typeof r.notes)}>合并复制</button></>}
        {host.native&&<button className="lr-primary" disabled={!chosen.length} onClick={()=>setSheet('send')}><Send size={16}/>发送</button>}</div>}
      <section className="lr-list" key={board?'nodes':'inbox'}>
        {!rows.length&&<div className="lr-empty">{host.native?<MonitorSmartphone size={32}/>:<Inbox size={34}/>}<strong>{search?'没有匹配的记录':'还没有快传'}</strong>
          {!search&&<span>{r.auto?(host.native?'关掉这个窗口，仍会自动复制新快传':'保持网页在前台，收到文字时会尝试自动复制'):'手机或电脑发来的文字会出现在这里'}</span>}</div>}
        {rows.map(item=>{
          const n=!board?item as typeof r.notes[number]:null;
          const rank=selected.indexOf(item.id)+1;
          return <article className={rank?'picked':''} key={item.id}
            onPointerDown={e=>{
              held.current=false;if(picking||e.pointerType==='mouse'||(e.target as HTMLElement).closest('button'))return;
              start.current={x:e.clientX,y:e.clientY};
              hold.current=window.setTimeout(()=>{held.current=true;toggle(item.id)},500)
            }} onPointerMove={e=>{if(Math.hypot(start.current.x-e.clientX,start.current.y-e.clientY)>9)clearTimeout(hold.current)}} onPointerCancel={()=>clearTimeout(hold.current)} onPointerUp={()=>clearTimeout(hold.current)}
            onContextMenu={e=>{if(held.current)e.preventDefault()}}
            onClick={()=>{if(held.current){held.current=false;return;} if(picking)toggle(item.id)}}>
            {picking&&<button className="lr-rank" aria-label={'选择 '+item.text.slice(0,18)} aria-pressed={!!rank}>{rank||''}</button>}
            <div className="lr-text">{item.text}{n&&<footer>{label(n.created)}{!!n.copied&&<span><Check size={13}/>已复制</span>}</footer>}</div>
            {!picking&&n&&<div className="lr-actions">
              <button title="复制" aria-label="复制" onClick={()=>void r.copy([n])}><Copy/></button>
              {!host.native?<button title="删除快传" aria-label="删除快传" onClick={()=>askDelete([n.id])}><Trash2/></button>:<>
              <button title="更多" aria-label="更多" aria-expanded={action===n.id} onPointerDown={e=>e.stopPropagation()} onClick={()=>setAction(action===n.id?'':n.id)}><Ellipsis/></button>
              {action===n.id&&<div className="lr-menu" onPointerDown={e=>e.stopPropagation()}>
                <button onClick={()=>{setAction('');void send([n.text])}}><Send size={16}/>再次发送</button>
                <button className="lr-danger" onClick={()=>askDelete([n.id])}><Trash2 size={16}/>删除</button>
              </div>}</>}
            </div>}
          </article>})}
      </section>
      {host.native&&!picking&&<div className="lr-shortcuts">
        {sources&&sources.length>0&&<button title="也可以在白板上按住 ⌘ 或 Shift 依次点选，右键快传" onClick={()=>{reset();setBoard(true);setPicking(true)}}><Network size={16}/>选白板节点</button>}
        <button onClick={()=>setSheet('compose')}><PenLine size={15}/>临时发送</button>
      </div>}
      {!host.native&&!picking&&copied.length>0&&<button className="lr-clean" onClick={()=>askDelete(copied.map(n=>n.id))}><Trash2 size={15}/>清理已复制的 {copied.length} 条</button>}
    </main>}
    {sheet&&<div className="lr-mask" onClick={e=>{if(e.target===e.currentTarget)dismiss()}}>
      <div ref={panel} className="lr-sheet" role={host.native?undefined:"dialog"} aria-modal={host.native?undefined:true}>
        {!host.native&&<button className="lr-close" aria-label="关闭" onClick={dismiss}><X/></button>}
        {sheet==='devices'?<>
          {!host.native&&<h2>{title}</h2>}
          <p>只连接自己的设备。连接后可读写和清理整个收件箱。</p>
          {invite?<><img width="168" height="168" src={qr} alt="一次性连接二维码"/>
            <strong className="lr-code">{invite.code.match(/.{4}/g)?.join(' ')}</strong>
            <p>用手机扫码，或在另一台设备输入连接码。<br/>单次有效，剩余 {seconds} 秒。</p>
            <button className="lr-primary" onClick={()=>void run(async()=>{await host.copy(invite.link);r.notice('已复制一次性链接')})}><Copy size={16}/>复制连接链接</button>
          </>:<button className="lr-primary" disabled={working} onClick={()=>void run(generate)}><QrCode/>生成连接码</button>}
          <button className="lr-address" title="复制网页地址" onClick={()=>void run(async()=>{await host.copy(r.shareSite);r.notice('已复制网页地址')})}>{r.shareSite}<Copy size={14}/></button>
          <label><input type="checkbox" checked={r.auto} onChange={e=>r.changeAuto(e.target.checked)}/>{host.native?'收到新快传时自动复制':'网页在前台时自动复制'}</label>
          {!host.native&&/Win/i.test(navigator.platform)&&<p>使用 Windows 托盘接收器时，可以关掉网页，在其他应用里直接按 Ctrl + V。</p>}
          <button className="lr-muted" onClick={()=>{expire();setSheet('forget')}}>断开本机</button>
        </>:sheet==='compose'&&host.native?
          <form className="lr-composer" onSubmit={e=>{e.preventDefault();if(draft.trim()) void send([draft],true)}}>
            <textarea aria-label="快传文字" placeholder="输入或粘贴要发送的文字…" rows={5} value={draft} readOnly={r.busy}
              onChange={e=>setDraft(e.target.value)}
              onKeyDown={e=>{if(!e.nativeEvent.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&draft.trim()){e.preventDefault();void send([draft],true)}}}/>
            <div className="lr-send">
              <small className="lr-wide">{/Mac/.test(navigator.platform)?'⌘':'Ctrl'} ↵</small>
              <button className="lr-primary" disabled={r.busy||!draft.trim()} aria-label="发送" title="发送到其他设备"><ArrowUp size={21}/></button>
            </div>
          </form>
        :sheet==='manual'?<>{!host.native&&<h2>{title}</h2>}<textarea readOnly onFocus={e=>e.target.select()} value={manual}/><button className="lr-primary" onClick={()=>void run(async()=>{await host.copy(manual);r.clearManual();dismiss();r.notice('已复制')})}>复制</button></>
        :sheet==='send'&&host.native?<><pre>{chosen.length?organize(chosen.map(n=>n.text)):''}</pre>
          {r.error&&<p role="alert">{r.error}</p>}
          <button className="lr-primary" disabled={!chosen.length||r.busy} onClick={()=>void send(chosen.map(n=>n.text))}>发送到其他设备</button></>
        :<>{!host.native&&<h2>{title}</h2>}
          <p>{sheet==='forget'?'再次连接需要其他设备生成连接码。收件箱内容会保留。':'所有设备都会移除这些快传。此操作无法撤销，白板原文会保留。'}</p>
          <div className="lr-confirm"><button onClick={dismiss}>取消</button>
          <button className="lr-primary lr-red" disabled={working} onClick={()=>void run(async()=>{
            if(sheet==='forget'){await r.disconnect();setDraft('');setCode('')}else await r.remove(trash);
            dismiss();reset()
          })}>{sheet==='forget'?'断开':'确认删除'}</button></div></>}
      </div>
    </div>}
    {!host.native&&r.toast&&<div className="lr-toast" role="status">{r.toast}</div>}
  </Frame>;
}
