// Zubaan prototype server: zero-build Node, JSON store, Server-Sent Events for live chat.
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

S.load();
R.start();

const PORT = +(process.env.PORT || 3000);
const PUBLIC = path.join(here, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wav': 'audio/wav', '.svg': 'image/svg+xml', '.json': 'application/json' };

// ---- live updates ----
const streams = new Map(); // uid -> Set(res)
function send(res, payload) { res.write(`data: ${JSON.stringify(payload)}\n\n`); }
F.onEmit((uid, payload) => { for (const res of streams.get(uid) || []) send(res, payload); });
function broadcastAll(payload) { for (const set of streams.values()) for (const res of set) send(res, payload); }
setInterval(() => broadcastAll({ type: 'ping', now: S.now() }), 20000);

// ---- serialize all inputs: one conversation step at a time ----
let chain = Promise.resolve();
const serial = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
async function body(req) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 12e6) throw new Error('too large'); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}
const userExists = id => S.db().users.some(u => u.id === id);
const publicUser = u => ({ id: u.id, name: u.name, phone: u.phone, language: u.language });
const config = () => ({ ...P.status(), langs: LANG_NAMES, now: S.now(), today: todayIST(S.now()) });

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
  const p = url.pathname;
  const q = url.searchParams;

  if (req.method === 'GET') {
    if (p === '/') { res.writeHead(302, { location: '/demo' }); return res.end(); }
    if (p === '/demo') return serveFile(res, path.join(PUBLIC, 'demo.html'));
    if (/^\/u\/[a-z0-9]+$/.test(p)) return serveFile(res, path.join(PUBLIC, 'app.html'));
    if (p.startsWith('/static/')) return serveFile(res, path.join(PUBLIC, path.normalize(p.slice(8)).replace(/^(\.\.[\/\\])+/, '')));
    if (p.startsWith('/audio/')) return serveFile(res, path.join(S.AUDIO_DIR, path.basename(p)));
    if (p === '/api/state') {
      const uid = q.get('user');
      if (!userExists(uid)) return json(res, 404, { error: 'unknown user' });
      const u = S.db().users.find(x => x.id === uid);
      return json(res, 200, { user: publicUser(u), messages: S.db().messages.filter(m => m.user_id === uid), pending: F.session(uid).pending?.kind || null, config: config() });
    }
    if (p === '/api/stream') {
      const uid = q.get('user');
      if (!userExists(uid)) return json(res, 404, { error: 'unknown user' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`:${' '.repeat(4096)}\n\n`); // padding so proxies/tunnels start flushing
      send(res, { type: 'hello', config: config() });
      if (!streams.has(uid)) streams.set(uid, new Set());
      streams.get(uid).add(res);
      req.on('close', () => streams.get(uid)?.delete(res));
      return;
    }
    if (p.startsWith('/api/verify/')) return json(res, 200, F.verifyClip(path.basename(p)));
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

  if (req.method === 'POST') {
    const b = await body(req);
    const uid = b.user;
    if (p === '/api/voice') { if (!userExists(uid)) return json(res, 404, {}); await serial(() => F.handleVoice(uid, b)); return json(res, 200, { ok: true }); }
    if (p === '/api/say') { if (!userExists(uid) || !b.text?.trim()) return json(res, 400, {}); await serial(() => F.handleText(uid, b.text.trim())); return json(res, 200, { ok: true }); }
    if (p === '/api/act') { if (!userExists(uid) || !b.action) return json(res, 400, {}); await serial(() => F.handleAction(uid, b.action)); return json(res, 200, { ok: true }); }
    if (p === '/api/admin/reset') { await serial(() => S.reset()); broadcastAll({ type: 'reset' }); return json(res, 200, { ok: true }); }
    if (p === '/api/admin/lang') { if (!userExists(uid)) return json(res, 404, {}); await serial(() => F.adminSetLanguage(uid, b.lang)); return json(res, 200, { ok: true }); }
    if (p === '/api/admin/mock') { P.setMock(!!b.on); broadcastAll({ type: 'config', config: config() }); return json(res, 200, config()); }
    if (p === '/api/admin/clock') {
      await serial(() => {
        if (b.mode === 'due') {
          const deal = [...S.db().deals].reverse().find(d => ['CONFIRMED', 'PARTLY_PAID'].includes(d.status) && d.due_date);
          if (!deal) return;
          setClockTo(deal.due_date);
        } else if (b.mode === 'days') {
          S.db().clockOffsetMs = (S.db().clockOffsetMs || 0) + (+b.days || 0) * 86400000; S.save();
        } else if (b.mode === 'real') { S.db().clockOffsetMs = 0; S.save(); }
        R.tick();
      });
      broadcastAll({ type: 'config', config: config() });
      return json(res, 200, config());
    }
  }
  res.writeHead(404); res.end('not found');
}

http.createServer((req, res) => route(req, res).catch(e => { console.error(e); if (!res.headersSent) json(res, 500, { error: e.message }); else res.end(); }))
  .listen(PORT, () => {
    const st = P.status();
    console.log(`Zubaan running: http://localhost:${PORT}/demo`);
    console.log(`  speech-to-text: ${st.stt} · text-to-speech: ${st.tts} · understanding: ${st.llm}${st.mock ? ' (MOCK_PROVIDERS on)' : ''}`);
  });

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { S.flush(); process.exit(0); });
