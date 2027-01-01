import {describe,expect,it} from 'vitest';
import {bytes,encode,noteBatch,organize,outlineBatch,parcel,parseOutline,readRows,serializeBatch} from './protocol';

const seed=encode(crypto.getRandomValues(new Uint8Array(32)));
const text='1. 出行\n\n  1.1 路线\n\n    1.1.1 高铁\n      上午\n\n  1.2 物品';
const rows=[[0,1],[1,1],[2,2],[1,1]];
const outline={v:1,rows};
const sample={v:1,from:'device',parts:[text],outline};

// Produce a synthetic peer frame independently of the Mac encoder. This also
// lets us exercise malformed optional metadata inside an authenticated note.
async function peer(body:unknown,seq=1){
  const id=crypto.randomUUID();
  const key=await crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',bytes('lumen-note-v1:'+seed)),'AES-GCM',false,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes('note:'+id)},key,bytes(JSON.stringify(body)));
  return {id,body:encode(new Uint8Array([...iv,...new Uint8Array(sealed)])),seq,created:10,copied:0};
}

describe('relay v1 outline compatibility',()=>{
  it('matches the specified wire example, without any local identifiers',()=>{
    const batch=outlineBatch([
      {depth:0,text:'出行'},{depth:1,text:'路线'},{depth:2,text:'高铁\n上午'},{depth:1,text:'物品'},
    ]);
    const extra={...batch,boardId:'private',nodeId:'private',outline:{...batch.outline!,title:'private'}};
    expect(serializeBatch('device',extra)).toBe(JSON.stringify(sample));
    expect(serializeBatch('original',{parts:['单条']})).toBe('{"v":1,"from":"original","parts":["单条"]}');
  });

  it('counts LF literally and retains spaces, blank and trailing lines, emoji and numbering across roots',()=>{
    const lines=[
      {depth:0,text:' \n 出行 🚄\n\n  行李\n\n'},{depth:1,text:'子\n  1. 示例\n'},{depth:2,text:'人👩🏽‍💻'},
      {depth:1,text:'换行\r\n\r\n'},{depth:0,text:'原文\n'},{depth:1,text:'\n最后  '},
    ];
    const batch=outlineBatch(lines);
    expect(batch.outline?.rows).toEqual([[0,6],[1,3],[2,1],[1,3],[0,2],[1,2]]);
    const entries=parseOutline(batch.parts,batch.outline)!;
    expect(entries.map(({depth,text})=>({depth,text}))).toEqual(lines);
    expect(entries.map(e=>e.number)).toEqual(['1.','1.1','1.1.1','1.2','2.','2.1']);
    expect(outlineBatch(entries)).toEqual(batch);
  });

  it('decrypts old and indexed notes together, preserves valid outlines on retry and never numbers a tree twice',async()=>{
    const packets=await Promise.all([peer(sample,3),peer({v:1,from:'old',parts:['一','二']},2),peer({v:1,from:'old',parts:['三']})]);
    const notes=await readRows(seed,packets);
    expect(notes.map(n=>n.text)).toEqual([text,'第一点：一\n\n第二点：二','三']);
    expect(notes[0].entries?.[2]).toEqual({depth:2,text:'高铁\n上午',number:'1.1.1'});
    expect(organize(noteBatch(notes).parts)).toBe(text+'\n\n第一点：一\n\n第二点：二\n\n三');
    expect(organize(noteBatch([notes[2],notes[2]]).parts)).toBe('第一点：三\n\n第二点：三');
    const cached=await readRows(seed,packets.map(p=>({...p,copied:1})),notes);
    expect(cached[0].outline).toEqual(outline);
    for(const note of cached){
      const batch=noteBatch([note]);
      const packet=await parcel(seed,'my-device',batch.parts,batch.outline);
      const [again]=await readRows(seed,[{...packet,seq:4,copied:0,created:3}]);
      expect(again.from).toEqual('my-device');
      expect(again.parts).toEqual(note.parts);
      expect(again.outline).toEqual(note.outline);
      expect(again.text).toEqual(note.text);
    }
  });

  it('ignores unknown, partial, excessive, inconsistent or invalid indices without dropping a batch',async()=>{
    const invalid:unknown[]=[undefined,null,'v1',{}, {v:2,rows}, {v:'1',rows},{v:1,rows:null},
      ...[[],[[1,1]],[[0,1],[2,1]],[[0,0]],[[0,1,2]],[[0,1],...rows],[[0,1]],rows.slice(0,3),[...rows,[0,1]],
        [[0,1],[1,1],[2,1],[1,1]],[[0,1],[1,1],[2,3],[1,1]],
        [null],['01'],[[]],[[-1,1]],[[0,1.5]],[[0,1e100]],[[0,'1']],[[0,1],[1e9,1]],
      ].map(rows=>({v:1,rows}))];
    const faulty=invalid.map(outline=>({...sample,outline}));
    const badText=['1 出行',' 1. 出行','1.出行','2. 出行'].map(v=>text.replace('1. 出行',v)).concat([
      text.replace('1.1 路线','1.1. 路线'),text.replace('\n\n','\n'),text.replace('\n\n','\n \n'),
      text.replace('      上午','     上午'),text.replace('1.2','1.3'),text+'\n',text+'\n\n未索引',
    ]);
    const peers=[...faulty,...badText.map(t=>({...sample,parts:[t]})),{...sample,parts:[text,'额外']}];
    const notes=await readRows(seed,await Promise.all(peers.map((body,i)=>peer(body,i))));
    notes.forEach((note,i)=>{
      expect(note.outline).toBeUndefined();
      expect(note.entries).toBeUndefined();
      expect(note.text).toBe(organize(peers[i].parts));
    });
  });

  it('accepts exactly 24576 UTF-8 JSON bytes and rejects one extra byte including escapes and index',async()=>{
    const base=outlineBatch([{depth:0,text:'中🚄\n"\\'}]);
    const space=24576-bytes(serializeBatch('dev',base)).length;
    const parts=[base.parts[0]+'x'.repeat(space)];
    expect(bytes(serializeBatch('dev',{parts,outline:base.outline}))).toHaveLength(24576);
    const packet=await parcel(seed,'dev',parts,base.outline);
    expect((await readRows(seed,[{...packet,seq:1,copied:0,created:0}]))[0].text).toBe(parts[0]);
    await expect(parcel(seed,'dev',[parts[0]+'x'],base.outline)).rejects.toThrow(/缩小选择/);
    await expect(parcel(seed,'dev',['🚄'.repeat(6144)])).rejects.toThrow(/24 KiB/);
    await expect(parcel(seed,'dev',Array(51).fill('x'))).rejects.toThrow(/50/);
  });
});
