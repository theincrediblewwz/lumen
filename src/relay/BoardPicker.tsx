import {useMemo, useState, type ComponentType} from 'react';
import {Check, ChevronDown, ChevronRight, Minus, Search, Send, X} from 'lucide-react';
import {selectionBatch, selectNodes, toggleBranch, type NodeRequest, type NodeTree} from './nodeTree';
import {organize, serializeBatch, type Batch} from './protocol';
import type {FrameProps} from './Relay';

type Props = {
  Frame:ComponentType<FrameProps>;
  source:NodeTree;
  initial?:NodeRequest;
  device:string;
  busy:boolean;
  error:string;
  exit():void;
  frame:Omit<FrameProps,'children'|'back'|'dismiss'>;
  send(batch:Batch):Promise<boolean>;
};

function review(tree:NodeTree,ids:string[],whole:boolean,device:string) {
  try {
    const batch=selectionBatch(tree,ids,whole);
    serializeBatch(device,batch);
    return {batch,text:organize(batch.parts)};
  } catch (err) {
    return {problem:(err as Error).message};
  }
}

export function BoardPicker({Frame,source,initial,device,busy,error,exit,frame,send}:Props) {
  // Pin one local snapshot across selection, review and retries. The payload
  // approved by the user must not change on a board save or an inbox refresh.
  const [tree]=useState(source);
  const [ids,setIds]=useState(()=>initial?selectNodes(tree,initial):[]);
  const [branches,setBranches]=useState(()=>new Set(initial?.whole?initial.ids:[]));
  const [preview,setPreview]=useState(!!initial && ids.length>0);
  const [query,setQuery]=useState('');
  const [folded,setFolded]=useState(()=>new Set<string>());
  const [attempted,setAttempted]=useState(false);
  const search=query.trim().toLowerCase();
  const ranks=useMemo(()=>new Map(ids.map((id,i)=>[id,i+1])),[ids]);
  // Prefix counts keep each partial check constant-time, even on deep boards.
  const totals=useMemo(()=>{
    const selected=[0],matches=[0];
    tree.rows.forEach((row,i)=>{
      selected.push(selected[i]+Number(ranks.has(row.id)));
      matches.push(matches[i]+Number(!!search&&row.text.toLowerCase().includes(search)));
    });
    return {selected,matches};
  },[tree,ranks,search]);
  const visible=useMemo(()=>{
    const result:number[]=[];
    for(let i=0;i<tree.rows.length;){
      const row=tree.rows[i];
      if(row.count&&(!search||totals.matches[row.end]>totals.matches[i]))result.push(i);
      i=!search&&folded.has(row.id)?row.end:i+1;
    }
    return result;
  },[tree,totals,search,folded]);
  // Selecting a textless root can produce several top-level rows. Preserve
  // tree formatting while that branch is selected, even without a text parent.
  const whole=[...branches].some(id=>{
    const i=tree.byId.get(id);
    if(i===undefined)return false;
    const row=tree.rows[i];
    return row.count>1 && totals.selected[row.end]-totals.selected[i]===row.count;
  });
  const packet=useMemo(()=>preview?review(tree,ids,whole,device):undefined,[tree,preview,ids,whole,device]);
  function back(){
    if(preview){setPreview(false);setAttempted(false);}
    else if(query)setQuery('');
    else exit();
  }
  function single(id:string){
    setIds(old=>ranks.has(id)?old.filter(key=>key!==id):[...old,id]);
  }
  function branch(id:string,checked:boolean){
    setIds(toggleBranch(tree,ids,id));
    const updated=new Set(branches);
    if(checked)updated.delete(id);else updated.add(id);
    setBranches(updated);
  }
  return <Frame {...frame} feedback="" title={preview?'快传预览':'选择白板节点'} back={back} dismiss={back}>
    <div className="lr-picker" hidden={preview}>
      <div className="lr-find">
        <Search size={15}/>
        <input type="search" aria-label="搜索白板节点" placeholder="搜索白板节点" value={query} onChange={e=>setQuery(e.target.value)}/>
        {query&&<button aria-label="清空搜索" onClick={()=>setQuery('')}><X size={15}/></button>}
      </div>
      <div className="lr-picker-guide">{search?'搜索会展开匹配的路径。整支包含未显示的子项。':'点文字选一条，点「整支」选中这条和全部下级。'}</div>
      <section className="lr-list lr-nodes" aria-label="可选节点">
        {!visible.length&&<div className="lr-empty">{search?'没有匹配的节点':'这块白板没有可快传的文字'}</div>}
        {visible.map(i=>{
          const row=tree.rows[i], rank=ranks.get(row.id), text=row.text.trim();
          const count=totals.selected[row.end]-totals.selected[i];
          const hasChildren=row.count>Number(!!text);
          const label=text.slice(0,26)||row.placeholder||'无文字节点';
          const open=!!search||!folded.has(row.id), full=count===row.count;
          return <div className={'lr-node-row'+(rank?' picked':'')} key={row.id} style={{paddingInlineStart:5+Math.min(8,row.depth)*13}}>
            {hasChildren?<button className="lr-disclosure" aria-expanded={open} disabled={!!search}
              aria-label={(open?'收起 ':'展开 ')+label} onClick={()=>{
                const next=new Set(folded);
                if(open)next.add(row.id);else next.delete(row.id);
                setFolded(next);
              }}>{open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}</button>:<span className="lr-spacer"/>}
            {text?<button className="lr-one" aria-pressed={!!rank} aria-label={'选择 '+label} onClick={()=>single(row.id)} title={text.length>60?text.slice(0,180):undefined}>
              <span className="lr-rank">{rank}</span><span>{text}</span>
            </button>:<span className="lr-no-text">{label}</span>}
            {hasChildren&&<button role="checkbox" aria-checked={full?true:count?'mixed':false}
              aria-label={(full?'取消整支 ':'选择整支 ')+label} title={'整支共 '+row.count+' 个文字节点'}
              className="lr-branch" onClick={()=>branch(row.id,full)}>
              <span>{full?<Check size={12}/>:count?<Minus size={12}/>:null}</span>整支 {count&&!full?count+'/':''}{row.count}
            </button>}
          </div>;
        })}
      </section>
      <div className="lr-selected">
        <strong role="status">已选 {ids.length}</strong>
        {ids.length>0&&<button onClick={()=>{setBranches(new Set());setIds([])}}>清空</button>}
        <span className="lr-space"/>
        <button onClick={exit}>取消</button>
        <button className="lr-primary" disabled={!ids.length} onClick={()=>setPreview(true)}>预览</button>
      </div>
    </div>
    {packet&&<div className="lr-mask">
      <div className="lr-sheet lr-review">
        <div className="lr-review-info">{ids.length} 个文字节点{packet.batch?.outline?' · 保留层级':''} · 仅发送文字</div>
        {packet.batch?<pre>{packet.text}</pre>:<p role="alert">{packet.problem}</p>}
        {attempted&&error&&<p role="alert">{error}</p>}
        <div className="lr-confirm">
          <button onClick={back} disabled={busy}>返回调整</button>
          <button className="lr-primary" disabled={busy||!packet.batch} onClick={async()=>{
            setAttempted(true);
            if(packet.batch&&await send(packet.batch))exit();
          }}><Send size={15}/>{busy?'发送中…':'发送到其他设备'}</button>
        </div>
      </div>
    </div>}
  </Frame>;
}
