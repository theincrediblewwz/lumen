// One private inbox. The server never needs the text key, a board or a clipboard.
const MAX = 128;
const id = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const proof = /^[0-9a-f]{64}$/;
const encoded = /^[\w-]+$/;
const headers = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
const json = (value, status = 200) => Response.json(value, {status, headers});
const fail = (status) => json({error:status},status);
const empty = () => new Response(null,{status:204,headers});
const valid = (re,value) => typeof value === 'string' && re.test(value);

async function authorized(request, expected) {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token || !valid(proof,expected)) return false;
  const actual = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const wanted = Uint8Array.from(expected.match(/../g), x => parseInt(x,16));
  return crypto.subtle.timingSafeEqual(actual,wanted);
}

async function route(request,env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return fail(403);
  if (!['/api/claim','/api/request','/api/wait'].includes(path) && !await authorized(request,env.AUTH_DIGEST)) return fail(401);
  const db = env.DB;
  if (request.method === 'GET' && path === '/api/notes') {
    const version = await db.prepare('SELECT version FROM inbox WHERE singleton=1').first('version');
    if (url.searchParams.get('v') === String(version)) return empty();
    // Ordered on the server, independent of device clocks. A concurrent change
    // may result in an extra read on the next tick, never a skipped update.
    const {results:notes} = await db.prepare('SELECT seq,id,body,created,copied FROM notes WHERE body IS NOT NULL ORDER BY seq DESC LIMIT ?').bind(MAX).all();
    return json({version, notes, capacity:MAX});
  }
  if (request.method !== 'POST') return fail(405);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail(415);
  const length = Number(request.headers.get('content-length'));
  if (length < 2 || length > 36000) return fail(413);
  const data = await request.json().catch(()=>null);
  if (!data || typeof data !== 'object') return fail(400);
  if (path === '/api/notes') {
    // This site is an inbox. Block stale web composers as well. Native
    // transfers use the existing authenticated client endpoint without Origin.
    if (origin) return fail(403);
    if (!valid(id,data.id) || !valid(encoded,data.body) || data.body.length < 40 || data.body.length > 32806) return fail(400);
    // Atomic capacity check and idempotent write, including lost receipts.
    const [, result] = await db.batch([
      db.prepare('INSERT INTO notes(id,body,created) SELECT ?,?,? WHERE (SELECT count(*) FROM notes WHERE body IS NOT NULL) < ? ON CONFLICT(id) DO NOTHING').bind(data.id,data.body,Date.now(),MAX),
      db.prepare('SELECT seq, body IS NULL AS gone, body = ? AS same FROM notes WHERE id=?').bind(data.body,data.id),
    ]);
    const receipt = result.results[0];
    if (!receipt) return fail(507);
    if (receipt.gone) return fail(410);
    return receipt.same ? json({seq:receipt.seq}) : fail(409);
  }
  if (path === '/api/copied' || path === '/api/delete') {
    if (!Array.isArray(data.ids) || !data.ids.length || data.ids.length>MAX || !data.ids.every(x=>valid(id,x))) return fail(400);
    // Erase payloads. Keep the IDs so retries cannot resurrect a deleted note.
    const update = path === '/api/delete' ? 'body=NULL' : 'copied=1';
    const condition = path === '/api/copied' ? ' AND copied=0' : '';
    const result = await db.prepare(`UPDATE notes SET ${update} WHERE body IS NOT NULL${condition} AND id IN (SELECT value FROM json_each(?)) RETURNING id`).bind(JSON.stringify(data.ids)).all();
    return json({changed:result.results.length});
  }
  // The short number can only ask for approval. It never unlocks the
  // inbox. Mutations are tied to the current, unexpired v1 invitation.
  const now = Date.now();
  const active = 'EXISTS (SELECT 1 FROM pair WHERE pair.slot=1 AND pair.proof=short_pair.proof AND pair.expires>?)';
  const keyOK = valid(encoded,data.publicKey) && data.publicKey.length===392;
  if (path === '/api/request') {
    if (!valid(proof,data.pinHash) || !keyOK || !['windows','mac','web'].includes(data.client)) return fail(400);
    // Serialize attempts in D1. Neither an expired PIN nor a second requester
    // can replace the key being reviewed, even across two Worker hostnames.
    const row = await db.prepare(`UPDATE short_pair SET remaining=remaining-1,
        public_key=CASE WHEN pin_hash=? THEN ? END, client=?
        WHERE slot=1 AND public_key IS NULL AND remaining>0 AND ${active} RETURNING public_key`)
      .bind(data.pinHash,data.publicKey,data.client,now).first();
    return row?.public_key ? json({pending:true}) : fail(404);
  }
  if (path === '/api/wait') {
    if (!keyOK) return fail(400);
    const row=await db.prepare(`SELECT sealed FROM short_pair WHERE slot=1 AND public_key=? AND ${active}`)
      .bind(data.publicKey,now).first();
    if (!row) return fail(404);
    return row.sealed ? json({sealed:row.sealed}) : empty();
  }
  if (!valid(proof,data.proof)) return fail(400);
  if (path === '/api/pair') {
    if (!valid(encoded,data.box) || data.box.length !== 95) return fail(400);
    if (data.pinHash!==undefined && !valid(proof,data.pinHash)) return fail(400);
    await db.batch([
      db.prepare('INSERT OR REPLACE INTO pair VALUES(1,?,?,?)').bind(data.proof,data.box,now+180000),
      data.pinHash
        ? db.prepare('INSERT OR REPLACE INTO short_pair(slot,proof,pin_hash) VALUES(1,?,?)').bind(data.proof,data.pinHash)
        : db.prepare('DELETE FROM short_pair WHERE slot=1'),
    ]);
    return json({seconds:180,short:!!data.pinHash});
  }
  if (path === '/api/review') {
    const row=await db.prepare(`SELECT public_key,client,remaining,sealed IS NOT NULL AS approved
      FROM short_pair WHERE slot=1 AND proof=? AND ${active}`).bind(data.proof,now).first();
    if (!row) return fail(404);
    if (!row.public_key) return row.remaining>0 ? empty() : fail(429);
    return json({publicKey:row.public_key,client:row.client,approved:!!row.approved});
  }
  if (path === '/api/approve') {
    if (!keyOK || !valid(encoded,data.sealed) || data.sealed.length!==342) return fail(400);
    const approved=await db.prepare(`UPDATE short_pair SET sealed=?
      WHERE slot=1 AND proof=? AND public_key=? AND sealed IS NULL AND ${active} RETURNING slot`)
      .bind(data.sealed,data.proof,data.publicKey,now).first();
    return approved ? json({approved:true}) : fail(404);
  }
  if (path === '/api/claim' || path === '/api/cancel') {
    const [deleted]=await db.batch([
      db.prepare('DELETE FROM pair WHERE slot=1 AND proof=? RETURNING box,expires').bind(data.proof),
      db.prepare('DELETE FROM short_pair WHERE slot=1 AND proof=?').bind(data.proof),
    ]);
    if (path === '/api/cancel') return empty();
    const row=deleted.results[0];
    return row && row.expires>now ? json({box:row.box}) : fail(404);
  }
  return fail(404);
}

export default {
  async fetch(request, env) {
    try { return await route(request,env); }
    catch { return fail(503); }
  }
};
