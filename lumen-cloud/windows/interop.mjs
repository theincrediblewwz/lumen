// Exercise the actual Worker, D1 migrations and the native receiver with
// freshly generated test data. No deployment, .private files or OS clipboard.
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {access, hex, pairing, parcel, checkDigits, grantCode, pinHash} from '../../src/relay/protocol.ts';

const seed=randomBytes(32).toString('base64url');
const token=await access(seed);
const runtime=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,modules:true,compatibilityDate:'2026-12-17',
  scriptPath:fileURLToPath(new URL('../api/worker.js',import.meta.url)),
  d1Databases:['DB'],bindings:{AUTH_DIGEST:await hex(token)},
}));
try {
  const site=(await runtime.ready).origin;
  const db=await runtime.getD1Database('DB');
  const schema=['0001_inbox','0002_short_pair'].map(name=>readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8')).join('\n');
  // D1 exec expects one complete statement per line, including each trigger.
  await db.exec(schema.replace(/\n(?=  |\))/g,' ').replace(/;\nEND/g,'; END'));
  const {code,proof,box}=await pairing(seed);
  const post=async(path,data)=>{
    const r=await fetch(site+'/api/'+path,{method:'POST',body:JSON.stringify(data),
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}});
    assert.equal(r.status,200);
  };
  await post('pair',{proof,box});
  await post('notes',await parcel(seed,'mac',['old']));
  const packets=await Promise.all([['丙','甲\n\n保留这一段','乙'],[' A 🚀\n'],['B'],['C']].map(parts=>parcel(seed,'android',parts)));
  const child=spawn('go',['test','-count=1','-run','^TestWorker$','-v','.'],{
    cwd:fileURLToPath(new URL('.',import.meta.url)),stdio:'inherit',
    env:{...process.env,LUMEN_SYNTHETIC:JSON.stringify({site,code,packets})},
  });
  const [status]=await once(child,'exit');
  assert.equal(status,0);
  // Exercise the Go requester's temporary key against the exact WebCrypto
  // approval implementation used in the Mac webview and browser.
  const invite=await pairing(seed);
  const digits='009184';
  await post('pair',{proof:invite.proof,box:invite.box,pinHash:await pinHash(digits)});
  const win=spawn('go',['test','-count=1','-run','^TestShortLink$','-v','.'],{
    cwd:fileURLToPath(new URL('.',import.meta.url)),stdio:['ignore','pipe','inherit'],
    env:{...process.env,LUMEN_SYNTHETIC:JSON.stringify({site,digits})},
  });
  const complete=once(win,'exit');
  let output='';
  win.stdout.on('data',chunk=>output+=chunk);
  try{
    const until=Date.now()+30000;
    while(!output.includes('CHECK ') && win.exitCode===null && Date.now()<until)await new Promise(resolve=>setTimeout(resolve,100));
    const result=await fetch(site+'/api/review',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({proof:invite.proof})});
    assert.equal(result.status,200);
    const {client,publicKey}=await result.json();
    assert.equal(client,'windows');
    assert.ok(output.includes('CHECK '+await checkDigits(publicKey)));
    await post('approve',{proof:invite.proof,publicKey,sealed:await grantCode(publicKey,invite.code)});
    assert.equal((await complete)[0],0);
    console.log('Windows short-code request, visual check, approval and one-use claim passed');
  }finally{
    if(win.exitCode===null)win.kill();
  }
} finally {
  await runtime.dispose();
}
