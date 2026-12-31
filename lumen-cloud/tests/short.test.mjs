import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {access,checkDigits,grantCode,hex,pairing,pinHash,requestKey,shortPin,unlock} from '../../src/relay/protocol.ts';

test('only the requesting private key can redeem an approved invitation',async()=>{
  const a=await requestKey(),b=await requestKey();
  const {code}=await pairing(randomBytes(32).toString('base64url'));
  const box=await grantCode(a.publicKey,code);
  assert.equal(await a.open(box),code);
  await assert.rejects(b.open(box));
  assert.equal(await checkDigits(a.publicKey),a.check);
  assert.match(a.check,/^\d{4}$/);
  assert.match(shortPin(),/^\d{6}$/);
});

test('short requests require approval, serialize competing clients and expire without affecting the inbox',async t=>{
  const seed=randomBytes(32).toString('base64url');
  const token=await access(seed);
  const server=new Miniflare(convertV4MiniflareOptions({
    host:'127.0.0.1',port:0,modules:true,compatibilityDate:'2026-12-17',
    scriptPath:fileURLToPath(new URL('../api/worker.js',import.meta.url)),
    d1Databases:['DB'],bindings:{AUTH_DIGEST:await hex(token)},
  }));
  t.after(()=>server.dispose());
  const db=await server.getD1Database('DB');
  const sql=name=>readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8')
    .replace(/\n(?=  |\))/g,' ').replace(/;\nEND/g,'; END');
  await db.exec(sql('0001_inbox'));
  await db.exec("INSERT INTO notes(id,body,created) VALUES('existing','unchanged',1)");
  await db.exec(sql('0002_short_pair'));
  await db.exec(sql('0002_short_pair'));
  const call=async(path,data,authorized=false)=>server.dispatchFetch('http://localhost/api/'+path,{
    method:'POST',headers:{'Content-Type':'application/json',...(authorized?{Authorization:'Bearer '+token}:{})},
    body:JSON.stringify(data),
  });
  const pin=await pinHash('009812');
  const issue=async()=>{
    const {proof,box,code}=await pairing(seed);
    assert.equal((await call('pair',{proof,box,pinHash:pin},true)).status,200);
    return {proof,code};
  };
  const a=await requestKey(),b=await requestKey();
  const ask=(key,hash=pin)=>call('request',{pinHash:hash,publicKey:key.publicKey,client:'windows'});
  const wait=key=>call('wait',{publicKey:key.publicKey});
  const review=proof=>call('review',{proof},true);
  const gate=await issue();
  assert.equal((await call('review',{proof:gate.proof})).status,401);
  assert.equal((await review(gate.proof)).status,204);
  assert.equal((await call('claim',{proof:pin})).status,404);
  for(let i=0;i<5;i++)assert.equal((await ask(a,await pinHash('333333'))).status,404);
  assert.equal((await ask(a)).status,404);
  assert.equal((await review(gate.proof)).status,429);
  const {proof,code}=await issue();
  const two=await Promise.all([ask(a),ask(b)]);
  assert.deepEqual(two.map(r=>r.status).sort(),[200,404]);
  const [first,other]=two[0].ok?[a,b]:[b,a];
  assert.equal((await wait(first)).status,204);
  assert.equal((await wait(other)).status,404);
  const found=await (await review(proof)).json();
  assert.equal(found.publicKey,first.publicKey);
  const grant={proof,publicKey:first.publicKey,sealed:await grantCode(first.publicKey,code)};
  assert.equal((await call('approve',grant)).status,401);
  assert.equal((await call('approve',{...grant,publicKey:other.publicKey},true)).status,404);
  assert.equal((await call('approve',grant,true)).status,200);
  assert.equal((await call('approve',grant,true)).status,404);
  assert.equal(await first.open((await (await wait(first)).json()).sealed),code);
  const response=await call('claim',{proof});
  assert.equal(await unlock(code,(await response.json()).box),seed);
  assert.equal((await wait(first)).status,404);
  assert.equal((await call('claim',{proof})).status,404);
  const cancel=await issue();
  assert.equal((await ask(a)).status,200);
  assert.equal((await call('cancel',{proof:cancel.proof},true)).status,204);
  assert.equal((await wait(a)).status,404);
  const old=await issue();
  await ask(a);const fresh=await issue();
  assert.equal((await wait(a)).status,404);
  assert.equal((await call('approve',{...grant,proof:old.proof},true)).status,404);
  await db.exec('UPDATE pair SET expires=1');
  assert.equal((await ask(b)).status,404);
  assert.equal((await review(fresh.proof)).status,404);
  assert.equal((await call('claim',{proof:fresh.proof})).status,404);
  assert.equal(await db.prepare("SELECT body FROM notes WHERE id='existing'").first('body'),'unchanged');
});
