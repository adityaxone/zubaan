// Zubaan phone client: chat view, hold-to-talk recorder (16 kHz WAV, trimmed, with
// noise metrics), live updates over SSE, and voice playback (Sarvam audio or the
// browser's own speech synthesis).
const uid = location.pathname.split('/')[2];
const embed = new URLSearchParams(location.search).has('embed');
const BCP = { hi: 'hi-IN', bn: 'bn-IN', ta: 'ta-IN', en: 'en-IN' };
const MIC_LABEL = {
  hi: ['बोलने के लिए दबाकर रखें', 'छोड़ें तो भेजें', 'रोकने के लिए टैप करें'],
  bn: ['বলতে চেপে ধরুন', 'ছাড়লে পাঠানো হবে', 'থামাতে ট্যাপ করুন'],
  ta: ['பேச அழுத்திப் பிடியுங்கள்', 'விட்டால் அனுப்பப்படும்', 'நிறுத்த தட்டுங்கள்'],
  en: ['Hold to talk', 'Release to send', 'Tap to stop'],
};
const TYPE_HINT = { hi: 'यहाँ लिखिए…', bn: 'এখানে লিখুন…', ta: 'இங்கே எழுதுங்கள்…', en: 'Type here…' };

const $ = id => document.getElementById(id);
const chat = $('chat');
let me = null, config = {}, messages = [], showEn = localStorage.getItem('zb-en') === '1', muted = false, unlocked = false;
let pendingVoice = null; // voice clip waiting for a typed transcript (browser STT unavailable)
const spokenIds = new Set();
const waitingAudio = new Set();

if (embed) document.body.classList.add('embed');
if (new URLSearchParams(location.search).has('video')) { $('unlock').hidden = true; showEn = true; }
$('enToggle').classList.toggle('on', showEn);

// ---------------- boot ----------------
async function load() {
  const r = await fetch(`/api/state?user=${uid}`);
  if (!r.ok) { chat.innerHTML = '<p class="sys">Unknown user.</p>'; return; }
  const s = await r.json();
  me = s.user; config = s.config; messages = s.messages;
  for (const m of messages) { spokenIds.add(m.id); seen.set(m.id, JSON.stringify(m)); } // don't replay history
  header(); renderAll();
}
function header() {
  const L = me.language;
  $('title').textContent = me.name[L] || me.name.en;
  $('avatar').textContent = (me.name.en || '?')[0];
  const modes = `${config.stt === 'sarvam' ? 'Sarvam STT' : 'browser STT'} · ${config.tts === 'sarvam' ? 'Sarvam voice' : 'browser voice'} · ${config.llm === 'claude' ? 'Claude' : 'rules'}`;
  $('sub').textContent = `${me.phone} · ${modes}`;
  const sel = $('lang');
  sel.innerHTML = Object.entries(config.langs || {}).map(([k, v]) => `<option value="${k}" ${k === L ? 'selected' : ''}>${v}</option>`).join('');
  $('micLabel').textContent = MIC_LABEL[L][0];
  $('textIn').placeholder = TYPE_HINT[L];
}

// Backup for networks/tunnels that buffer the live stream: poll for changes.
const seen = new Map();
async function poll() {
  try {
    const s = await (await fetch(`/api/state?user=${uid}`, { cache: 'no-store' })).json();
    if (s.user.language !== me.language) { me = { ...me, ...s.user }; config = { ...config, ...s.config }; header(); }
    for (const m of s.messages) {
      const key = JSON.stringify(m);
      if (seen.get(m.id) !== key) { seen.set(m.id, key); const cur = messages.find(x => x.id === m.id); if (!cur || JSON.stringify(cur) !== key) upsert(m); }
    }
  } catch { }
}

// Poll fast while things are happening, then slow down when nothing changes.
let pollDelay = 1500, lastChange = Date.now();
const bump = () => { pollDelay = 1500; lastChange = Date.now(); };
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
    if (p.type === 'message') seen.set(p.message.id, JSON.stringify(p.message));
    if (p.type === 'message') upsert(p.message);
    else if (p.type === 'reset') location.reload();
    else if (p.type === 'user') { me = { ...me, ...p.user }; header(); }
    else if (p.type === 'config' || p.type === 'hello') { config = { ...config, ...p.config }; if (me) header(); }
  };
}

// ---------------- rendering ----------------
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ROLE = { statement: '🗣️', confirm: '✅', counter: '✏️', correction: '✏️', payment: '💸', payment_confirm: '💸' };

