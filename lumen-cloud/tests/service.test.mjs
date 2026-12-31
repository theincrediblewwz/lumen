import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {ownerFile} from '../scripts/owner.mjs';
import {access,pairing,parcel,readRows,unlock} from '../../src/relay/protocol.ts';
test('Workers D1: single-use pairing, authorization, idempotent send, mark, cleanup, no resurrection',
{skip:!process.env.RELAY_TEST},async()=>{
  const {db,name}=JSON.parse(fs.readFileSync('.private/config.json'));
  const key=fs.readFileSync(ownerFile(db),'utf8');
  const url=new URL(process.env.RELAY_TEST);
  assert.ok(url.origin==='http://127.0.0.1:5173' || url.protocol==='https:'&&url.host.startsWith(name+'.')&&url.hostname.endsWith('.workers.dev'));
  const token=await access(key);
  const api=async(path,data,bearer=token,headers={})=>fetch(url.origin+'/api/'+path,{
    method:data?'POST':'GET',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer,...headers},
    body:data?JSON.stringify(data):undefined});
  const ok=async(path,data)=>{const r=await api(path,data);assert.equal(r.status,200,path);return r.json()};
  assert.equal((await api('notes',null,'none')).status,401);
  const {code,proof,box}=await pairing(key);
  await ok('pair',{proof,box});
  const claim=()=>api('claim',{proof},'');
  const results=await Promise.all([claim(),claim()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,404]);
  assert.ok(await unlock(code,(await results.find(r=>r.ok).json()).box)===key);
  const p=await parcel(key,crypto.randomUUID(),['Synthetic B','Synthetic A\n\n🚀']);
  assert.equal((await api('notes',p,token,{Origin:url.origin})).status,403);
  assert.equal((await api('notes',p,token,{Origin:'https://other.invalid'})).status,403);
  const ids=[p.id];
  try{
    const receipts=await Promise.all([ok('notes',p),ok('notes',p)]);
    assert.equal(receipts[0].seq,receipts[1].seq);
    const {version,notes}=await ok('notes');
    const own=notes.filter(n=>n.id===p.id);
    assert.equal(own.length,1);
    assert.equal((await readRows(key,own))[0].text,'第一点：Synthetic B\n\n第二点：Synthetic A\n\n🚀');
    assert.equal((await api('notes?v='+version)).status,204);
    assert.equal((await ok('copied',{ids})).changed,1);
    assert.equal((await ok('copied',{ids})).changed,0);
  }finally{await ok('delete',{ids});}
  assert.equal((await api('notes',p)).status,410);
  assert.ok(!(await ok('notes')).notes.some(n=>ids.includes(n.id)));
});
