import {createRoot} from 'react-dom/client';
import {LaptopMinimal} from 'lucide-react';
import './web.css';
import {Relay,type FrameProps} from '../../src/relay/Relay';

function WebFrame({ready,online,refresh,devices,clearAction,children}:FrameProps){
  return <div className="lr-root" onPointerDown={clearAction}>
    <header className="lr-header"><span className="lr-brand"><span className="lr-logo"><svg width="24" height="24" viewBox="0 0 24 24" fill="white"><path d="M4 19 12 5 20 19" fill="none" stroke="white" strokeWidth="1.9"/><circle cx="4" cy="19" r="3"/><circle cx="12" cy="5" r="3.3"/><circle cx="20" cy="19" r="3"/></svg></span>脉络</span><i/>快传收件箱
      <span className="lr-space"/>
      {ready&&<><button className="lr-status" title="立即刷新" onClick={refresh}><b className={online?'on':''}/>{online?'已连接':'重新连接'}</button><i/>
        <button aria-label="连接设备" onClick={devices} title="连接设备与自动复制"><LaptopMinimal/><span className="lr-wide">连接设备</span></button></>}
    </header>
    {children}
  </div>;
}

const code=new URLSearchParams(location.hash.slice(1)).get('pair');
if(location.hash) history.replaceState(null,'','/');
const store='lumen.relay.session.1';
createRoot(document.getElementById('root')!).render(<Relay Frame={WebFrame} initialCode={code||''} visible host={{
  site:location.origin,
  load:async()=>JSON.parse(localStorage.getItem(store)||'null'),
  save:async s=>s?localStorage.setItem(store,JSON.stringify(s)):localStorage.removeItem(store),
  copy:async text=>navigator.clipboard.writeText(text),
  request:async(_,path,token,data)=>{
    const r=await fetch('/api/'+path,{method:data?'POST':'GET',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(12000),credentials:'omit',
      headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data?{'Content-Type':'application/json'}:{})},
      body:data?JSON.stringify(data):undefined});
    return {status:r.status,body:r.status===204?null:await r.json()};
  },
}}/>);
