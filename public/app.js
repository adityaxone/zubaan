// Zubaan phone client: a WhatsApp-style chat you talk to.
// Voice: tap the mic (or hold it) and speak. Words appear live while you talk.
//   - With a Sarvam key on the server, the recorded clip is transcribed there (any browser).
//   - Without one, the browser's own speech recognition is used (Chrome, Edge, Safari).
//     On Android it can't share the mic with a recorder, so there only the words are sent.
const params = new URLSearchParams(location.search);
const uid = location.pathname.split('/')[2];
const embed = params.has('embed');
const videoMode = params.has('video');
const BCP = { hi: 'hi-IN', bn: 'bn-IN', ta: 'ta-IN', en: 'en-IN' };
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isAndroid = /Android/i.test(navigator.userAgent);

const PEOPLE = {
  rahul: { role: 'Rahul lends money to friends and agrees wages for his house help.', steps: ['Tap the 🎤 and say a money promise out loud.', 'Zubaan repeats it, so you can check it heard right.', 'Sunil gets it on his phone, in Bengali, and says yes.', 'You both get a receipt with both voices.'],
    say: ['Maine Sunil Das ko paanch hazaar udhaar diye, pandrah January tak lautayega', 'Sunil ne do hazaar lautaye', 'Kya tay hua tha?', 'Meena ko aath hazaar mahina, aur mahine mein do chhutti paid'] },
  sunil: { role: 'Sunil borrowed money from his friend Rahul. Zubaan speaks to him in Bengali.', steps: ['Wait for Rahul to say the deal on his phone.', 'It arrives here, in Bengali. Tap ✅ or say "হ্যাঁ".', 'If you remember it differently, tap ✏️ and say your version.', 'Later, ask "Kya tay hua tha?" to hear both voices.'],
    say: ['Kya tay hua tha?', 'Rahul ko do hazaar lautaye', 'Maine aisa nahi kaha tha', 'Hindi mein bolo'] },
  meena: { role: 'Meena works in Rahul\'s house. Zubaan speaks to her in Tamil.', steps: ['Wait for Rahul to say the wage deal.', 'It arrives here, in Tamil. Tap ✅ to agree.', 'Ask "Kya tay hua tha?" any time to hear it again.'],
    say: ['Kya tay hua tha?', 'English mein bolo'] },
  sunilv: { role: 'Another Sunil in Rahul\'s contacts, so Zubaan has to ask which one Rahul means.', steps: ['Wait for a deal from Rahul.', 'Tap ✅ or ❌ to answer.'], say: ['Kya tay hua tha?'] },
};
const UI = {
  hi: { type: 'लिखें या 🎤 दबाकर बोलें…', listening: 'सुन रहा है…', tapStop: 'रोकने के लिए 🎤 दबाएँ', thinking: 'Zubaan सोच रहा है…', try: 'ऐसे बोलें:' },
  bn: { type: 'লিখুন বা 🎤 টিপে বলুন…', listening: 'শুনছে…', tapStop: 'থামাতে 🎤 টিপুন', thinking: 'Zubaan ভাবছে…', try: 'এভাবে বলুন:' },
  ta: { type: 'எழுதுங்கள் அல்லது 🎤 அழுத்திப் பேசுங்கள்…', listening: 'கேட்கிறது…', tapStop: 'நிறுத்த 🎤 அழுத்தவும்', thinking: 'Zubaan யோசிக்கிறது…', try: 'இப்படிச் சொல்லுங்கள்:' },
  en: { type: 'Type, or tap 🎤 and speak…', listening: 'Listening…', tapStop: 'Tap 🎤 to stop', thinking: 'Zubaan is thinking…', try: 'Try saying:' },
};

const $ = id => document.getElementById(id);
const chat = $('chat');
let me = null, config = {}, messages = [], showEn = localStorage.getItem('zb-en') !== '0', muted = false, unlocked = false;
let pendingVoice = null; // a clip waiting for typed words (browser couldn't transcribe)
const spokenIds = new Set(), waitingAudio = new Set(), seen = new Map();
const L = () => (me ? me.language : 'en');
const ui = () => UI[L()] || UI.en;

