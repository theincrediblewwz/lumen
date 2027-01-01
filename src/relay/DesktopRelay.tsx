import {invoke} from '@tauri-apps/api/core';
import type {Host} from './useRelay';
import {useLayoutEffect, useMemo} from 'react';
import {graphTree, sectionTree, type NodeRequest} from './nodeTree';
import {documentText, parseDocumentOutline} from '../documents/structure';
import {createPortal} from 'react-dom';
import {ChevronLeft, MonitorSmartphone, Send, X} from 'lucide-react';
import {useModalFocus} from '../components/useModalFocus';
import {Relay,type FrameProps} from './Relay';
import './desktopRelay.css';
import type {BoardFile} from '../api';

const desktop:Host={
  previousSite:import.meta.env.VITE_LUMEN_PREVIOUS_RELAY||'',
  site:import.meta.env.VITE_LUMEN_RELAY||'',
  native:true,
  async load(){
    if(!localStorage.getItem('lumen.relay.paired')) return null;
    return JSON.parse(await invoke<string|null>('relay_session')||'null');
  },
  async save(session){
    await invoke('relay_save',{value:session?JSON.stringify(session):null});
    if(session)localStorage.setItem('lumen.relay.paired','1');
    else localStorage.removeItem('lumen.relay.paired');
  },
  copy:async text=>{try{await invoke('relay_copy',{text})}catch{await navigator.clipboard.writeText(text)}},
  request:(site,path,token,data)=>invoke('relay_call',{site,path,token,data:data||null}),
};

// Reuse the desktop settings window, focus trap and theme. Secondary screens
// replace the body, preserving the scroll position and draft underneath.
function DesktopFrame({ready,online,feedback,title,children,refresh,devices,back,dismiss,leave,clearAction}:FrameProps) {
  const card=useModalFocus(back);
  useLayoutEffect(()=>{
    const focus=title?'.lr-back':ready?'.lr-device':'.lr-lock input';
    const panel=card.current;
    const target=panel?.querySelector<HTMLElement>('.lr-composer textarea')??panel?.querySelector<HTMLElement>(focus)??panel?.querySelector<HTMLElement>('.settings-close');
    target?.focus({preventScroll:true});
  },[title,ready,card]);
  return createPortal(
    <div className="settings-overlay lr-overlay" onClick={e=>{
      if(e.target===e.currentTarget) (title?dismiss:leave)();
    }}>
      <div ref={card} className={'settings-card glass-surface lr-desktop'+(title?' lr-detail':'')}
        role="dialog" aria-modal="true" aria-label={title||'随手记快传'}
        onKeyDown={e=>e.stopPropagation()} onPointerDown={clearAction}>
        <header className="settings-head">
          {title&&<button className="lr-back" title="返回" aria-label="返回" onClick={dismiss}><ChevronLeft size={19}/></button>}
          <h2>{!title&&<Send size={18}/>}{title||'随手记快传'}</h2>
          {feedback&&<span role="status" className="lr-feedback" title={feedback}>{feedback}</span>}
          {ready&&!title&&<button className="lr-status" hidden={!!feedback} title="立即刷新" onClick={refresh}>
            <b className={online?'on':''}/>{online?'已连接':'重新连接'}
          </button>}
          <span className="lr-space"/>
          {ready&&!title&&<button className="lr-device" title="连接设备与自动复制" aria-label="连接设备" onClick={devices}>
            <MonitorSmartphone size={16}/><span>连接设备</span>
          </button>}
          <button className="settings-close" aria-label="关闭快传" onClick={leave}><X size={18}/></button>
        </header>
        {children}
      </div>
    </div>, document.body,
  );
}

export default function DesktopRelay({visible,close,board,initialCode,selection}:{
  initialCode:string;visible:boolean;close:()=>void;board:BoardFile|null;
  selection?:NodeRequest;
}) {
  const sources=useMemo(()=>{
    if(!visible||!board)return;
    if(!board.markdownDocument)return graphTree(board.nodes,board.edges);
    const text=documentText(board.markdownDocument);
    return sectionTree(text,parseDocumentOutline(text).sections);
  },[board,visible]);
  return <Relay Frame={DesktopFrame} initialCode={initialCode} visible={visible} close={close} sources={sources} host={desktop} selection={selection}/>;
}
