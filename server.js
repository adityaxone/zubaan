// Zubaan prototype server: zero-build Node, JSON store, live chat updates.
// Runs as a normal server (npm start / Docker) or as one Vercel function (api/index.js).
// On Vercel, state lives in Vercel Blob and the phones poll instead of streaming.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
if (fs.existsSync(path.join(here, '.env'))) process.loadEnvFile(path.join(here, '.env'));

const S = await import('./lib/store.js');
const F = await import('./lib/flow.js');
const P = await import('./lib/providers.js');
const R = await import('./lib/reminders.js');
const { todayIST, ymd } = await import('./lib/dates.js');
const { LANG_NAMES } = await import('./lib/i18n.js');

await S.load();
if (!S.BLOB) R.start(); // on Vercel, reminders are checked on each request instead

const PORT = +(process.env.PORT || 3000);
const PUBLIC = path.join(here, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wav': 'audio/wav', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };

// Optional key that locks the demo controls (reset, clock, mock mode) on a public deploy.
const ADMIN_KEY = process.env.ADMIN_KEY || '';

// ---- live updates (long-running server only) ----
const streams = new Map(); // uid -> Set(res)
function send(res, payload) { res.write(`data: ${JSON.stringify(payload)}\n\n`); }
F.onEmit((uid, payload) => { for (const res of streams.get(uid) || []) send(res, payload); });
function broadcastAll(payload) { for (const set of streams.values()) for (const res of set) send(res, payload); }
if (!S.BLOB) setInterval(() => broadcastAll({ type: 'ping', now: S.now() }), 20000);

// ---- serialize all inputs: one conversation step at a time ----
let chain = Promise.resolve();
const serial = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
async function body(req) {
  // Vercel's Node runtime may already have parsed the body
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8') || '{}') : req.body || {};
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 12e6) throw new Error('too large'); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}
const userExists = id => S.db().users.some(u => u.id === id);
const publicUser = u => ({ id: u.id, name: u.name, phone: u.phone, language: u.language });
const config = () => ({ ...P.status(), realtime: !S.BLOB, locked: !!ADMIN_KEY, langs: LANG_NAMES, now: S.now(), today: todayIST(S.now()) });

function serveFile(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function setClockTo(isoDate) {
  const { y, m, d } = ymd(isoDate);
  S.db().clockOffsetMs = Date.UTC(y, m - 1, d, 4, 30) - Date.now(); // 10:00 IST
  S.save();
}

async function route(req, res) {
  const url = new URL(req.url, 'http://x');
  // On Vercel every path is rewritten to /api/index; the original path comes in __p
  const p = url.searchParams.get('__p') ?? url.pathname;
  url.searchParams.delete('__p');
  const q = url.searchParams;

  if (req.method === 'POST') {
    const b = await body(req);
    const locked = ['/api/admin/reset', '/api/admin/clock', '/api/admin/mock'];
    if (ADMIN_KEY && locked.includes(p) && req.headers['x-admin-key'] !== ADMIN_KEY) return json(res, 403, { error: 'demo controls are locked: open /demo?key=<your key>' });
    return mutate(() => post(p, b, res));
  }
  if (req.method !== 'GET') { res.writeHead(405); return res.end(); }

  if (p === '/') return serveFile(res, path.join(PUBLIC, 'index.html'));
  if (p === '/demo') return serveFile(res, path.join(PUBLIC, 'demo.html'));
  if (/^\/u\/[a-z0-9]+$/.test(p)) return serveFile(res, path.join(PUBLIC, 'app.html'));
  if (p.startsWith('/static/')) return serveFile(res, path.join(PUBLIC, path.normalize(p.slice(8)).replace(/^(\.\.[\/\\])+/, '')));

  // On Vercel, reads reload the state from storage. Queue them with the writes so a
  // phone's polling never swaps the state out from under a change that's in progress.
  if (S.BLOB) return serial(() => readApi(req, res, p, q));
  return readApi(req, res, p, q);
}

async function readApi(req, res, p, q) {
  if (S.BLOB) {
    await S.refresh();
    // serverless: fire any reminders that are due, and save if one went out
    if (p === '/api/state' || p === '/api/admin/state') {
      R.tick();
      await S.commit().catch(e => { if (S.isConflict(e)) S.invalidate(); else throw e; });
    }
  }

  if (p.startsWith('/audio/')) {
    if (!S.BLOB) return serveFile(res, path.join(S.AUDIO_DIR, path.basename(p)));
    const buf = await S.readAudio(p);
    if (!buf) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': p.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav', 'cache-control': 'private, max-age=86400' });
    return res.end(buf);
  }
  if (p === '/api/state') {
    const uid = q.get('user');
    if (!userExists(uid)) return json(res, 404, { error: 'unknown user' });
    const u = S.db().users.find(x => x.id === uid);
    return json(res, 200, { user: publicUser(u), messages: S.db().messages.filter(m => m.user_id === uid), pending: F.session(uid).pending?.kind || null, config: config() });
  }
  if (p === '/api/stream') {
    const uid = q.get('user');
    if (!userExists(uid)) return json(res, 404, { error: 'unknown user' });
    if (S.BLOB) { res.writeHead(204); return res.end(); } // serverless: the page polls instead
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`:${' '.repeat(4096)}\n\n`); // padding so proxies/tunnels start flushing
    send(res, { type: 'hello', config: config() });
    if (!streams.has(uid)) streams.set(uid, new Set());
    streams.get(uid).add(res);
    req.on('close', () => streams.get(uid)?.delete(res));
    return;
  }
  if (p.startsWith('/api/verify/')) return json(res, 200, await F.verifyClip(path.basename(p)));
  if (p === '/api/admin/state') {
    const db = S.db();
    return json(res, 200, {
      config: config(), users: db.users.map(publicUser),
      deals: db.deals.map(d => ({ ...d, balance: F.balance(d) })), payments: db.payments,
      events: db.events.slice(-60), pending: Object.fromEntries(Object.entries(db.sessions).map(([k, v]) => [k, v.pending?.kind || null])),
    });
  }
  res.writeHead(404); return res.end('not found');
}