function upsert(m) {
  const i = messages.findIndex(x => x.id === m.id);
  if (i >= 0) messages[i] = m; else messages.push(m);
  const el = document.getElementById(m.id);
  const fresh = renderMsg(m);
  if (el) el.replaceWith(fresh); else chat.appendChild(fresh);
  refreshButtons();
  scrollDown();
  if (m.from === 'bot') maybeSpeak(m);
}
function renderAll() { chat.innerHTML = ''; for (const m of messages) chat.appendChild(renderMsg(m)); refreshButtons(); scrollDown(true); }
function scrollDown(instant) { chat.scrollTo({ top: chat.scrollHeight, behavior: instant ? 'auto' : 'smooth' }); }

function renderMsg(m) {
  const el = document.createElement('div');
  el.id = m.id;
  el.className = `msg ${m.from === 'bot' ? 'bot' : 'me'}`;
  const time = new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (m.from === 'user') {
    const audio = m.audioUrl ? `<audio controls preload="none" src="${m.audioUrl}"></audio>` : m.audioDeleted ? '<div class="deleted">🗑️ voice not kept</div>' : '';
    const icon = m.voice ? (m.simulated ? '🧪' : '🎙️') : m.action ? '' : '⌨️';
    el.innerHTML = `<div class="bubble">${audio}<div class="text">${icon} ${esc(m.text)}</div><div class="time">${time}</div></div>`;
    return el;
  }
  const showEnLine = showEn && m.en && m.en !== m.text;
  el.innerHTML = `
    <div class="bubble">
      <div class="voice"><button class="play" title="Play">▶</button><div class="wave">${'<i></i>'.repeat(18)}</div></div>
      <div class="text" lang="${m.lang}">${esc(m.text)}</div>
      ${showEnLine ? `<div class="en">${esc(m.en)}</div>` : ''}
      ${m.clips?.length ? `<div class="clips">${m.clips.map(clipHtml).join('')}</div>` : ''}
      ${m.lines?.length ? `<div class="lines">${m.lines.map(l => `<div>${esc(l)}</div>`).join('')}</div>` : ''}
      ${m.card ? cardHtml(m.card) : ''}
      <div class="time">${m.reminder && m.reminder !== 'notice' ? '🔔 ' : ''}${time}</div>
    </div>
    ${m.buttons?.length ? `<div class="btns">${m.buttons.map(b => `<button data-action="${esc(b.action)}">${esc(b.label)}</button>`).join('')}</div>` : ''}`;
  el.querySelector('.play').onclick = () => playNow(m);
  el.querySelectorAll('.btns button').forEach(b => (b.onclick = () => act(b.dataset.action, m)));
  el.querySelectorAll('[data-verify]').forEach(b => (b.onclick = () => verify(b)));
  return el;
}
function clipHtml(c) {
  return `<div class="clip"><div class="cl-top"><b>${ROLE[c.role] || '🎙️'} ${esc(c.name)}</b><span>${new Date(c.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>
    <audio controls preload="none" src="${c.audioUrl}"></audio>
    ${c.transcript ? `<div class="tr">“${esc(c.transcript)}”</div>` : ''}
    <div class="hash"><code title="${c.sha256}">sha256 ${c.sha256.slice(0, 12)}…</code><button data-verify="${c.uttId}">verify</button></div></div>`;
}
function cardHtml(c) {
  const lb = showEn ? c.labelsEn : c.labels;
  const status = { CONFIRMED: '✅', PARTLY_PAID: '💸', SETTLED: '🎉', DISPUTED: '⚠️' }[c.status] || '';
  return `<div class="card">
    <div class="card-h"><span>🧾 ${esc(lb.title)}</span><span class="badge">${status} ${esc(c.status)}</span></div>
    <div class="amt">${esc(c.amount)}${c.monthly ? ` <small>/ ${esc(lb.monthly)}</small>` : ''}</div>
    <div class="amtw">${esc(showEn ? c.amountWordsEn : c.amountWords)}</div>
    <div class="row"><span>${esc(lb.owes)}</span><b>${esc(showEn ? c.debtorEn : c.debtor)} → ${esc(showEn ? c.creditorEn : c.creditor)}</b></div>
    ${c.due ? `<div class="row"><span>${esc(lb.due)}</span><b>${esc(showEn ? c.dueEn : c.due)}</b></div>` : ''}
    <div class="sums">${c.summaries.map(s => `<div><span class="lg">${esc(s.langName)}</span> ${esc(s.text)}</div>`).join('')}</div>
    ${c.clips?.length ? `<div class="lbl">${esc(lb.voices)}</div><div class="clips">${c.clips.map(clipHtml).join('')}</div>` : ''}
    <div class="disc">${esc(c.disclaimer.text)}${showEn ? `<br><i>${esc(c.disclaimer.en)}</i>` : ''}</div>
  </div>`;
}
function refreshButtons() {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.from === 'user') lastUser = i; });
  messages.forEach((m, i) => {
    const el = document.getElementById(m.id);
    const b = el?.querySelector('.btns');
    if (b) b.hidden = i < lastUser;
  });
  const last = [...messages].reverse().find(m => m.from === 'bot');
  const fb = last && last.fallback && messages.indexOf(last) > lastUser;
  if (fb) $('textForm').hidden = false;
}
async function verify(btn) {
  btn.textContent = '…';
  const r = await (await fetch(`/api/verify/${btn.dataset.verify}`)).json();
  btn.textContent = r.ok ? '✓ unchanged' : '✗ changed';
  btn.className = r.ok ? 'ok' : 'bad';
}

