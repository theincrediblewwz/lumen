import {useMemo,useState} from 'react';
import {ChevronDown,ChevronRight} from 'lucide-react';
import type {OutlineEntry} from './protocol';

// Folding is presentation-only. Search runs against the entire original note
// and reveals hidden matches without discarding the user's folded branches.
export function InboxOutline({entries,query}:{entries:OutlineEntry[];query:string}){
  const [folded,setFolded]=useState(()=>new Set<number>());
  const paths=useMemo(()=>{
    if(!query)return;
    // Keep matches and their ancestors, so a single deep hit is immediately
    // visible without scrolling through unrelated branches.
    const visible=new Set<number>(), matches=new Set<number>();
    let ancestorDepth=-1;
    for(let i=entries.length-1;i>=0;--i){
      const {number,text,depth}=entries[i];
      const hit=(number+' '+text).toLowerCase().includes(query);
      if(hit)matches.add(i);
      if(hit||depth<ancestorDepth){
        visible.add(i);
        ancestorDepth=depth;
      }
    }
    // A query may span a separator in the original paste-ready text.
    return {visible,matches};
  },[entries,query]);
  let hideBelow=Infinity;
  return <div className="lr-outline">{entries.map(({number,depth,text},i)=>{
    if(depth>hideBelow||(paths?.visible.size&&!paths.visible.has(i)))return null;
    const branch=entries[i+1]?.depth>depth, open=!!query||!folded.has(i);
    hideBelow=open?Infinity:depth;
    const match=paths?.matches.has(i);
    return <div className={'lr-outline-row'+(match?' match':'')} key={i} style={{paddingInlineStart:Math.min(depth,8)*13}}>
      {branch?<button className="lr-disclosure" disabled={!!query} aria-label={(open?'收起 ':'展开 ')+number} aria-expanded={open}
        onClick={e=>{
          e.stopPropagation();
          const next=new Set(folded);
          if(open)next.add(i);else next.delete(i);
          setFolded(next);
        }}>{open?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button>:<span className="lr-spacer"/>}
      <span className="lr-index">{number}</span><span className="lr-outline-body">{text}</span>
    </div>;
  })}</div>;
}
