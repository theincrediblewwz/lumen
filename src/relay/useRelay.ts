import {useCallback,useEffect,useRef,useState} from 'react';
import {access,checkDigits,grantCode,pinHash,requestKey,shortPin,claimProof,noteBatch,organize,pairing,parcel,readRows,unlock,type Parcel,type Note,type Outline} from './protocol';

export interface Session {site:string; seed:string; device:string}
export interface Host {
  site:string;
  previousSite?:string;
  native?:boolean;
  load():Promise<Session|null>;
  save(value:Session|null):Promise<void>;
  copy(text:string):Promise<void>;
  request(site:string,path:string,token:string,data?:object):Promise<{status:number;body:any}>;
}
// Only the configured old inbox may advertise the short address. Keep the
// actual transport bound to the saved origin, including in the native bridge.
export function inviteOrigin(host:Pick<Host,'site'|'previousSite'>,site:string) {
  return site && host.site && site===host.previousSite ? host.site : site;
}

export function useRelay(host:Host,initialCode:string) {
  const [session,setSession]=useState<Session|null>(null);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [check,setCheck]=useState('');
  const pendingConnection=useRef<AbortController>();
  const [online,setOnline]=useState(false);
  const [auto,setAuto]=useState(()=>localStorage.getItem('lumen.autoCopy')!=='off');
  const [notes,setNotes]=useState<Note[]>([]);
  const [error,setError]=useState('');
  const [toast,setToast]=useState('');
  const [missed,setMissed]=useState<Note[]>([]);
  const copyText=(items:Note[])=>organize(host.native?noteBatch(items).parts:items.map(n=>n.text));
  const manual=missed.length?copyText(missed):'';
  const previous=useRef<Note[]>([]);
  const version=useRef(-1);
  const refresh=useRef(()=>{});
  const enabled=useRef(auto);
  const current=useRef<Session|null>(null);
  const pending=useRef<{plain:string;packet:Parcel}>();
  const timer=useRef<number>();
  const notice=useCallback((s:string)=>{
    setToast(s); clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>setToast(''),2800);
  },[]);
  function changeAuto(value:boolean) {
    enabled.current=value; setAuto(value);localStorage.setItem('lumen.autoCopy',value?'on':'off');
  }
  async function request(s:Session,path:string,data?:object) {
    const response=await host.request(s.site,path,s.seed?await access(s.seed):'',data).catch(()=>{throw Error('连接中断，请检查网络后重试')});
    if (response.status===404&&path==='wait') throw Error('请求已取消或过期，请生成新码');
    if (response.status===404&&path==='request') throw Error('数字不匹配、已使用或已过期，请核对连接码');
    if (response.status>=300) throw Object.assign(Error(({
      401:'设备未获授权，请重新连接',404:'连接码已失效，请生成新码',410:'这条快传已被删除',429:'尝试过多，请重新生成连接码',
      409:'编号冲突，请刷新后再试',413:'内容较长，请分批发送',507:'收件箱已满，请先清理已复制的记录',
    } as Record<number,string>)[response.status]||'暂时无法完成，稍后重试'),{status:response.status});
    return response.body;
  }
  async function connect(value:string) {
    if(busy||pendingConnection.current) return;
    const job=new AbortController();
    pendingConnection.current=job;
    const cancelled=()=>job.signal.aborted;
    setBusy(true);setError('');
    try {
      const link=value.trim().startsWith('https://')?new URL(value.trim()):null;
      const site=link?.origin||host.site;
      if(!site || (host.site && host.site!==inviteOrigin(host,site))) throw Error('请粘贴此收件箱的连接链接');
      const next={site,device:crypto.randomUUID(),seed:''};
      let code=link?new URLSearchParams(link.hash.slice(1)).get('pair')||'':value;
      const digits=code.replace(/[\s-]/g,'');
      if(!link&&/^\d{6}$/.test(digits)) {
        const key=await requestKey();
        if(cancelled())return;
        await request(next,'request',{pinHash:await pinHash(digits),publicKey:key.publicKey,client:host.native?'mac':'web'});
        if(cancelled())return;
        setCheck(key.check);
        const until=Date.now()+180000;
        while(true) {
          await new Promise(resolve=>setTimeout(resolve,1500));
          if(cancelled())return;
          if(Date.now()>until)throw Error('等待确认超时，请重新连接');
          const result=await request(next,'wait',{publicKey:key.publicKey});
          if(result?.sealed){code=await key.open(result.sealed);break;}
        }
      }
      if(cancelled())return;
      const response=await request(next,'claim',{proof:await claimProof(code)});
      next.seed=await unlock(code,response.box);
      if(!cancelled()){await host.save(next);setSession(next);}
    } catch(e) {if(!cancelled())setError((e as Error).message||'连接失败');}
    finally {if(pendingConnection.current===job){pendingConnection.current=undefined;setBusy(false);setCheck('');}}
  }
  const cancelConnection=useCallback(()=>{
    pendingConnection.current?.abort(); pendingConnection.current=undefined;
    setCheck('');setBusy(false);
  },[]);
  useEffect(()=>{
    let live=true;
    host.load().then(async saved=>{
      if (!live) return;
      if(saved) setSession(saved);
      else if(initialCode) await connect(initialCode);
    }).catch(()=>setError('读取设备凭据失败，请重新打开')).finally(()=>{if(live)setLoading(false)});
    return ()=>{live=false;pendingConnection.current?.abort();clearTimeout(timer.current)};
  },[host]);
  async function copy(items:Note[],s=session) {
    if(!items.length||!s||s!==current.current) return;
    const text=copyText(items);
    if(!host.native&&!document.hasFocus()) {setMissed(items);return}
    try {await host.copy(text);}
    catch { setMissed(items);return false; }
    setMissed([]);notice(items.length>1?'已按顺序复制 '+items.length+' 条':'已复制到剪贴板');
    try {
      await request(s,'copied',{ids:items.map(n=>n.id)});
      refresh.current();
    } catch {notice('已复制，云端标记暂未更新');}
    return true;
  }
  useEffect(()=>{
    if(!session) return;
    const s=session;
    current.current=s;
    let live=true,running=false,again=false,failures=0,timeout=0,lastSuccess=0;
    const cursorKey='lumen.cursor.'+s.device;
    const read=async()=>{
      clearTimeout(timeout);
      if(!live || (!host.native && document.hidden)) return;
      if(running) {again=true;return;}
      running=true;
      try {
        const page=await request(s,'notes?v='+version.current);
        if(page && live){
          const rows=await readRows(s.seed,page.notes,previous.current);
          if(!live) return;
          const cursor=localStorage.getItem(cursorKey);
          const sequence=Math.max(Number(cursor||0),rows[0]?.seq||0);
          const incoming=rows.filter(row=>row.seq>Number(cursor)&&row.from!==s.device);
          localStorage.setItem(cursorKey,String(sequence));
          setMissed(old=>old.length?old.filter(n=>rows.some(row=>row.id===n.id)):old);
          version.current=page.version;previous.current=rows;setNotes(rows);
          if(cursor!==null&&incoming.length&&enabled.current) {
            // Several sends can land between two polls. On an active desktop
            // combine those in arrival order, but never paste an offline backlog.
            const consecutive=host.native && !failures && Date.now()-lastSuccess<10000;
            if(incoming.length===1) void copy(incoming,s);
            else if(consecutive && incoming.length<=50) void copy(incoming.reverse(),s);
            else notice('收到 '+incoming.length+' 条，使用多选可合并复制');
          }
        }
        failures=0; lastSuccess=Date.now(); if(live) setOnline(true);
      } catch { failures++;if(live)setOnline(false); }
      finally {
        running=false;
        if(live) timeout=window.setTimeout(read,again?50:Math.min(60000,4000*2**Math.min(failures,4)));
        again=false;
      }
    };
    refresh.current=read;void read();
    window.addEventListener('online',read);document.addEventListener('visibilitychange',read);
    return ()=>{live=false;clearTimeout(timeout);refresh.current=()=>{};current.current=null;
      window.removeEventListener('online',read);document.removeEventListener('visibilitychange',read)};
  },[session,host]);
  useEffect(()=>{
    if(host.native||!missed.length||!auto)return;
    const retry=()=>{if(document.hasFocus()&&!document.hidden) void copy(missed)};
    window.addEventListener('focus',retry);
    return ()=>window.removeEventListener('focus',retry);
  },[missed,auto,host]);
  async function send(parts:string[],outline?:Outline) {
    if(!host.native||!session||busy) return false;
    setBusy(true); setError('');
    try {
      const plain=JSON.stringify([parts,outline]);
      if(pending.current?.plain!==plain) pending.current={plain,packet:await parcel(session.seed,session.device,parts,outline)};
      await request(session,'notes',pending.current.packet);
      pending.current=undefined;refresh.current();notice(parts.length===1?'已发送':`已按顺序发送 ${parts.length} 条`);return true;
    } catch(e) {
      const message=(e as Error).message||'发送失败，请重试';
      setError(message);notice(message);return false;
    }
    finally {setBusy(false);}
  }
  async function remove(ids:string[]) {
    if(!session||!ids.length)return;
    await request(session,'delete',{ids});
    setMissed([]);refresh.current();notice('已从收件箱删除');
  }
  const shareSite=inviteOrigin(host,session?.site||'');
  async function invite() {
    if(!session) throw Error('请先连接');
    const {code,proof,box}=await pairing(session.seed);
    const pin=shortPin();
    const answer=await request(session,'pair',{proof,box,pinHash:await pinHash(pin)});
    const cancel=()=>request(session,'cancel',{proof}).catch(()=>{});
    if(current.current!==session){void cancel();throw Error('设备已断开');}
    return {code,pin:answer?.short?pin:'',link:shareSite+'/#pair='+code,cancel,
      async review(){
        const result=await request(session,'review',{proof});
        if(!result)return;
        const {publicKey,client,approved}=result;
        const name=client==='windows'?'Windows 接收器':client==='mac'?'Mac 版 Lumen':'网页收件箱';
        return {name,check:await checkDigits(publicKey),approved,async approve(){
          const sealed=await grantCode(publicKey,code);
          if(current.current!==session)throw Error('设备已断开');
          await request(session,'approve',{proof,publicKey,sealed});
        }};
      }};
  }
  async function disconnect() {
    await host.save(null);
    if(session) localStorage.removeItem('lumen.cursor.'+session.device);
    pending.current=undefined;version.current=-1;previous.current=[];
    setNotes([]);setSession(null);setOnline(false);setError('');setMissed([]);
  }
  return {online,session,check,cancelConnection,shareSite,loading,auto,busy,notes,error,toast,manual,changeAuto,notice,connect,copy,
    send,remove,invite,disconnect,retryCopy:()=>copy(missed),clearManual:()=>setMissed([]),reload:()=>refresh.current()};
}
