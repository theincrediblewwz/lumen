import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {organize,parcel,readRows,pairing,unlock,claimProof} from '../../src/relay/protocol.ts';
const seed=randomBytes(32).toString('base64url');
test('numbering is by selection, not creation time',()=>{
  assert.equal(organize(['丙\n\n续','甲','乙']),'第一点：丙\n\n续\n\n第二点：甲\n\n第三点：乙');
  assert.equal(organize([' 保留 \n']),' 保留 \n');
  assert.match(organize(Array(50).fill('ABC')),/第十点：ABC[\s\S]+第十一点：ABC[\s\S]+第五十点：ABC$/);
  assert.throws(()=>organize(Array(51).fill('1')));
});
test('message content and id authenticated, sizes bounded',async()=>{
  const parts=['🐋','a\n\nb','第三条'];
  const p=await parcel(seed,'android',parts);
  assert.deepEqual((await readRows(seed,[p]))[0].parts,parts);
  await assert.rejects(readRows(seed,[{...p,id:crypto.randomUUID()}]));
  await assert.rejects(parcel(seed,'android',['超'.repeat(9000)]));
});
test('formatted pairing code survives keyboard, wrong key fails',async()=>{
  const p=await pairing(seed);
  assert.equal(await unlock(p.code.toLowerCase().match(/.{4}/g).join(' '),p.box),seed);
  assert.equal(await claimProof(p.code),p.proof);
  await assert.rejects(unlock((await pairing(seed)).code,p.box));
});