if (embed) document.body.classList.add('embed');

// ---------------- boot ----------------
async function load() {
  const r = await fetch(`/api/state?user=${uid}`);
  if (!r.ok) { chat.innerHTML = '<p class="sys">Unknown person. <a href="/">Go back</a></p>'; $('welcome').hidden = true; return; }
  const s = await r.json();
  me = s.user; config = s.config; messages = s.messages;
  for (const m of messages) { spokenIds.add(m.id); seen.set(m.id, JSON.stringify(m)); }
  header(); welcome(); renderAll();
  if (videoMode) { $('welcome').hidden = true; unlocked = true; }
}
function header() {
  $('title').textContent = me.name[L()] || me.name.en;
  $('avatar').textContent = (me.name.en || '?')[0];
  $('lang').innerHTML = Object.entries(config.langs || {}).map(([k, v]) => `<option value="${k}" ${k === L() ? 'selected' : ''}>${v}</option>`).join('');
  $('textIn').placeholder = ui().type;
  $('enToggle').classList.toggle('on', showEn);
  renderChips();
}
function welcome() {
  const p = PEOPLE[uid] || { role: '', steps: [] };
  $('wAvatar').textContent = (me.name.en || '?')[0];
  $('wTitle').textContent = `You are ${me.name.en}`;
  $('wRole').textContent = p.role;
  $('wSteps').innerHTML = p.steps.map(s => `<li>${esc(s)}</li>`).join('');
  $('wMic').textContent = voiceMode() === 'none'
    ? 'This browser can’t understand speech. You can still type. For voice, open this page in Chrome or Edge.'
    : 'We’ll ask to use your microphone.';
}

// ---------------- live updates ----------------
async function poll() {
  try {
    const s = await (await fetch(`/api/state?user=${uid}`, { cache: 'no-store' })).json();
    if (s.user.language !== me.language) { me = { ...me, ...s.user }; config = { ...config, ...s.config }; header(); }
    for (const m of s.messages) {
      const key = JSON.stringify(m);
      if (seen.get(m.id) !== key) { seen.set(m.id, key); upsert(m); }
    }
  } catch { }
}
let pollDelay = 1500, lastChange = Date.now();
const bump = () => { lastChange = Date.now(); };
async function pollLoop() {
  if (!document.hidden) { const n = messages.length; await poll(); if (messages.length !== n) bump(); }
  const idle = Date.now() - lastChange;
  pollDelay = idle < 20000 ? 1500 : idle < 120000 ? 4000 : 10000;
  setTimeout(pollLoop, pollDelay);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { bump(); poll(); } });
function connect() {
  pollLoop();
  if (config.realtime === false) return; // serverless host: polling only
  const es = new EventSource(`/api/stream?user=${uid}`);
  es.onmessage = ev => {
    const p = JSON.parse(ev.data);
    if (p.type === 'message') { seen.set(p.message.id, JSON.stringify(p.message)); upsert(p.message); }
    else if (p.type === 'reset') location.reload();
    else if (p.type === 'user') { me = { ...me, ...p.user }; header(); }
    else if (p.type === 'config' || p.type === 'hello') { config = { ...config, ...p.config }; if (me) header(); }
  };
}

// ---------------- rendering ----------------
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ROLE = { statement: '🗣️ said the deal', confirm: '✅ agreed', counter: '✏️ changed terms', correction: '✏️ corrected', payment: '💸 payment', payment_confirm: '💸 confirmed payment' };

