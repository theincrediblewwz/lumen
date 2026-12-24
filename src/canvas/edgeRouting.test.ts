import {expect,it} from 'vitest';
import {routeBoardEdges,edgeLabelLines,layoutEdgeLayer} from './edgeRouting';
import {computeTreeLayout} from './autoLayout';
it('places opposing captions in the gaps of a vertical column at any detail scale', () => {
  const boxes = new Map(['a','b','c'].map((id,i) => [id,{x:120,y:i*200,w:260,h:90}]));
  const edges = [
    {id:'ac',from:'a',to:'c',label:'跨节点的关系'},
    {id:'ca',from:'c',to:'a',label:'反向联系'},
    {id:'ab',from:'a',to:'b',label:'相邻关系'},
  ];
  const routes = routeBoardEdges(boxes,edges);
  const down = routes.get('ac')!, up = routes.get('ca')!, adjacent = routes.get('ab')!;
  expect(down.labelPoint.y).toBeGreaterThan(290);
  expect(up.labelPoint.y).toBeLessThan(200);
  expect(up.labelPoint.y - adjacent.labelPoint.y).toBeGreaterThan(24);
  expect(down.labelPoint.x).toBe(down.mid.x);
  expect(up.labelPoint.x).toBe(up.mid.x);
  for (const zoom of [0.65, 1.5]) {
    const layer = layoutEdgeLayer(boxes, edges, zoom);
    expect(layer[0].geo.labelPoint.y / zoom).toBeCloseTo(down.labelPoint.y);
    expect(layer[1].geo.labelPoint.y / zoom).toBeCloseTo(up.labelPoint.y);
  }
});
it('keeps default arrows straight and reserves caption space around intervening cards',()=>{
 const boxes=new Map([['a',{x:0,y:300,w:200,h:100}],['b',{x:300,y:300,w:200,h:160}],['c',{x:600,y:300,w:200,h:100}]]);
 const edges=[{id:'ac',from:'a',to:'c',label:'跨节点的关系'},{id:'ca',from:'c',to:'a',label:'相反关系'},{id:'ab',from:'a',to:'b',label:'相邻关系'}],routes=routeBoardEdges(boxes,edges);
 expect(routes.get('ac')!.labelPoint.y).toBeLessThan(280);expect(routes.get('ca')!.labelPoint.y).toBeLessThan(280);expect(routes.get('ac')!.labelPoint.y).not.toBe(routes.get('ca')!.labelPoint.y);
 expect(routes.get('ab')!.start.x).toBe(200);expect(routes.get('ab')!.end.x).toBe(300);
 for (const edge of routes.values()) expect(edge.d).toMatch(/^M [\d.-]+ [\d.-]+ L [\d.-]+ [\d.-]+$/);
});
it('keeps every label character and preserves explicitly placed bends',()=>{
 const label='关系文字'.repeat(30);expect(edgeLabelLines(label).join('')).toBe(label);
 const boxes=new Map([['a',{x:0,y:150,w:100,h:50}],['b',{x:250,y:150,w:100,h:50}]]),route={kind:'bent' as const,control:{x:220,y:40}};
 const geo=routeBoardEdges(boxes,[{id:'x',from:'a',to:'b',label,route}],.5).get('x')!;expect(geo.mid).toEqual(route.control);expect(geo.d).toContain(' Q ');
});
it('iteratively lays out twenty thousand levels without a call-stack cap',()=>{const nodes=Array.from({length:20000},(_,i)=>({id:'n'+i,w:200})),edges=nodes.slice(1).map((n,i)=>({from:'n'+i,to:n.id,directed:true}));const result=computeTreeLayout(nodes,edges);expect(result.size).toBe(20000);expect(result.get('n19999')!.y).toBeGreaterThan(result.get('n0')!.y);});
it('reserves relationship channels and leaves a larger gap between independent trees, including wide parents',()=>{const nodes=[{id:'r',w:700},{id:'a',w:200},{id:'b',w:200},{id:'other',w:700}],edges=[{from:'r',to:'a',directed:true},{from:'r',to:'b',directed:true},{from:'a',to:'b',directed:true,label:'关系'}];const p=computeTreeLayout(nodes,edges);expect(p.get('other')!.x-(p.get('r')!.x+700)).toBeGreaterThanOrEqual(240);expect(p.get('a')!.y-p.get('r')!.y).toBeGreaterThan(200);});
