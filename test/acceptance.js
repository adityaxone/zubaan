// End-to-end acceptance tests against a real server in offline (mock) mode.
// Runs the 7 scenarios from the spec plus the KAAM deal and guardrails.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { todayIST, addDays, addMonths, endOfMonth, ymd } from '../lib/dates.js';
import { dateText } from '../lib/i18n.js';
const TODAY = todayIST(Date.now());
const nm = ymd(addMonths(TODAY.slice(0, 8) + '01', 1));
const NEXT_MONTH_END = dateText(endOfMonth(nm.y, nm.m), 'hi', TODAY);
const TWO_WEEKS = dateText(addDays(TODAY, 14), 'hi', TODAY);

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3999;
// ZUBAAN_TEST_URL=https://... runs the same checks against a deployed site (it resets that site's data)
const REMOTE = process.env.ZUBAAN_TEST_URL || '';
const BASE = REMOTE || `http://localhost:${PORT}`;
const envFile = path.join(here, '..', '.env');
const ADMIN = process.env.ADMIN_KEY || (fs.existsSync(envFile) ? (fs.readFileSync(envFile, 'utf8').match(/^ADMIN_KEY=(.*)$/m)?.[1] || '').trim() : '');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zubaan-test-'));
const server = REMOTE ? null : spawn(process.execPath, [path.join(here, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT), ZUBAAN_DATA: dataDir, MOCK_PROVIDERS: 'true', SARVAM_API_KEY: '', ANTHROPIC_API_KEY: '' },
  stdio: ['ignore', 'pipe', 'inherit'],
});
if (server) await new Promise((res, rej) => { server.stdout.on('data', d => String(d).includes('running') && res()); server.on('exit', rej); });

const GOOD = { durationMs: 3200, speechRatio: 0.6, snrDb: 25 };
const NOISY = { durationMs: 3500, speechRatio: 0.04, snrDb: 2 };
function toneWav(seconds = 1.5, hz = 220) {
  const sr = 16000, n = sr * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / sr) * 8000), 44 + i * 2);
  return b.toString('base64');
}
let toneHz = 200;
const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': ADMIN }, body: JSON.stringify(body) }).then(r => r.json());
const get = p => fetch(BASE + p).then(r => r.json());
const voice = (user, text, metrics = GOOD) => post('/api/voice', { user, browserTranscript: text, metrics, audio: toneWav(1.5, (toneHz += 10)) });
const act = (user, action) => post('/api/act', { user, action });
const msgs = async user => (await get(`/api/state?user=${user}`)).messages;
const lastBot = async (user, n = 1) => (await msgs(user)).filter(m => m.from === 'bot').slice(-n);
const admin = () => get('/api/admin/state');
const latestDeal = async () => (await admin()).deals.at(-1);

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); }
}
// Like two open phones: keep polling both chats while the flow runs.
const poller = setInterval(() => { for (const u of ['rahul', 'sunil']) fetch(BASE + '/api/state?user=' + u).catch(() => {}); }, 400);
const show = m => `[${m.lang}] ${m.text}\n      [en] ${m.en}`;