function upsert(m) {
  const i = messages.findIndex(x => x.id === m.id);
  if (i >= 0) messages[i] = m; else messages.push(m);
  const el = document.getElementById(m.id);
  const fresh = renderMsg(m);
  if (el) el.replaceWith(fresh); else chat.insertBefore(fresh, $('typing'));
  if (m.from === 'bot') thinking(false);
  refresh(); scrollDown();
  if (m.from === 'bot') maybeSpeak(m);
}
function renderAll() {
  chat.innerHTML = '';
  chat.appendChild(intro());
  for (const m of messages) chat.appendChild(renderMsg(m));
  const t = document.createElement('div'); t.id = 'typing'; t.className = 'msg bot'; t.hidden = true;
  t.innerHTML = '<div class="bubble typing"><i></i><i></i><i></i></div>';
  chat.appendChild(t);
  refresh(); scrollDown(true);
}
function intro() {
  const d = document.createElement('div');
  d.className = 'intro';
  const p = PEOPLE[uid] || { role: '' };
  d.innerHTML = `<div class="intro-card">🔒 Zubaan keeps a record of money promises, with both people’s voices. ${esc(p.role)}</div>`;
  return d;
}
function scrollDown(instant) { chat.scrollTo({ top: chat.scrollHeight, behavior: instant ? 'auto' : 'smooth' }); }
const time = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function renderMsg(m) {
  const el = document.createElement('div');
  el.id = m.id;
  el.className = `msg ${m.from === 'bot' ? 'bot' : 'me'}`;
  if (m.from === 'user') {
    const audio = m.audioUrl ? `<audio controls preload="none" src="${m.audioUrl}"></audio>` : m.audioDeleted ? '<div class="deleted">🗑️ voice not kept</div>' : '';
    const icon = m.voice ? '🎤 ' : '';
    el.innerHTML = `<div class="bubble">${audio}<div class="text">${icon}${esc(m.text)}</div><div class="time">${time(m.created_at)}</div></div>`;
    return el;
  }
  const enLine = showEn && m.en && m.en !== m.text;
  el.innerHTML = `
    <div class="bubble">
      <button class="speak" title="Play" aria-label="Play">🔊</button>
      ${m.reminder && m.reminder !== 'notice' ? '<div class="tag-rem">🔔 Reminder</div>' : ''}
      <div class="text" lang="${m.lang}">${esc(m.text)}</div>
      ${enLine ? `<div class="en">${esc(m.en)}</div>` : ''}
      ${m.clips?.length ? `<div class="clips">${m.clips.map(clipHtml).join('')}</div>` : ''}
      ${m.lines?.length ? `<div class="lines">${m.lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>` : ''}
      ${m.card ? cardHtml(m.card) : ''}
      <div class="time">${time(m.created_at)}</div>
    </div>
    ${m.buttons?.length ? `<div class="btns">${m.buttons.map(b => `<button data-action="${esc(b.action)}">${esc(b.label)}</button>`).join('')}</div>` : ''}`;
  el.querySelector('.speak').onclick = () => playNow(m);
  el.querySelectorAll('.btns button').forEach(b => (b.onclick = () => act(b.dataset.action, m)));
  el.querySelectorAll('[data-verify]').forEach(b => (b.onclick = () => verify(b)));
  return el;
}
function clipHtml(c) {
  return `<div class="clip"><div class="cl-top"><b>${esc(c.name)}</b><span>${ROLE[c.role] || '🎤'}</span></div>
    <audio controls preload="none" src="${c.audioUrl}"></audio>
    ${c.transcript ? `<div class="tr">“${esc(c.transcript)}”</div>` : ''}
    <div class="hash"><code title="${c.sha256}">fingerprint ${c.sha256.slice(0, 10)}…</code><button data-verify="${c.uttId}">check it’s unchanged</button></div></div>`;
}
function cardHtml(c) {
  const lb = showEn ? c.labelsEn : c.labels;
  const status = { CONFIRMED: '✅ Agreed', PARTLY_PAID: '💸 Partly paid', SETTLED: '🎉 Settled', DISPUTED: '⚠️ Disputed' }[c.status] || c.status;
  return `<div class="card">
    <div class="card-h"><span>🧾 ${esc(lb.title)}</span><span class="badge">${esc(status)}</span></div>
    <div class="amt">${esc(c.amount)}${c.monthly ? ` <small>/ ${esc(lb.monthly)}</small>` : ''}</div>
    <div class="amtw">${esc(showEn ? c.amountWordsEn : c.amountWords)}</div>
    <div class="row"><span>${esc(lb.owes)}</span><b>${esc(showEn ? c.debtorEn : c.debtor)} → ${esc(showEn ? c.creditorEn : c.creditor)}</b></div>
    ${c.due ? `<div class="row"><span>${esc(lb.due)}</span><b>${esc(showEn ? c.dueEn : c.due)}</b></div>` : ''}
    <div class="sums">${c.summaries.map(s => `<div><span class="lg">${esc(s.langName)}</span> ${esc(s.text)}</div>`).join('')}</div>
    ${c.clips?.length ? `<div class="lbl">${esc(lb.voices)}</div><div class="clips">${c.clips.map(clipHtml).join('')}</div>` : ''}
    <div class="disc">${esc(c.disclaimer.text)}${showEn ? `<br><i>${esc(c.disclaimer.en)}</i>` : ''}</div>
  </div>`;
}
// Buttons only on the newest question; suggestions only when nothing is being asked.
function waitingForAnswer() {
  let lastUser = -1; messages.forEach((m, i) => { if (m.from === 'user') lastUser = i; });
  return messages.some((m, i) => i > lastUser && m.from === 'bot' && m.buttons?.length);
}
function refresh() {
  let lastUser = -1; messages.forEach((m, i) => { if (m.from === 'user') lastUser = i; });
  messages.forEach((m, i) => { const b = document.getElementById(m.id)?.querySelector('.btns'); if (b) b.hidden = i < lastUser; });
  const last = [...messages].reverse().find(m => m.from === 'bot');
  if (last?.fallback && messages.indexOf(last) > lastUser) $('textIn').focus();
  renderChips();
}
function renderChips() {
  const p = PEOPLE[uid];
  const box = $('chips');
  if (!p || !me || waitingForAnswer() || rec) { box.hidden = true; return; }
  box.innerHTML = `<span class="chips-l">${esc(ui().try)}</span>` + p.say.map(s => `<button type="button">${esc(s)}</button>`).join('');
  box.querySelectorAll('button').forEach(b => (b.onclick = () => sendText(b.textContent)));
  box.hidden = false;
}
function thinking(on) {
  const t = $('typing'); if (!t) return;
  t.hidden = !on;
  clearTimeout(thinking.tm);
  if (on) { thinking.tm = setTimeout(() => (t.hidden = true), 30000); scrollDown(); }
}
async function verify(btn) {
  btn.textContent = '…';
  const r = await (await fetch(`/api/verify/${btn.dataset.verify}`)).json();
  btn.textContent = r.ok ? '✓ unchanged' : '✗ changed';
  btn.className = r.ok ? 'ok' : 'bad';
}
function toast(msg, ms = 4500) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.tm); toast.tm = setTimeout(() => (t.hidden = true), ms);
}

