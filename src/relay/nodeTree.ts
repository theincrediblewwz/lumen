import type {BoardEdge, BoardNode} from '../api';
import type {Section} from '../documents/structure';
import {nodeRelayText} from './nodeText';
import {outlineBatch, type Batch, type OutlineLine} from './protocol';

export type NodeRequest = {ids:string[]; whole:boolean};
type Input = {id:string; parent?:string; text:string; placeholder?:string};
export type NodeRow = Input & {depth:number; end:number; count:number};
export type NodeTree = {rows:NodeRow[]; byId:Map<string,number>; count:number};

// A branch is a contiguous preorder range [index, end), including empty
// structural nodes. Never derive it from canvas visibility or search results.
function forest(items:Input[]):NodeTree {
  const children=new Map<string,Input[]>(), stack:Input[]=[];
  for(const item of items){
    if(item.parent===undefined)stack.push(item);
    else {
      const group=children.get(item.parent)??[];
      group.push(item);
      children.set(item.parent,group);
    }
  }
  stack.reverse();
  const rows:NodeRow[]=[], byId=new Map<string,number>();
  let count=0;
  function append(item:Input,depth:number) {
    byId.set(item.id, rows.length);
    const hasText=item.text.trim()?1:0;
    count+=hasText;
    rows.push({...item, depth, count:hasText, end:rows.length+1});
  }
  while(stack.length){
    const item=stack.pop()!;
    append(item,item.parent===undefined?0:rows[byId.get(item.parent)!].depth+1);
    const group=children.get(item.id);
    if(group)for(let i=group.length-1;i>=0;i--)stack.push(group[i]);
  }
  for(let i=rows.length-1;i>=0;i--){
    const row=rows[i];
    if(row.parent===undefined)continue;
    const parent=rows[byId.get(row.parent)!];
    parent.count+=row.count;
    parent.end=Math.max(parent.end,row.end);
  }
  return {rows,byId,count};
}

export function graphTree(nodes:Pick<BoardNode,'id'|'title'|'checklist'>[],edges:Pick<BoardEdge,'from'|'to'|'directed'>[]) {
  const ids=new Set(nodes.map(n=>n.id));
  const parents=new Map<string,string|undefined>();
  for(const {from,to,directed} of edges){
    if(!directed||!ids.has(from)||!ids.has(to))continue;
    // Even parallel arrows count as multiple incoming edges.
    parents.set(to,parents.has(to)?undefined:from);
  }
  // As in DeviceProjection, a chain reaching a cycle makes the node
  // independent too. Memoize whole chains before building children so
  // those nodes retain their original board position among other roots.
  const resolved=new Map<string,boolean>();
  for(const id of ids){
    if(resolved.has(id))continue;
    const path=new Set<string>();
    let cursor:string|undefined=id;
    while(cursor!==undefined&&!resolved.has(cursor)&&!path.has(cursor)){
      path.add(cursor);
      cursor=parents.get(cursor);
    }
    const valid=cursor===undefined||resolved.get(cursor)===true;
    for(const item of path)resolved.set(item,valid);
  }
  return forest(nodes.map(n=>({id:n.id,parent:resolved.get(n.id)?parents.get(n.id):undefined,text:nodeRelayText(n)})));
}

export function sectionTree(source:string,sections:Section[]) {
  return forest(sections.map(({id,parent,start,bodyEnd})=>({
    id,parent,text:source.slice(start,bodyEnd).trimEnd(),placeholder:parent===undefined?'整篇文档':undefined,
  })));
}

// Resolve overlapping requests once, retaining the earliest selection position
// of each branch. All descendants inside that branch follow board order.
export function selectNodes(tree:NodeTree,{ids,whole}:NodeRequest):string[] {
  const unique=[...new Set(ids)].filter(id=>tree.byId.has(id));
  if(!whole)return unique.filter(id=>tree.rows[tree.byId.get(id)!].text.trim());
  const roots=new Set(unique), owners=new Map<string,string>(), groups=new Map<string,string[]>();
  let end=0, owner='';
  tree.rows.forEach((row,i)=>{
    if(i>=end){
      if(!roots.has(row.id))return;
      end=row.end;
      owner=row.id;
      groups.set(owner,[]);
    }
    if(roots.has(row.id))owners.set(row.id,owner);
    if(row.text.trim())groups.get(owner)!.push(row.id);
  });
  return [...new Set(unique.map(id=>owners.get(id)!))].flatMap(id=>groups.get(id)!);
}

export function toggleBranch(tree:NodeTree,selected:string[],id:string) {
  const branch=selectNodes(tree,{ids:[id],whole:true});
  const members=new Set(branch), rest=selected.filter(key=>!members.has(key));
  if(selected.length-rest.length===members.size)return rest;
  const at=selected.findIndex(key=>members.has(key));
  if(at<0)return selected.concat(branch);
  return rest.slice(0,at).concat(branch,rest.slice(at));
}

// Walk in board order to find the nearest selected ancestor, then emit
// sibling groups in the order in which the user first picked their members.
export function selectionBatch(tree:NodeTree,ids:string[],whole=false):Batch {
  type Group = OutlineLine & {order:number; children:Group[]};
  const ranks=new Map(ids.map((id,i)=>[id,i]));
  const roots:Group[]=[], path:(Group|undefined)[]=[], groups:Group[]=[];
  for(const row of tree.rows){
    path.length=row.depth;
    const parent=path[row.depth-1];
    const order=ranks.get(row.id);
    if(order===undefined||!row.text.trim()){
      path.push(parent);
      continue;
    }
    const group:Group={order,text:row.text,depth:parent?parent.depth+1:0,children:[]};
    (parent?.children??roots).push(group);
    path.push(group);
    groups.push(group);
  }
  for(let i=groups.length-1;i>=0;i--){
    const g=groups[i];
    for(const child of g.children)g.order=Math.min(g.order,child.order);
  }
  const reversePick=(a:Group,b:Group)=>b.order-a.order;
  const stack=roots.sort(reversePick), lines:OutlineLine[]=[];
  while(stack.length){
    const g=stack.pop()!;
    lines.push({depth:g.depth,text:g.text});
    for(const child of g.children.sort(reversePick))stack.push(child);
  }
  // Plain transfers keep v1 numbering. Tree transfers have one part even
  // when the selection contains more nodes than the legacy part limit.
  if(lines.length>1&&(whole||lines.length>50||lines.some(n=>n.depth>0)))return outlineBatch(lines);
  return {parts:lines.map(n=>n.text)};
}
