// JSON-file store. `events` is append-only: corrections are new events, never edits.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as blob from '@vercel/blob';

export const DATA_DIR = path.resolve(process.env.ZUBAAN_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data'));
export const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const DB_FILE = path.join(DATA_DIR, 'db.json');

let state = null;
export const db = () => state;
export const now = () => Date.now() + (state?.clockOffsetMs || 0);

function seed() {
  const users = [
    { id: 'rahul', name: { en: 'Rahul', hi: 'राहुल', bn: 'রাহুল', ta: 'ராகுல்' }, phone: '+91 98100 11111', language: 'hi', language_source: 'seed', consented: false,
      aliases: ['rahul', 'राहुल', 'রাহুল', 'ராகுல்'] },
    { id: 'sunil', name: { en: 'Sunil Das', hi: 'सुनील दास', bn: 'সুনীল দাস', ta: 'சுனில் தாஸ்' }, phone: '+91 98300 22222', language: 'bn', language_source: 'seed', consented: false,
      aliases: ['sunil', 'das', 'सुनील', 'दास', 'সুনীল', 'দাস', 'சுனில்', 'தாஸ்'] },
    { id: 'sunilv', name: { en: 'Sunil Verma', hi: 'सुनील वर्मा', bn: 'সুনীল ভার্মা', ta: 'சுனில் வர்மா' }, phone: '+91 99100 33333', language: 'hi', language_source: 'seed', consented: false,
      aliases: ['sunil', 'verma', 'सुनील', 'वर्मा', 'সুনীল', 'ভার্মা', 'சுனில்', 'வர்மா'] },
    { id: 'meena', name: { en: 'Meena', hi: 'मीना', bn: 'মীনা', ta: 'மீனா' }, phone: '+91 94440 44444', language: 'ta', language_source: 'seed', consented: false,
      aliases: ['meena', 'mina', 'मीना', 'মীনা', 'மீனா'] },
  ];
  return {
    version: 1, seq: 0, clockOffsetMs: 0, users,
    contacts: { rahul: ['sunil', 'sunilv', 'meena'], sunil: ['rahul'], sunilv: ['rahul'], meena: ['rahul'] },
    deals: [], utterances: [], payments: [], events: [], messages: [], sessions: {},
  };
}

// Two backends: local files (Docker / npm start) and Vercel Blob (on Vercel, where
// the filesystem is read-only and every request may hit a different instance).
export const BLOB = !!process.env.BLOB_READ_WRITE_TOKEN;
const STATE_PATH = 'state/db.json';
let loadedRev = 0;   // revision of the state we loaded (Blob mode)
let dirty = false;
const pending = [];  // audio uploads/deletes to finish before the response

export async function load() {
  if (BLOB) return refresh();
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  state = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed();
  flush();
}

// Blob mode: read the latest state straight from storage (no CDN cache).
async function readRemote() {
  const r = await blob.get(STATE_PATH, { access: 'private', useCache: false });
  return r && r.statusCode === 200 ? JSON.parse(await new Response(r.stream).text()) : null;
}
export async function refresh() {
  if (!BLOB) return;
  const remote = await readRemote();
  if (!remote) { state = seed(); state.rev = 0; loadedRev = 0; dirty = true; return; }
  state = remote; loadedRev = remote.rev || 0; dirty = false;
}
export function invalidate() { dirty = false; pending.length = 0; }
class ConflictError extends Error { constructor() { super('state changed by another request'); this.name = 'ConflictError'; } }
export const isConflict = e => e?.name === 'ConflictError';

let timer = null;
export function save() {
  if (BLOB) { dirty = true; return; }
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush(); }, 150);
}
export function flush() {
  if (BLOB) return;
  fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(state, null, 1));
  fs.renameSync(DB_FILE + '.tmp', DB_FILE);
}

// Blob mode: write the state if it changed. Each write bumps a revision number
// stored in the data; if someone else wrote since we read, the caller reloads
// and redoes its change.
export async function commit() {
  if (!BLOB) return;
  while (pending.length) await Promise.all(pending.splice(0));
  if (!dirty) return;
  const remote = await readRemote();
  if (remote && (remote.rev || 0) !== loadedRev) throw new ConflictError();
  state.rev = loadedRev + 1;
  await blob.put(STATE_PATH, JSON.stringify(state), { access: 'private', allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
  loadedRev = state.rev;
  dirty = false;
}

export async function reset() {
  if (BLOB) {
    const { blobs } = await blob.list({ prefix: 'audio/' });
    if (blobs.length) await blob.del(blobs.map(b => b.url));
    state = seed(); dirty = true;
    return commit();
  }
  for (const f of fs.readdirSync(AUDIO_DIR)) fs.unlinkSync(path.join(AUDIO_DIR, f));
  state = seed();
  flush();
}

export function newId(prefix) {
  state.seq = (state.seq || 0) + 1;
  return `${prefix}_${state.seq.toString(36)}${crypto.randomBytes(2).toString('hex')}`;
}
export const nowIso = () => new Date(now()).toISOString();

export function logEvent(deal_id, type, payload = {}) {
  state.events.push({ id: newId('ev'), deal_id, type, payload, created_at: nowIso() });
  save();
}

export const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

export function saveAudio(id, buf, ext = 'wav') {
  const type = ext === 'mp3' ? 'audio/mpeg' : 'audio/wav';
  if (BLOB) { pending.push(blob.put(`audio/${id}.${ext}`, buf, { access: 'private', contentType: type, allowOverwrite: true })); }
  else fs.writeFileSync(path.join(AUDIO_DIR, `${id}.${ext}`), buf);
  return `/audio/${id}.${ext}`;
}
// Work (voice generation, uploads) that must finish before a change is saved.
export function track(p) { pending.push(p.catch(e => console.warn('[pending]', e.message))); return p; }
export function deleteAudio(url) {
  if (!url) return;
  const name = path.basename(url);
  if (BLOB) { pending.push(blob.del(`audio/${name}`).catch(() => {})); return; }
  const file = path.join(AUDIO_DIR, name);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
export async function readAudio(url) {
  const name = path.basename(url);
  if (BLOB) {
    const r = await blob.get(`audio/${name}`, { access: 'private' });
    return r && r.statusCode === 200 ? Buffer.from(await new Response(r.stream).arrayBuffer()) : null;
  }
  const file = path.join(AUDIO_DIR, name);
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}