// ---------------- actions ----------------
async function post(url, body) {
  bump();
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status);
  } catch { thinking(false); toast('Couldn’t reach Zubaan. Check your internet and try again.'); }
  poll();
}
async function act(action, m) {
  if (action === 'repeat') return playNow(m);
  thinking(true);
  await post('/api/act', { user: uid, action });
}
async function sendText(text) {
  text = text.trim(); if (!text) return;
  thinking(true);
  if (pendingVoice) { const v = pendingVoice; pendingVoice = null; $('hint').hidden = true; v.browserTranscript = text; return post('/api/voice', v); }
  await post('/api/say', { user: uid, text });
}
$('composer').onsubmit = e => { e.preventDefault(); const t = $('textIn').value; $('textIn').value = ''; toggleSend(); sendText(t); };
$('textIn').oninput = toggleSend;
function toggleSend() { const has = !!$('textIn').value.trim(); $('send').hidden = !has; $('mic').hidden = has; }
$('lang').onchange = e => post('/api/admin/lang', { user: uid, lang: e.target.value });
$('enToggle').onclick = () => { showEn = !showEn; localStorage.setItem('zb-en', showEn ? '1' : '0'); header(); renderAll(); };
$('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? '🔇' : '🔊'; if (muted) { speechSynthesis.cancel(); currentAudio?.pause(); } };

// ---------------- playback ----------------
let currentAudio = null;
const withAudioLock = fn => (navigator.locks ? navigator.locks.request('zubaan-audio', fn) : fn());
function maybeSpeak(m) {
  if (spokenIds.has(m.id)) { if (waitingAudio.has(m.id) && m.tts !== 'pending') { waitingAudio.delete(m.id); queuePlay(m); } return; }
  spokenIds.add(m.id);
  if (m.tts === 'pending') { waitingAudio.add(m.id); return; }
  queuePlay(m);
}
function queuePlay(m) { if (!muted && unlocked && !rec) withAudioLock(() => play(m)); }
function playNow(m) { if (!unlocked) start(); withAudioLock(() => play(m)); }
function play(m) {
  return new Promise(resolve => {
    const el = document.getElementById(m.id);
    el?.classList.add('speaking');
    const done = () => { el?.classList.remove('speaking'); resolve(); };
    if (m.audioUrl) { currentAudio = new Audio(m.audioUrl); currentAudio.onended = done; currentAudio.onerror = done; currentAudio.play().catch(done); return; }
    if (!('speechSynthesis' in window)) return done();
    const voices = speechSynthesis.getVoices();
    const u = new SpeechSynthesisUtterance(m.text);
    u.lang = BCP[m.lang] || 'hi-IN';
    const v = voices.find(v => v.lang === u.lang) || voices.find(v => v.lang.replace('_', '-').startsWith(m.lang));
    if (!v && voices.length) { // no voice for this language on this phone: read the English subtitle instead
      if (!m.en) return done();
      u.text = m.en; u.lang = 'en-IN';
      const ev = voices.find(x => /en[-_]IN/.test(x.lang)) || voices.find(x => x.lang.startsWith('en'));
      if (ev) u.voice = ev;
    } else if (v) u.voice = v;
    u.rate = 0.95; u.onend = done; u.onerror = done;
    setTimeout(done, 25000);
    speechSynthesis.speak(u);
  });
}
async function start() {
  unlocked = true;
  $('welcome').hidden = true;
  try { const a = new Audio(); a.play().catch(() => {}); } catch { }
  if ('speechSynthesis' in window) { speechSynthesis.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
  // ask for the microphone now, so the first tap on 🎤 just works
  if (voiceMode() !== 'none' && navigator.mediaDevices?.getUserMedia) {
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); }
    catch { toast('Microphone is blocked. Allow it from the 🔒 icon next to the address, or just type.', 7000); }
  }
}
$('startBtn').onclick = start;
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};

