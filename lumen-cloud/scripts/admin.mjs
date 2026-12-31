import { access, hex, pairing } from '../../src/relay/protocol.ts';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { platform } from 'node:os';
import { ownerFile } from './owner.mjs';

process.umask(0o077);
const file='.private/config.json';
const [action,endpoint] = process.argv.slice(2);
const config=existsSync(file)?JSON.parse(readFileSync(file)):{db:process.env.DB_ID,name:process.env.INBOX_NAME};
const {db,name}=config;
if(!db||!name||!/^[a-z0-9-]+$/.test(name)||!/^[a-f0-9-]{36}$/.test(db))throw Error('Set DB_ID and INBOX_NAME');
const path=ownerFile(db);
if(action==='setup'&&!existsSync(path)){
  if(config.digest) throw Error('Owner key missing. Restore the original instead of overwriting an existing inbox.');
  mkdirSync('.private',{recursive:true,mode:0o700});
  mkdirSync(new URL('.',path),{recursive:true,mode:0o700});
  writeFileSync(path,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600});
}
const key=readFileSync(path,'utf8');
if(!/^[\w-]{43}$/.test(key))throw Error('Invalid owner key');
const token=await access(key);
const digest=await hex(token);
if(config.digest && digest!==config.digest)throw Error('Unmatched owner key');
if (action==='setup') {
  writeFileSync(file,JSON.stringify({db,name,digest}));
} else if(action==='schema') {
  const sql=['0001_inbox','0002_short_pair'].map(name=>readFileSync('migrations/'+name+'.sql','utf8')).join('\n');
  // Never reset an installed database.
  const args=['d1','query',db,'--sql',sql];
  if(endpoint==='local') args.splice(1,4,'migrations','apply',db,'--local');
  else if(endpoint!=='remote') throw Error('Select local or remote');
  const r=spawnSync('cf',args,{stdio:'inherit'});
  process.exitCode=r.status??1;
} else if(action==='connect'||action==='mac') {
  const url=new URL(endpoint);
  if(url.origin!==endpoint || !(url.protocol==='https:' && url.hostname.startsWith(name+'.') && url.hostname.endsWith('.workers.dev') || url.origin==='http://127.0.0.1:5173')) throw Error('Unexpected deployment URL');
  const {code,proof,box}=await pairing(key);
  const res=await fetch(url.origin+'/api/pair',{method:'POST',redirect:'error',headers:{authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({proof,box})});
  if(!res.ok) throw Error('Pairing failed: '+res.status);
  const link=url.origin+'/#pair='+code;
  if(platform()==='darwin') {
    const args=action==='mac'?['-n','--env','LUMEN_RELAY_PAIR='+code,'/Applications/Lumen.app']:[link];
    if(spawnSync('/usr/bin/open',args).status!==0) throw Error('Could not open browser');
  } else if(process.stdout.isTTY) console.log(link);
  else throw Error('Use an interactive terminal');
} else throw Error('Expected setup, schema or connect');