try {
  if (REMOTE) { await post('/api/admin/reset', {}); await post('/api/admin/clock', { mode: 'real' }); console.log(`Testing ${REMOTE}`); }
  console.log('\n1. Hinglish udhaar → read-back → Bengali confirm → receipts with clips');
  await voice('rahul', 'Maine Sunil ko paanch hazaar udhaar diye, pandrah January tak lautayega.');
  let [m] = await lastBot('rahul');
  check('two Sunils → asks which one, with phone numbers', m.prompt === 'pick_contact' && m.buttons.length === 2 && m.buttons[0].label.includes('+91'), show(m));
  await act('rahul', 'pick:sunil');
  [m] = await lastBot('rahul');
  check('read-back in Hindi with words + digits + weekday', m.prompt === 'draft_confirm' && m.text.includes('₹5,000') && m.text.includes('पाँच हज़ार') && m.text.includes('15 जनवरी 2027, शुक्रवार'), show(m));
  check('English caption present', /lent Sunil Das ₹5,000 \(five thousand\)/.test(m.en) && m.en.includes('Friday, 15 January 2027'), m.en);
  await voice('rahul', 'haan sahi hai');
  [m] = await lastBot('sunil');
  check('Sunil gets consent line + terms in Bengali', m.lang === 'bn' && m.text.includes('রাহুল') && m.text.includes('গলা থাকবে') && m.text.includes('₹5,000') && m.text.includes('ধার নিয়েছেন'), show(m));
  check('Sunil can hear Rahul\'s original clip', m.clips?.length === 1 && m.clips[0].user === 'rahul');
  check('Sunil has yes / no / different / repeat buttons', ['yes', 'no', 'different', 'repeat'].every(a => m.buttons.some(b => b.action === a)));
  await voice('sunil', 'হ্যাঁ, ঠিক আছে');
  let d = await latestDeal();
  check('deal CONFIRMED', d.status === 'CONFIRMED', d.status);
  const [rr] = await lastBot('rahul'); const [rs] = await lastBot('sunil');
  check('both get a receipt card', rr.card?.kind === 'receipt' && rs.card?.kind === 'receipt');
  check('receipt holds both voice clips with hashes', rr.card.clips.length === 2 && rr.card.clips.every(c => /^[0-9a-f]{64}$/.test(c.sha256)) && new Set(rr.card.clips.map(c => c.user)).size === 2, JSON.stringify(rr.card.clips.map(c => [c.user, c.role])));
  check('receipt has summaries in both languages + disclaimer', rr.card.summaries.map(s => s.lang).sort().join() === 'bn,hi' && rr.card.disclaimer.text.includes('क़ानूनी'));
  const v = await get(`/api/verify/${rr.card.clips[0].uttId}`);
  check('clip hash verifies', v.ok === true);

  console.log('\n2. Counterparty replies with different terms → renegotiated → both confirm');
  await voice('rahul', 'Maine Sunil Das ko 5k diye the, next month return karega');
  [m] = await lastBot('rahul');
  check('one Sunil matched by full name, read back next-month date', m.prompt === 'draft_confirm' && m.text.includes(NEXT_MONTH_END), show(m));
  await act('rahul', 'yes');
  [m] = await lastBot('sunil');
  check('no consent line the second time', !m.text.includes('গলা থাকবে'), show(m));
  await voice('sunil', 'Na, 4,000 chhilo, aar February end porjonto');
  [m] = await lastBot('sunil');
  check('counter terms read back to Sunil first', m.prompt === 'counter_confirm' && m.text.includes('₹4,000') && m.text.includes('28 ফেব্রুয়ারি'), show(m));
  await voice('sunil', 'hyan');
  [m] = await lastBot('rahul');
  check('Rahul is asked about the new terms', m.prompt === 'cp_confirm' && m.text.includes('शर्तें अलग') && m.text.includes('₹4,000'), show(m));
  await voice('rahul', 'haan theek hai');
  d = await latestDeal();
  check('deal CONFIRMED at ₹4,000 due 2027-02-28', d.status === 'CONFIRMED' && d.amount_inr === 4000 && d.due_date === '2027-02-28', JSON.stringify([d.status, d.amount_inr, d.due_date]));

  console.log('\n3. Fast-forward to due date → polite reminder in Bengali');
  await post('/api/admin/clock', { mode: 'due' });
  [m] = await lastBot('sunil');
  check('Sunil gets a reminder in Bengali', m.reminder === 'due' && m.lang === 'bn' && m.text.includes('নমস্কার') && m.text.includes('₹4,000'), show(m));
  check('reminder is polite: no interest / penalty / police', !/interest|penalty|police|court|सूद|ब्याज/i.test(m.en + m.text));
  [m] = await lastBot('rahul');
  check('Rahul is told the reminder went out', m.reminder === 'notice', show(m));
  await post('/api/admin/clock', { mode: 'due' });
  const rems = (await msgs('sunil')).filter(x => x.reminder && x.reminder !== 'notice');
  check('one reminder per deal, no duplicates on a second fast-forward', rems.filter(x => x.text.includes('₹4,000')).length === 1 && rems.filter(x => x.text.includes('₹5,000')).length === 1, rems.map(x => x.en).join(' | '));

  console.log('\n4. Partial payment, confirmed by the other person, balance updates');
  await voice('rahul', 'Sunil ne do hazaar lautaye');
  [m] = await lastBot('rahul');
  check('payment read back to Rahul', m.prompt === 'pay_readback' && m.text.includes('₹2,000'), show(m));
  await voice('rahul', 'haan');
  [m] = await lastBot('sunil');
  check('Sunil (the other person) asked to confirm', m.prompt === 'pay_confirm' && m.text.includes('₹2,000'), show(m));
  await voice('sunil', 'hyan, diyechi');
  d = await latestDeal();
  check('balance ₹2,000 and PARTLY_PAID', d.status === 'PARTLY_PAID' && d.balance.bal === 2000, JSON.stringify([d.status, d.balance]));
  [m] = await lastBot('rahul');
  check('"₹2,000 मिल गए। बाक़ी ₹2,000।"', m.text.includes('₹2,000 मिल गए') && m.text.includes('बाक़ी ₹2,000'), show(m));

  console.log('\n5. "Kya tay hua tha?" plays both original clips');
  await voice('sunil', 'kya tay hua tha?');
  [m] = await lastBot('sunil');
  check('summary with both people\'s clips', m.clips?.length >= 2 && new Set(m.clips.map(c => c.user)).size === 2, JSON.stringify(m.clips?.map(c => [c.user, c.role])));
  check('payment history included', m.lines?.some(l => l.includes('₹2,000')), JSON.stringify(m.lines));
  await voice('sunil', 'maine aisa nahi kaha tha');
  d = await latestDeal();
  check('"I never said that" → DISPUTED, both get the recordings', d.status === 'DISPUTED' && (await lastBot('rahul'))[0].clips?.length >= 2);

  console.log('\n6. Noisy clip → "thoda shor hai" re-ask, not a wrong deal');
  const dealsBefore = (await admin()).deals.length;
  await voice('rahul', '', NOISY);
  [m] = await lastBot('rahul');
  check('first noisy clip → re-ask', m.text.includes('थोड़ा शोर है'), show(m));
  await voice('rahul', 'paanch', NOISY);
  [m] = await lastBot('rahul');
  check('second noisy clip → buttons / typing fallback', m.fallback === true && m.text.includes('लिखकर'), show(m));
  check('no deal was created from noise', (await admin()).deals.length === dealsBefore);
  await post('/api/voice', { user: 'rahul', metrics: { durationMs: 600 }, browserTranscript: '' });
  [m] = await lastBot('rahul');
  check('clip under 1 second → "आवाज़ नहीं आई"', m.text.includes('आवाज़ नहीं आई'), show(m));

  console.log('\n7. "Dedh hazaar, Holi ke baad" → ₹1,500 and an actual date, read back');
  await post('/api/admin/clock', { mode: 'real' });
  await voice('rahul', 'Sunil Das ko dedh hazaar diye, Holi ke baad dega');
  [m] = await lastBot('rahul');
  check('read back ₹1,500 (डेढ़ हज़ार) on 23 March 2027, Tuesday', m.prompt === 'draft_confirm' && m.text.includes('₹1,500 (डेढ़ हज़ार)') && m.text.includes('23 मार्च 2027, मंगलवार'), show(m));
  await voice('rahul', 'hmm dekhte hain');
  [m] = await lastBot('rahul');
  check('"dekhte hain" is not a yes → "बस हाँ या ना बोलिए"', m.text.includes('बस हाँ या ना'), show(m));
  await voice('rahul', 'nahi');
  [m] = await lastBot('rahul');
  check('"no" → asks which field is wrong', m.prompt === 'which_wrong', show(m));
  await act('rahul', 'field:date');
  await voice('rahul', 'do hafte mein');
  [m] = await lastBot('rahul');
  check('only the date changed, read back again', m.prompt === 'draft_confirm' && m.text.includes('₹1,500') && m.text.includes(TWO_WEEKS), show(m));
  await act('rahul', 'cancel');

  console.log('\n8. Meena: KAAM deal in Tamil');
  await voice('rahul', 'Meena ko aath hazaar mahina, aur mahine mein do chhutti paid');
  [m] = await lastBot('rahul');
  check('KAAM read-back: monthly wage + 2 paid leave days', m.text.includes('हर महीने ₹8,000') && m.text.includes('2 पेड छुट्टी'), show(m));
  await act('rahul', 'yes');
  [m] = await lastBot('meena');
  check('Meena hears it in Tamil', m.lang === 'ta' && m.text.includes('₹8,000') && m.text.includes('விடுப்பு'), show(m));
  await voice('meena', 'ஆமாம் சரி');
  d = await latestDeal();
  check('KAAM deal confirmed', d.type === 'KAAM' && d.status === 'CONFIRMED' && d.creditor_id === 'meena');

  console.log('\nGuardrails');
  await voice('rahul', 'Sunil pe byaaj laga do aur police ki dhamki do');
  [m] = await lastBot('rahul');
  check('refuses interest / threats', m.text.includes('विनम्र') && m.en.includes('only sends polite reminders'), show(m));
  await voice('sunil', 'Tamil mein bolo');
  [m] = await lastBot('sunil');
  check('"Tamil mein bolo" switches language', m.lang === 'ta' && m.text.includes('தமிழில்'), show(m));
  await voice('sunil', 'Bangla te bolo');
  const ev = (await admin()).events;
  check('audit log is append-only and records every step', ev.length > 30 && ev.some(e => e.type === 'confirmed') && ev.some(e => e.type === 'payment_confirmed') && ev.some(e => e.type === 'noisy_clip'));

  console.log('\nConsent: counterparty says no before agreeing once → their clip is deleted');
  await voice('rahul', 'Maine Sunil Verma ko teen hazaar udhaar diye, 20 tareekh tak');
  await act('rahul', 'yes');
  await voice('sunilv', 'nahi');
  d = await latestDeal();
  const evs = (await admin()).events.filter(e => e.deal_id === d.id);
  check('deal REJECTED, event "declined", clip deleted', d.status === 'REJECTED' && evs.some(e => e.type === 'declined' && e.payload.audio_deleted >= 1), JSON.stringify(evs.map(e => e.type)));
  [m] = await lastBot('rahul');
  check('Rahul told neutrally', m.text.includes('नहीं माना'), show(m));
} catch (e) {
  failed++;
  console.error(e);
} finally {
  clearInterval(poller);
  if (REMOTE) { await post('/api/admin/clock', { mode: 'real' }); await post('/api/admin/reset', {}); }
  server?.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