// ---------------- voice ----------------
// 'server': record a clip, the server transcribes it (Sarvam key set)
// 'both':   record a clip and let the browser transcribe at the same time (desktop Chrome/Edge/Safari)
// 'words':  browser transcription only (Android can't share the mic), no clip kept
// 'none':   this browser can't do speech: type instead
// Brave and Opera expose the speech API but have no speech service behind it, so it always fails.
const brokenSR = !!navigator.brave || /\bOPR\/|\bOpera\b/.test(navigator.userAgent);
function voiceMode() {
  if (!window.isSecureContext) return 'none';
  if (config.stt === 'sarvam' || config.stt === 'gateway') {
    if (!navigator.mediaDevices?.getUserMedia) return 'none';
    return SR && !brokenSR && !isAndroid ? 'both' : 'server'; // server transcribes; browser only shows live words
  }
  if (!SR || brokenSR) return 'none';
  return isAndroid ? 'words' : 'both';
}

let rec = null, maxTimer = null, tick = null, holdTimer = null;
const micBtn = $('mic');
micBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  if (!unlocked) start();
  if (rec) return stopRec();
  startRec();
  holdTimer = performance.now();
});
micBtn.addEventListener('pointerup', () => { if (rec && performance.now() - holdTimer > 600) stopRec(); }); // held down: release sends
micBtn.addEventListener('contextmenu', e => e.preventDefault());
$('cancelRec').onclick = () => stopRec(true);

