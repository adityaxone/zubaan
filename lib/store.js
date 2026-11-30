// JSON-file store. `events` is append-only: corrections are new events, never edits.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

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

export function load() {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  state = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed();
  flush();
}

let timer = null;
export function save() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush(); }, 150);
}
export function flush() {
  fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(state, null, 1));
  fs.renameSync(DB_FILE + '.tmp', DB_FILE);
}

export function reset() {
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

export function saveAudio(id, buf) {
  const file = path.join(AUDIO_DIR, `${id}.wav`);
  fs.writeFileSync(file, buf);
  return `/audio/${id}.wav`;
}
export function deleteAudio(url) {
  if (!url) return;
  const file = path.join(AUDIO_DIR, path.basename(url));
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
export function readAudio(url) {
  const file = path.join(AUDIO_DIR, path.basename(url));
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}
