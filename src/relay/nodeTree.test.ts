import {describe,expect,it} from 'vitest';
import {parseDocumentOutline} from '../documents/structure';
import {graphTree,sectionTree,selectionBatch,selectNodes,toggleBranch} from './nodeTree';
import {organize,parseOutline} from './protocol';

const node=(id:string,title=id)=>({id,title});
const edge=(from:string,to:string,directed=true)=>({from,to,directed});
const example=graphTree([
  node('trip','出行'),node('packing','物品'),node('route','路线'),node('train','高铁\n上午'),
  node('private','未选'),node('sea','海边'),node('fish','🐟'),
], [edge('route','train'),edge('trip','route'),edge('trip','packing'),edge('train','private'),edge('sea','fish')]);

describe('Mac relay board selection',()=>{
  it('uses board order, not edge order or visibility, and emits overlapping branches once',()=>{
    const ids=selectNodes(example,{ids:['fish','route','sea','trip','train','fish'],whole:true});
    expect(ids).toEqual(['sea','fish','trip','packing','route','train','private']);
    expect(toggleBranch(example,ids,'trip')).toEqual(['sea','fish']);
    expect(toggleBranch(example,['route','sea','packing'],'trip')).toEqual(['trip','packing','route','train','private','sea']);
    expect(example.rows[0].count).toBe(5);
  });

  it('keeps separate branch order and compacts gaps to the closest selected ancestor',()=>{
    const ids=selectNodes(example,{ids:['sea','trip','train','packing'],whole:false});
    const batch=selectionBatch(example,ids);
    expect(batch.parts).toEqual(['1. 海边\n\n2. 出行\n\n  2.1 高铁\n    上午\n\n  2.2 物品']);
    expect(batch.outline?.rows).toEqual([[0,1],[0,1],[1,2],[1,1]]);
    expect(selectionBatch(example,['train'])).toEqual({parts:['高铁\n上午']});
    expect(organize(selectionBatch(example,['packing','route']).parts)).toBe('第一点：物品\n\n第二点：路线');
    expect(selectionBatch(example,['train','route','fish','trip']).parts).toEqual(['1. 出行\n\n  1.1 路线\n\n    1.1.1 高铁\n      上午\n\n2. 🐟']);
  });

  it('matches DeviceProjection for multiple, parallel, missing, undirected and cyclic incoming edges',()=>{
    const tree=graphTree(['a','b','c','d','e','f','g','h','i','j','k'].map(id=>node(id)),[
      edge('a','b'),edge('c','b'),edge('b','d'),edge('a','e',false),edge('a','f'),edge('a','f'),
      edge('g','h'),edge('h','g'),edge('g','i'),edge('i','j'),edge('k','k'),edge('missing','a'),
    ]);
    expect(tree.rows.filter(n=>n.parent).map(n=>[n.id,n.parent])).toEqual([['d','b']]);
    expect(selectNodes(tree,{ids:['a','g','j'],whole:true})).toEqual(['a','g','j']);
    const mixed=graphTree([node('loop'),node('free')],[edge('loop','loop')]);
    expect(mixed.rows.map(r=>r.id)).toEqual(['loop','free']);
  });

  it('keeps an image-only branch selectable but excludes files, references and unnamed nodes from text',()=>{
    const photo={...node('image',''),docs:[{path:'private.png'}],summary:'secret',flow:{nodeIds:['x']}};
    const tree=graphTree([photo,node('a'),node('b'),node('x')],[edge('image','a'),edge('image','b'),edge('image','x',false)]);
    const ids=selectNodes(tree,{ids:['image'],whole:true});
    expect(ids).toEqual(['a','b']);
    expect(tree.rows[0].count).toBe(2);
    expect(selectionBatch(tree,ids,true)).toEqual({parts:['1. a\n\n2. b'],outline:{v:1,rows:[[0,1],[0,1]]}});
    expect(selectNodes(tree,{ids:['image'],whole:false})).toEqual([]);
  });

  it('uses only each Markdown section body, including fenced headings, never the file name',()=>{
    const source='# 父\n正文\n\n## 中间\n未选\n\n#### 子\n子正文\n```\n# 样例\n```\n\n# 其他';
    const tree=sectionTree(source,parseDocumentOutline(source).sections);
    const [,parent,middle,child]=tree.rows;
    expect(parent.text).toBe('# 父\n正文');
    expect(selectNodes(tree,{ids:[parent.id],whole:true})).toEqual([parent.id,middle.id,child.id]);
    expect(selectionBatch(tree,[parent.id,child.id]).parts[0]).toBe('1. # 父\n  正文\n\n  1.1 #### 子\n    子正文\n    ```\n    # 样例\n    ```');
  });

  it('keeps checklist text, spaces and completion without image data',()=>{
    const tree=graphTree([node('a'),{...node('list','今天'),checklist:{headers:['事项'],widths:[150],rows:[
      {id:'1',done:true,cells:[{text:'准备\n\n  装车\n',image:'secret'}]},
      {id:'2',done:false,cells:[{text:'读书'}]},
    ]}}],[edge('a','list')]);
    const batch=selectionBatch(tree,['a','list']);
    expect(batch.outline?.rows).toEqual([[0,1],[1,6]]);
    expect(parseOutline(batch.parts,batch.outline)?.[1].text).toBe('今天\n- [x] 准备\n\n  装车\n\n- [ ] 读书');
    expect(batch.parts[0]).not.toContain('secret');
  });

  it('sends large branches as one part and handles deep trees iteratively',()=>{
    const nodes=Array.from({length:121},(_,i)=>node(String(i)));
    const tree=graphTree(nodes,nodes.slice(1).map(n=>edge('0',n.id)));
    const ids=selectNodes(tree,{ids:['0'],whole:true});
    const batch=selectionBatch(tree,ids);
    expect(batch.parts.length).toBe(1);
    expect(parseOutline(batch.parts,batch.outline)).toHaveLength(121);
    expect(batch.parts[0].endsWith('  1.120 120')).toBe(true);
    const deep=Array.from({length:12000},(_,i)=>node(String(i)));
    const chain=graphTree(deep,deep.slice(1).map((n,i)=>edge(String(i),n.id)));
    expect(chain.rows[0].count).toBe(12000);
    expect(selectionBatch(chain,['0','11999']).parts[0]).toBe('1. 0\n\n  1.1 11999');
    expect(()=>selectionBatch(chain,deep.map(n=>n.id))).toThrow(/24 KiB/);
  });
});
