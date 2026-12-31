// Kept free of DOM and platform dependencies so the browser, Tauri and
// provisioning CLI share exactly the same wire format.
const encoder = new TextEncoder();
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const bytes = (s:string) => encoder.encode(s);
export const encode = (a:Uint8Array) => btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '');
const decode = (s:string) => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
const hash = async(s:string) => new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(s)));
export const hex = async(s:string) => Array.from(await hash(s),x=>x.toString(16).padStart(2,'0')).join('');
export const access = (seed:string) => hex('lumen-auth-v1:'+seed);
const importKey = async(purpose:string, key:string) =>
  crypto.subtle.importKey('raw',await hash('lumen-'+purpose+'-v1:'+key),'AES-GCM',false,['encrypt','decrypt']);

async function seal(key:CryptoKey,ad:string,text:string) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(ad)},key,bytes(text));
  return encode(new Uint8Array([...iv,...new Uint8Array(data)]));
}
async function open(key:CryptoKey,ad:string,box:string) {
  const raw=decode(box);
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12),additionalData:bytes(ad)},key,raw.slice(12));
  return new TextDecoder('utf-8',{fatal:true}).decode(data);
}

export function normalizeCode(value:string) {
  const code=value.toUpperCase().replace(/[\s-]/g,'');
  if (code.length!==20 || [...code].some(c=>!alphabet.includes(c))) throw Error('请输入完整的 20 位连接码');
  return code;
}
export const claimProof = (code:string) => hex('lumen-claim-v1:'+normalizeCode(code));
export async function pairing(seed:string) {
  const code=Array.from(crypto.getRandomValues(new Uint8Array(20)),x=>alphabet[x&31]).join('');
  const proof=await claimProof(code);
  const box=await seal(await importKey('pair',code),proof,seed);
  return {code,proof,box};
}
export async function unlock(code:string,box:string) {
  const seed=await open(await importKey('pair',normalizeCode(code)),await claimProof(code),box);
  if(!/^[\w-]{43}$/.test(seed)) throw Error('连接码无效');
  return seed;
}

export interface Parcel {id:string;body:string}
export interface Row extends Parcel {seq:number;created:number;copied:number}
export interface Note extends Row {from:string;parts:string[];text:string}
const digits='零一二三四五六七八九';
function number(i:number) {
  if (i<10) return digits[i];
  return (i<20?'':digits[Math.floor(i/10)])+'十'+(i%10?digits[i%10]:'');
}
export function organize(parts:string[]) {
  if (!parts.length || parts.length>50 || parts.some(x=>typeof x!=='string'||!x.trim())) throw Error('每次可发送 1 到 50 段非空文字');
  return parts.length===1 ? parts[0] : parts.map((part,i)=>'第'+number(i+1)+'点：'+part).join('\n\n');
}
export async function parcel(seed:string,from:string,parts:string[]):Promise<Parcel> {
  organize(parts);
  const plain=JSON.stringify({v:1,from,parts});
  if (bytes(plain).length>24576) throw Error('这组文字超过 24 KB，请分批发送');
  const id=crypto.randomUUID();
  return {id,body:await seal(await importKey('note',seed),'note:'+id,plain)};
}
export async function readRows(seed:string,rows:Row[],cache:Note[]=[]):Promise<Note[]> {
  const key=await importKey('note',seed);
  const known=new Map(cache.map(n=>[n.id,n]));
  return Promise.all(rows.map(async row=>{
    const cached=known.get(row.id);
    if (cached && cached.body===row.body) return {...cached,...row};
    const data=JSON.parse(await open(key,'note:'+row.id,row.body));
    if(data.v!==1 || typeof data.from!=='string' || !Array.isArray(data.parts)) throw Error('无法识别的快传格式');
    return {...row,from:data.from,parts:data.parts,text:organize(data.parts)};
  }));
}