async function startRec() {
  const mode = voiceMode();
  if (mode === 'none') {
    toast(window.isSecureContext ? (brokenSR ? 'Brave and Opera can’t turn speech into text. Open this page in Chrome or Edge for voice, or type your message.' : 'This browser can’t understand speech. Open the page in Chrome or Edge, or type your message.') : 'Voice needs a secure (https) link. Type your message instead.', 6000);
    $('textIn').focus(); return;
  }
  speechSynthesis?.cancel(); currentAudio?.pause();
  const r = { mode, t0: performance.now(), chunks: [], live: '' };
  rec = r;
  if (mode === 'server' || mode === 'both') {
    try {
      r.stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } });
    } catch { rec = null; toast('Microphone is blocked. Allow it from the 🔒 icon next to the address, or type instead.', 7000); return; }
    if (rec !== r) { r.stream.getTracks().forEach(t => t.stop()); return; }
    r.ctx = new AudioContext();
    const src = r.ctx.createMediaStreamSource(r.stream);
    r.proc = r.ctx.createScriptProcessor(4096, 1, 1);
    r.proc.onaudioprocess = ev => r.chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
    const sink = r.ctx.createGain(); sink.gain.value = 0;
    src.connect(r.proc); r.proc.connect(sink); sink.connect(r.ctx.destination);
    r.sr = r.ctx.sampleRate;
  }
  if (mode === 'both' || mode === 'words') r.recog = startRecognition(r);
  document.body.classList.add('recording');
  $('recbar').hidden = false; $('composer').classList.add('rec');
  $('recState').textContent = ui().listening; $('live').textContent = ui().tapStop;
  renderChips();
  maxTimer = setTimeout(() => stopRec(), 60000); // cap at 60 s
  tick = setInterval(() => { $('timer').textContent = `${Math.floor((performance.now() - r.t0) / 1000)}s`; }, 250);
}

function startRecognition(r) {
  const s = new SR();
  s.lang = BCP[L()] || 'hi-IN';
  s.continuous = true; s.interimResults = true; s.maxAlternatives = 1;
  let final = '', done;
  r.ended = new Promise(res => (done = res));
  s.onresult = e => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) final += e.results[i][0].transcript + ' ';
      else interim += e.results[i][0].transcript;
    }
    r.live = (final + interim).trim();
    if (rec === r && r.live) $('live').textContent = r.live;
  };
  s.onerror = e => {
    r.error = e.error;
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Microphone is blocked. Allow it from the 🔒 icon next to the address, or type instead.', 7000);
    else if (e.error === 'network') toast('Speech recognition couldn’t reach its service. Use Chrome or Edge with internet, or type instead.', 6000);
    else if (e.error === 'audio-capture') toast('No microphone found. On Windows check Settings → Privacy & security → Microphone, or type instead.', 8000);
    else if (e.error === 'language-not-supported') toast('This browser can’t recognise this language. Try Chrome, or type.', 6000);
  };
  s.onend = () => done();
  try { s.start(); } catch { done(); }
  r.text = () => (final.trim() || r.live || '').trim();
  r.stopRecog = () => { try { s.stop(); } catch { } };
  return s;
}

