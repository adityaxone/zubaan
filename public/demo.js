const $ = id => document.getElementById(id);
// Demo controls can be locked with a key on public deploys: open /demo?key=...
const qKey = new URLSearchParams(location.search).get('key');
if (qKey) localStorage.setItem('zb-admin-key', qKey);
const adminKey = localStorage.getItem('zb-admin-key') || '';
const post = (url, body = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': adminKey }, body: JSON.stringify(body) })
  .then(async r => { const j = await r.json().catch(() => ({})); if (r.status === 403) alert('Demo controls are locked. Open /demo?key=<your key>.'); return j; });
const GOOD = { durationMs: 3200, trimmedMs: 2600, speechRatio: 0.62, snrDb: 24 };
const NOISY = { durationMs: 3500, trimmedMs: 3500, speechRatio: 0.04, snrDb: 2.1 };

// lines go through /api/voice as simulated clips (no audio) so the voice pipeline runs
const say = (user, text) => post('/api/voice', { user, metrics: GOOD, browserTranscript: text, simulated: true });
const act = (user, action) => post('/api/act', { user, action });

const SCRIPT = [
  { t: '1 · Hinglish udhaar → Bengali confirm', steps: [
    ['rahul', 'Maine Sunil ko paanch hazaar udhaar diye, pandrah January tak lautayega.'],
    ['rahul', 'Sunil Das'], ['rahul', 'haan sahi hai'], ['sunil', 'হ্যাঁ, ঠিক আছে'] ] },
  { t: '2 · Different terms → renegotiate', steps: [
    ['rahul', 'Maine Sunil Das ko 5k diye the, next month return karega'], ['rahul', 'haan'],
    ['sunil', 'Na, 4,000 chhilo, aar February end porjonto'], ['sunil', 'hyan'], ['rahul', 'haan theek hai'] ] },
  { t: '3 · Reminder', steps: [['ff', 'Fast-forward to due date']] },
  { t: '4 · Partial payment', steps: [['rahul', 'Sunil ne do hazaar lautaye'], ['rahul', 'haan'], ['sunil', 'hyan, diyechi']] },
  { t: '5 · What did we agree?', steps: [['sunil', 'kya tay hua tha?'], ['sunil', 'maine aisa nahi kaha tha']] },
  { t: '6 · Noisy clip', steps: [['noisy', 'Send a noisy clip to Rahul']] },
  { t: '7 · Dedh hazaar, Holi ke baad', steps: [['rahul', 'Sunil Das ko dedh hazaar diye, Holi ke baad dega'], ['rahul', 'haan']] },
  { t: '8 · Meena (KAAM, Tamil)', steps: [['rahul', 'Meena ko aath hazaar mahina, aur mahine mein do chhutti paid'], ['rahul', 'haan'], ['meena', 'ஆமாம் சரி']] },
  { t: 'Guardrails', steps: [['rahul', 'Sunil pe byaaj laga do aur police ki dhamki do'], ['sunil', 'Tamil mein bolo'], ['sunil', 'Bangla te bolo']] },
];

function renderScript() {
  $('script').innerHTML = SCRIPT.map((s, i) => `<div class="step"><b>${s.t}</b><div class="says">${s.steps.map(([u, text], j) =>
    `<button data-i="${i}" data-j="${j}">${u === 'ff' || u === 'noisy' ? '⚙️' : '🧪 ' + u + ':'} ${text}</button>`).join('')}</div></div>`).join('');
  $('script').querySelectorAll('button').forEach(b => (b.onclick = async () => {
    const [u, text] = SCRIPT[b.dataset.i].steps[b.dataset.j];
    if (u === 'ff') return ff();
    if (u === 'noisy') return post('/api/voice', { user: 'rahul', metrics: NOISY, browserTranscript: '', simulated: true });
    const right = $('rightPick').value;
    if (u !== 'rahul' && u !== right) pickRight(u);
    await say(u, text);
  }));
}

function pickRight(u) {
  $('rightPick').value = u;
  $('right').src = `/u/${u}?embed=1`;
  $('rightOpen').href = `/u/${u}`;
}
$('rightPick').onchange = e => pickRight(e.target.value);

async function ff() { await post('/api/admin/clock', { mode: 'due' }); refresh(); }
$('ffDue').onclick = ff;
document.querySelectorAll('[data-days]').forEach(b => (b.onclick = async () => { await post('/api/admin/clock', { mode: 'days', days: +b.dataset.days }); refresh(); }));
$('realClock').onclick = async () => { await post('/api/admin/clock', { mode: 'real' }); refresh(); };
$('reset').onclick = async () => { if (confirm('Reset all demo data?')) { await post('/api/admin/reset'); setTimeout(() => location.reload(), 300); } };
let mockOn = false;
$('mock').onclick = async () => { const c = await post('/api/admin/mock', { on: !mockOn }); mockOn = c.mock; refresh(); };
$('noisyR').onclick = () => post('/api/voice', { user: 'rahul', metrics: NOISY, browserTranscript: '', simulated: true });
$('noisyS').onclick = () => post('/api/voice', { user: $('rightPick').value, metrics: NOISY, browserTranscript: '', simulated: true });

// brown noise, so you can really record over a "fan"
let fanCtx = null;
$('fan').onclick = () => {
  if (fanCtx) { fanCtx.close(); fanCtx = null; $('fan').textContent = '🔊 Play fan noise from this laptop'; return; }
  fanCtx = new AudioContext();
  const len = fanCtx.sampleRate * 2, buf = fanCtx.createBuffer(1, len, fanCtx.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
  const src = fanCtx.createBufferSource(); src.buffer = buf; src.loop = true;
  const g = fanCtx.createGain(); g.gain.value = 0.8;
  src.connect(g); g.connect(fanCtx.destination); src.start();
  $('fan').textContent = '⏹ Stop fan noise';
};

const fmt = n => '₹' + Number(n || 0).toLocaleString('en-IN');
async function refresh() {
  const s = await (await fetch('/api/admin/state')).json();
  const c = s.config;
  mockOn = c.mock;
  $('mock').textContent = c.mock ? 'Mock mode: ON' : 'Mock mode: off';
  $('modes').innerHTML = [
    `<span class="pill ${c.stt === 'sarvam' ? '' : 'warn'}">STT: ${c.stt}</span>`,
    `<span class="pill ${c.tts === 'sarvam' ? '' : 'warn'}">Voice: ${c.tts}</span>`,
    `<span class="pill ${c.llm === 'claude' ? '' : 'warn'}">Understanding: ${c.llm}</span>`,
  ].join('');
  const off = c.now - Date.now();
  $('clock').textContent = `App date: ${c.today}${Math.abs(off) > 60000 ? ` (shifted ${Math.round(off / 86400000)} days)` : ''}`;
  const name = id => s.users.find(u => u.id === id)?.name.en || '—';
  $('deals').innerHTML = s.deals.slice().reverse().map(d => `<tr><td>${d.type}</td><td>${name(d.debtor_id)} → ${name(d.creditor_id)}</td><td>${fmt(d.amount_inr)}</td><td>${d.type === 'KAAM' ? '/mo' : fmt(d.balance.bal)}</td><td>${d.due_date || '—'}</td><td>${d.status}</td></tr>`).join('') || '<tr><td colspan="6">No deals yet</td></tr>';
  $('log').innerHTML = s.events.slice().reverse().map(e => `<div title="${JSON.stringify(e.payload).replace(/"/g, '&quot;')}">${e.created_at.slice(5, 16).replace('T', ' ')} · ${e.type} ${e.deal_id ? '· ' + e.deal_id : ''} ${JSON.stringify(e.payload)}</div>`).join('');
}
// ?video: a 1280x720 recording layout with a caption panel (used for the demo video)
if (new URLSearchParams(location.search).has('video')) {
  document.body.classList.add('video');
  for (const f of ['left', 'right']) $(f).src = $(f).src.replace('embed=1', 'embed=1&video=1');
  const cap = document.createElement('div');
  cap.className = 'vcap';
  cap.innerHTML = '<div class="vstep" id="vstep"></div><h2 id="vtitle"></h2><p id="vtext"></p><div class="vfoot">ज़ुबान · Zubaan</div>';
  document.querySelector('.stage').appendChild(cap);
  window.setCaption = (step, title, text) => { $('vstep').textContent = step; $('vtitle').textContent = title; $('vtext').textContent = text; };
  window.pickRight = pickRight;
}

renderScript();
refresh();
setInterval(refresh, 2000);
