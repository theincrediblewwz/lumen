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
  if (path !== '/api/claim' && !await authorized(request,env.AUTH_DIGEST)) return fail(401);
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
  if (!valid(proof,data.proof)) return fail(400);
  if (path === '/api/pair') {
    if (!valid(encoded,data.box) || data.box.length !== 95) return fail(400);
    await db.prepare('INSERT OR REPLACE INTO pair VALUES(1,?,?,?)').bind(data.proof,data.box,Date.now()+180000).run();
    return json({seconds:180});
  }
  if (path === '/api/claim' || path === '/api/cancel') {
    const row = await db.prepare('DELETE FROM pair WHERE slot=1 AND proof=? RETURNING box,expires').bind(data.proof).first();
    if (path === '/api/cancel') return empty();
    return row && row.expires>Date.now() ? json({box:row.box}) : fail(404);
  }
  return fail(404);
}

export default {
  async fetch(request, env) {
    try { return await route(request,env); }
    catch { return fail(503); }
  }
};