// ---------------- actions ----------------
async function act(action, m) {
  if (action === 'repeat') return playNow(m);
  await post('/api/act', { user: uid, action });
}
async function post(url, body) {
  bump();
  try { await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch (e) { console.error(e); }
}
$('lang').onchange = e => post('/api/admin/lang', { user: uid, lang: e.target.value });
$('enToggle').onclick = () => { showEn = !showEn; localStorage.setItem('zb-en', showEn ? '1' : '0'); $('enToggle').classList.toggle('on', showEn); renderAll(); };
$('mute').onclick = () => { muted = !muted; $('mute').textContent = muted ? '🔇' : '🔊'; if (muted) { speechSynthesis.cancel(); currentAudio?.pause(); } };
$('kbd').onclick = () => { $('textForm').hidden = !$('textForm').hidden; if (!$('textForm').hidden) $('textIn').focus(); };
$('textForm').onsubmit = async e => {
  e.preventDefault();
  const text = $('textIn').value.trim();
  if (!text) return;
  $('textIn').value = '';
  if (pendingVoice) { const v = pendingVoice; pendingVoice = null; $('fallbackHint').hidden = true; v.browserTranscript = text; await post('/api/voice', v); return; }
  await post('/api/say', { user: uid, text });
};

// ---------------- playback ----------------
let currentAudio = null;
function withAudioLock(fn) { return navigator.locks ? navigator.locks.request('zubaan-audio', fn) : fn(); }
function maybeSpeak(m) {
  if (spokenIds.has(m.id)) { if (waitingAudio.has(m.id) && m.tts !== 'pending') { waitingAudio.delete(m.id); queuePlay(m); } return; }
  spokenIds.add(m.id);
  if (m.tts === 'pending') { waitingAudio.add(m.id); return; }
  queuePlay(m);
}
function queuePlay(m) { if (!muted && unlocked) withAudioLock(() => play(m)); }
function playNow(m) { if (!unlocked) unlock(); withAudioLock(() => play(m)); }
function play(m) {
  return new Promise(resolve => {
    const el = document.getElementById(m.id);
    el?.classList.add('speaking');
    const done = () => { el?.classList.remove('speaking'); resolve(); };
    if (m.audioUrl) {
      currentAudio = new Audio(m.audioUrl);
      currentAudio.onended = done; currentAudio.onerror = done;
      currentAudio.play().catch(done);
      return;
    }
    if (!('speechSynthesis' in window)) return done();
    const u = new SpeechSynthesisUtterance(m.text);
    u.lang = BCP[m.lang] || 'hi-IN';
    const v = speechSynthesis.getVoices().find(v => v.lang === u.lang) || speechSynthesis.getVoices().find(v => v.lang.startsWith(m.lang));
    if (!v && m.lang !== 'hi') return done(); // no voice for this language on this device: caption only
    if (v) u.voice = v;
    u.rate = 0.95;
    u.onend = done; u.onerror = done;
    setTimeout(done, 20000);
    speechSynthesis.speak(u);
  });
}
function unlock() {
  unlocked = true;
  $('unlock').hidden = true;
  try { const a = new Audio(); a.play().catch(() => {}); } catch { }
  if ('speechSynthesis' in window) { speechSynthesis.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
}
$('unlockBtn').onclick = unlock;

// ---------------- recording ----------------
let rec = null, toggleMode = false, maxTimer = null, tick = null;
const micBtn = $('mic');

micBtn.addEventListener('pointerdown', async e => {
  e.preventDefault();
  if (!unlocked) unlock();
  if (toggleMode && rec) { toggleMode = false; return stopRec(); }
  micBtn.setPointerCapture(e.pointerId);
  await startRec();
});
micBtn.addEventListener('pointerup', () => {
  if (!rec) return;
  if (performance.now() - rec.t0 < 350) { toggleMode = true; $('micLabel').textContent = MIC_LABEL[me.language][2]; return; }
  if (!toggleMode) stopRec();
});
micBtn.addEventListener('contextmenu', e => e.preventDefault());

async function startRec() {
  if (rec) return;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    alert('Microphone not available. On a phone, open this page over HTTPS. You can also type instead.');
    $('textForm').hidden = false;
    return;
  }
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = [];
  proc.onaudioprocess = ev => chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
  const sink = ctx.createGain(); sink.gain.value = 0;
  src.connect(proc); proc.connect(sink); sink.connect(ctx.destination);
  rec = { stream, ctx, proc, chunks, t0: performance.now(), sr: ctx.sampleRate, recog: startRecognition() };
  micBtn.classList.add('rec');
  $('micLabel').textContent = MIC_LABEL[me.language][1];
  maxTimer = setTimeout(() => { toggleMode = false; stopRec(); }, 60000); // cap at 60 s
  tick = setInterval(() => { $('timer').textContent = `${Math.floor((performance.now() - rec.t0) / 1000)}s`; }, 250);
}

async function stopRec() {
  const r = rec; if (!r) return;
  rec = null; clearTimeout(maxTimer); clearInterval(tick);
  $('timer').textContent = '';
  micBtn.classList.remove('rec');
  $('micLabel').textContent = MIC_LABEL[me.language][0];
  r.proc.disconnect(); r.stream.getTracks().forEach(t => t.stop());
  await r.ctx.close();
  const raw = concat(r.chunks);
  const pcm = resample(raw, r.sr, 16000);
  const { metrics, trimmed } = analyse(pcm, 16000);
  const transcript = r.recog ? await r.recog.finish() : '';
  const payload = { user: uid, metrics, audio: metrics.tooShort ? null : wavBase64(trimmed, 16000), browserTranscript: transcript };
  const needsTyping = config.stt === 'browser' && !transcript && !metrics.tooShort && metrics.speechRatio >= 0.12 && metrics.snrDb >= 6;
  if (needsTyping) {
    // this browser couldn't transcribe: keep the clip and ask for the words
    pendingVoice = payload;
    $('textForm').hidden = false;
    $('fallbackHint').hidden = false;
    $('fallbackHint').textContent = 'Speech recognition isn’t available in this browser. Type what you said and the voice clip will be sent with it.';
    $('textIn').focus();
    return;
  }
  await post('/api/voice', payload);
}

function startRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR || config.stt !== 'browser') return null;
  const r = new SR();
  r.lang = BCP[me.language] || 'hi-IN';
  r.continuous = true; r.interimResults = false; r.maxAlternatives = 1;
  let text = '', done;
  const ended = new Promise(res => (done = res));
  r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text += e.results[i][0].transcript + ' '; };
  r.onend = () => done(); r.onerror = () => done();
  try { r.start(); } catch { done(); }
  return { finish: async () => { try { r.stop(); } catch { } await Promise.race([ended, new Promise(s => setTimeout(s, 2500))]); return text.trim(); } };
}

function concat(chunks) {
  const n = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Float32Array(n); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
function resample(x, from, to) {
  if (from === to) return x;
  const ratio = from / to, n = Math.floor(x.length / ratio), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio, i0 = Math.floor(p), f = p - i0;
    out[i] = (x[i0] || 0) * (1 - f) + (x[i0 + 1] || 0) * f;
  }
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
  const floor = Math.max(q(0.1), 1e-4);
  const thr = Math.max(floor * 3.2, 0.006);
  const speech = frames.map(e => e > thr);
  const ratio = speech.filter(Boolean).length / frames.length;
  const snrDb = 20 * Math.log10(Math.max(q(0.9), 1e-4) / floor);
  const first = speech.indexOf(true), last = speech.lastIndexOf(true);
  let trimmed = x;
  if (first >= 0) { const pad = 7; trimmed = x.slice(Math.max(0, first - pad) * F, Math.min(frames.length, last + 1 + pad) * F); }
  return { metrics: { durationMs, trimmedMs: Math.round((trimmed.length / sr) * 1000), speechRatio: +ratio.toFixed(3), snrDb: +snrDb.toFixed(1), peakRms: +q(1).toFixed(4), tooShort: durationMs < 1000 }, trimmed };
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
