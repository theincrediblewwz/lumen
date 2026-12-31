import {describe, expect, it} from 'vitest';
import {nodeRelayText} from './nodeText';

describe('node quick transfer', () => {
  it('keeps title formatting and does not follow documents or comments', () => {
    const node = {title:' 第一段\n\n第二段 ', summary:'private', docs:[{path:'private'}]};
    expect(nodeRelayText(node)).toBe(node.title);
  });

  it('keeps checklist order, checked state and text without the images', () => {
    const text = nodeRelayText({title:'今天', checklist:{
      headers:['时间','事项'], widths:[80,220],
      rows:[
        {id:'a',done:false,cells:[{text:'9:30'},{text:'看书',image:'private'}]},
        {id:'b',done:true,cells:[{text:''},{text:'做笔记'}]},
        {id:'c',done:false,cells:[{text:'  '},{text:'',image:'private'}]},
      ],
    }});
    expect(text).toBe('今天\n- [ ] 9:30  看书\n- [x] 做笔记');
    expect(nodeRelayText({title:'  '})).toBe('');
  });
});