// Runs one change. Blob mode: reload the latest state, apply, write with a
// version check, and redo the change if another request wrote first.
async function mutate(fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      const out = await serial(async () => {
        await S.refresh();
        const r = await fn();
        await S.commit();
        return r;
      });
      return out.send();
    } catch (e) {
      if (S.isConflict(e) && attempt < 4) { S.invalidate(); continue; }
      throw e;
    }
  }
}
const reply = (res, code, obj) => ({ send: () => json(res, code, obj) });

async function post(p, b, res) {
  const uid = b.user;
  if (S.BLOB) R.tick();
  if (p === '/api/voice') { if (!userExists(uid)) return reply(res, 404, {}); await F.handleVoice(uid, b); return reply(res, 200, { ok: true }); }
  if (p === '/api/say') { if (!userExists(uid) || !b.text?.trim()) return reply(res, 400, {}); await F.handleText(uid, b.text.trim()); return reply(res, 200, { ok: true }); }
  if (p === '/api/act') { if (!userExists(uid) || !b.action) return reply(res, 400, {}); await F.handleAction(uid, b.action); return reply(res, 200, { ok: true }); }
  if (p === '/api/admin/reset') { await S.reset(); broadcastAll({ type: 'reset' }); return reply(res, 200, { ok: true }); }
  if (p === '/api/admin/lang') { if (!userExists(uid)) return reply(res, 404, {}); F.adminSetLanguage(uid, b.lang); return reply(res, 200, { ok: true }); }
  if (p === '/api/admin/mock') { P.setMock(!!b.on); broadcastAll({ type: 'config', config: config() }); return reply(res, 200, config()); }
  if (p === '/api/admin/clock') {
    if (b.mode === 'due') {
      const deal = [...S.db().deals].reverse().find(d => ['CONFIRMED', 'PARTLY_PAID'].includes(d.status) && d.due_date);
      if (deal) setClockTo(deal.due_date);
    } else if (b.mode === 'days') {
      S.db().clockOffsetMs = (S.db().clockOffsetMs || 0) + (+b.days || 0) * 86400000; S.save();
    } else if (b.mode === 'real') { S.db().clockOffsetMs = 0; S.save(); }
    R.tick();
    broadcastAll({ type: 'config', config: config() });
    return reply(res, 200, config());
  }
  return reply(res, 404, { error: 'not found' });
}

export default function handler(req, res) {
  P.setRequestToken(req.headers['x-vercel-oidc-token']); // signs AI Gateway calls on Vercel
  return P.checkGateway().catch(() => {}).then(() => route(req, res)).catch(e => { console.error(e); if (!res.headersSent) json(res, 500, { error: e.message }); else res.end(); });
}

if (!process.env.VERCEL) {
  http.createServer(handler).listen(PORT, () => {
    const st = P.status();
    console.log(`Zubaan running: http://localhost:${PORT}  (two-phone view: /demo)`);
    console.log(`  speech-to-text: ${st.stt} · text-to-speech: ${st.tts} · understanding: ${st.llm}${st.mock ? ' (MOCK_PROVIDERS on)' : ''}`);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { S.flush(); process.exit(0); });
}