async function stopRec(cancel = false) {
  const r = rec; if (!r) return;
  rec = null; clearTimeout(maxTimer); clearInterval(tick);
  document.body.classList.remove('recording');
  $('recbar').hidden = true; $('composer').classList.remove('rec'); $('timer').textContent = '0s';
  r.stopRecog?.();
  if (r.proc) { r.proc.disconnect(); r.stream.getTracks().forEach(t => t.stop()); await r.ctx.close(); }
  const durationMs = Math.round(performance.now() - r.t0);
  if (cancel) { renderChips(); return; }
  if (r.recog) await Promise.race([r.ended, new Promise(s => setTimeout(s, 2500))]);
  const transcript = r.text ? r.text() : '';
  renderChips();

  let payload;
  if (r.mode === 'words') {
    // no clip on Android: judge the clip by whether words were heard
    payload = { user: uid, audio: null, browserTranscript: transcript, metrics: transcript ? { durationMs: Math.max(durationMs, 1000), speechRatio: 0.6, snrDb: 20, source: 'words' } : { durationMs, speechRatio: 0, snrDb: 0, source: 'words' } };
    if (!transcript && r.error === 'no-speech') payload.metrics.durationMs = Math.min(durationMs, 900);
  } else {
    const raw = concat(r.chunks);
    const pcm = resample(raw, r.sr, 16000);
    const { metrics, trimmed } = analyse(pcm, 16000);
    payload = { user: uid, metrics, audio: metrics.tooShort ? null : wavBase64(trimmed, 16000), browserTranscript: transcript };
    if (r.mode === 'both' && config.stt === 'browser' && !transcript && !metrics.tooShort && metrics.speechRatio >= 0.12 && metrics.snrDb >= 6) {
      // heard a voice but the browser couldn't turn it into words: keep the clip, ask for the words
      pendingVoice = payload;
      $('hint').hidden = false;
      $('hint').textContent = 'Didn’t catch the words. Type what you said and your voice clip goes with it.';
      $('textIn').focus();
      return;
    }
  }
  thinking(true);
  await post('/api/voice', payload);
}

function concat(chunks) { const n = chunks.reduce((s, c) => s + c.length, 0); const out = new Float32Array(n); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; } return out; }
function resample(x, from, to) {
  if (from === to) return x;
  const ratio = from / to, n = Math.floor(x.length / ratio), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = i * ratio, i0 = Math.floor(p), f = p - i0; out[i] = (x[i0] || 0) * (1 - f) + (x[i0 + 1] || 0) * f; }
  return out;
}
// Frame energies -> speech ratio, SNR estimate, and silence-trimmed audio.
function analyse(x, sr) {
  const F = Math.round(sr * 0.03), frames = [];
  for (let i = 0; i + F <= x.length; i += F) { let s = 0; for (let j = i; j < i + F; j++) s += x[j] * x[j]; frames.push(Math.sqrt(s / F)); }
  const durationMs = Math.round((x.length / sr) * 1000);
  if (!frames.length) return { metrics: { durationMs, speechRatio: 0, snrDb: 0, tooShort: true }, trimmed: x };
  const sorted = [...frames].sort((a, b) => a - b);
  const q = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const floor = Math.max(q(0.1), 1e-4), thr = Math.max(floor * 3.2, 0.006);
  const speech = frames.map(e => e > thr);
  const ratio = speech.filter(Boolean).length / frames.length;
  const snrDb = 20 * Math.log10(Math.max(q(0.9), 1e-4) / floor);
  const first = speech.indexOf(true), last = speech.lastIndexOf(true);
  let trimmed = x;
  if (first >= 0) { const pad = 7; trimmed = x.slice(Math.max(0, first - pad) * F, Math.min(frames.length, last + 1 + pad) * F); }
  return { metrics: { durationMs, trimmedMs: Math.round((trimmed.length / sr) * 1000), speechRatio: +ratio.toFixed(3), snrDb: +snrDb.toFixed(1), tooShort: durationMs < 1000 }, trimmed };
}
function wavBase64(samples, sr) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  const bytes = new Uint8Array(buf); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

await load();
connect();
