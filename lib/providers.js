// One interface for speech-to-text, text-to-speech and the LLM, so each can be swapped.
//   sttMode(): 'sarvam' | 'gateway' | 'browser'   (browser = Web Speech API or typed transcript)
//   ttsMode(): 'sarvam' | 'gateway' | 'browser'   (browser = speechSynthesis on the phone)
//   llmMode(): 'claude' | 'gateway' | 'rules'
// 'gateway' = Vercel AI Gateway. On a Vercel deployment it signs in with the
// deployment's own OIDC token, so no API keys are needed.
// MOCK_PROVIDERS=true forces the offline modes regardless of keys (demo-day insurance).
import * as S from './store.js';
import { BCP47 } from './i18n.js';
import { FESTIVALS } from './dates.js';

const env = k => process.env[k] || '';
// The Demo controls toggle is stored with the data, so it holds across instances.
export const isMock = () => { const o = S.db()?.mockOverride; return o === true || o === false ? o : env('MOCK_PROVIDERS') === 'true'; };
export const setMock = v => { S.db().mockOverride = v; S.save(); };
let requestToken = '';
export const setRequestToken = t => { if (t) requestToken = t; };
const gatewayToken = () => requestToken || env('VERCEL_OIDC_TOKEN') || env('AI_GATEWAY_API_KEY');
// The gateway only works once the Vercel account can be billed (a card on file).
// Check that once per instance (and again every 10 minutes) with a 1-token call;
// until it answers, and if it refuses, use the browser and the rules instead.
let gatewayOk = null, checkedAt = 0, checking = null;
export async function checkGateway() {
  if (!gatewayToken() || isMock()) return false;
  if (gatewayOk !== null && Date.now() - checkedAt < 600000) return gatewayOk;
  checking ||= fetch(`${GW}/v1/chat/completions`, {
    method: 'POST', headers: gwHeaders(), signal: AbortSignal.timeout(6000),
    body: JSON.stringify({ model: 'anthropic/claude-haiku-5.5', max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
  }).then(async r => {
    gatewayOk = r.ok;
    if (!r.ok) S.logEvent(null, 'provider_error', { stage: 'gateway', error: `${r.status}: ${(await r.text()).slice(0, 200)}` });
  }).catch(() => { gatewayOk = false; }).finally(() => { checkedAt = Date.now(); checking = null; });
  await checking;
  return gatewayOk;
}
const pick = key => (isMock() ? null : env(key) ? 'key' : gatewayToken() && gatewayOk ? 'gateway' : null);
export const sttMode = () => ({ key: 'sarvam', gateway: 'gateway' }[pick('SARVAM_API_KEY')] || 'browser');
export const ttsMode = () => ({ key: 'sarvam', gateway: 'gateway' }[pick('SARVAM_API_KEY')] || 'browser');
export const llmMode = () => ({ key: 'claude', gateway: 'gateway' }[pick('ANTHROPIC_API_KEY')] || 'rules');
export const status = () => ({ mock: isMock(), stt: sttMode(), tts: ttsMode(), llm: llmMode(), gateway: gatewayToken() ? (gatewayOk === null ? 'unchecked' : gatewayOk ? 'on' : 'needs-billing') : 'off' });

const SARVAM = 'https://api.sarvam.ai';
const GW = 'https://ai-gateway.vercel.sh';
const gwHeaders = extra => ({ Authorization: `Bearer ${gatewayToken()}`, 'content-type': 'application/json', 'ai-gateway-protocol-version': '0.0.1', ...extra });
const ISO3 = { hin: 'hi', ben: 'bn', tam: 'ta', eng: 'en' };

// ---------- AI Gateway speech-to-text (ElevenLabs Scribe: strong on Indian and code-mixed speech) ----------
async function gatewaySTT(wavBuffer) {
  const res = await fetch(`${GW}/v4/ai/transcription-model`, {
    method: 'POST',
    headers: gwHeaders({ 'ai-transcription-model-specification-version': '4', 'ai-model-id': env('ZUBAAN_STT_MODEL') || 'elevenlabs/scribe-v2' }),
    body: JSON.stringify({ audio: wavBuffer.toString('base64'), mediaType: 'audio/wav' }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Gateway STT ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  if (!j.text) throw new Error('Gateway STT returned no text: ' + JSON.stringify(j).slice(0, 200));
  const lang = (j.language || '').toLowerCase();
  return { transcript: j.text || '', language: ISO3[lang] || (lang.length === 2 ? lang : null), confidence: null };
}

// ---------- AI Gateway text-to-speech (ElevenLabs v3: Hindi, Bengali, Tamil, English) ----------
async function gatewayTTS(text, lang, id) {
  const body = { text: text.slice(0, 1500), voice: env('ZUBAAN_TTS_VOICE') || 'JBFqnCBsd6RMkjVDRZzb', outputFormat: 'mp3', language: lang };
  const call = b => fetch(`${GW}/v4/ai/speech-model`, {
    method: 'POST',
    headers: gwHeaders({ 'ai-speech-model-specification-version': '4', 'ai-model-id': env('ZUBAAN_TTS_MODEL') || 'elevenlabs/eleven-v3' }),
    body: JSON.stringify(b), signal: AbortSignal.timeout(25000),
  });
  let res = await call(body);
  if (res.status === 400) { const { language, ...rest } = body; res = await call(rest); }
  if (!res.ok) throw new Error(`Gateway TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  if (!j.audio) throw new Error('Gateway TTS returned no audio');
  return S.saveAudio(`tts_${id}`, Buffer.from(j.audio, 'base64'), 'mp3');
}

// ---------- Sarvam speech-to-text (handles code-mixed Indian speech) ----------
export async function stt(wavBuffer) {
  if (sttMode() === 'gateway') return gatewaySTT(wavBuffer);
  const form = new FormData();
  form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'clip.wav');
  form.append('model', env('SARVAM_STT_MODEL') || 'saarika:v2.5');
  form.append('language_code', 'unknown'); // auto-detect, don't force one language
  const res = await fetch(`${SARVAM}/speech-to-text`, {
    method: 'POST', headers: { 'api-subscription-key': env('SARVAM_API_KEY') }, body: form,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Sarvam STT ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return {
    transcript: j.transcript || '',
    language: (j.language_code || '').slice(0, 2) || null,
    confidence: typeof j.language_probability === 'number' ? j.language_probability : null,
  };
}

// ---------- Sarvam text-to-speech ----------
export async function tts(text, lang, id) {
  if (ttsMode() === 'gateway') return gatewayTTS(text, lang, id);
  const res = await fetch(`${SARVAM}/text-to-speech`, {
    method: 'POST',
    headers: { 'api-subscription-key': env('SARVAM_API_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({
      text: text.slice(0, 1500),
      target_language_code: BCP47[lang] || 'hi-IN',
      model: env('SARVAM_TTS_MODEL') || 'bulbul:v2',
      speaker: env('SARVAM_TTS_SPEAKER') || 'anushka',
      pace: 0.95,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Sarvam TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const b64 = (j.audios || [])[0];
  if (!b64) throw new Error('Sarvam TTS returned no audio');
  return S.saveAudio(`tts_${id}`, Buffer.from(b64, 'base64'));
}

// ---------- Claude extraction ----------
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['intent', 'deal_type', 'speaker_role', 'counterparty_name', 'amount_inr', 'due_date', 'date_phrase', 'note', 'leave_days_per_month', 'yes_no', 'field', 'language_request'],
  properties: {
    intent: { type: 'string', enum: ['new_deal', 'payment', 'query', 'dispute', 'answer', 'yes_no', 'change_language', 'harsh_request', 'repeat', 'cancel', 'other'] },
    deal_type: { type: 'string', enum: ['UDHAAR', 'KAAM', 'SAUDA', 'NONE'] },
    speaker_role: { type: 'string', enum: ['creditor', 'debtor', 'unknown'] },
    counterparty_name: { type: 'string' },
    amount_inr: { type: 'integer' },
    due_date: { type: 'string' },
    date_phrase: { type: 'string' },
    note: { type: 'string' },
    leave_days_per_month: { type: 'integer' },
    yes_no: { type: 'string', enum: ['yes', 'no', 'unclear', 'none'] },
    field: { type: 'string', enum: ['name', 'amount', 'date', 'none'] },
    language_request: { type: 'string', enum: ['hi', 'bn', 'ta', 'en', 'none'] },
  },
};

const SYSTEM = `You extract structured meaning from one short spoken utterance in an Indian-language voice app that records money promises between two people. Speech is often code-mixed (Hindi/English, Bengali/English, Tamil/English), transcribed by speech-to-text, and may use regional dialect words (e.g. "lautaibe", "phirat karbe" both mean "will return").

Rules:
- intent: new_deal (a new money promise), payment (money already paid back), query (asking what was agreed), dispute (says they never agreed/said that), answer (supplies a name, amount or date that was asked for), yes_no (just confirming or denying), change_language, harsh_request (asks for interest, penalties, threats, police, shaming), repeat, cancel, other.
- deal_type: UDHAAR = money lent/borrowed; KAAM = work for a wage (monthly pay, leave days); SAUDA = a price agreed for a service. NONE if not a deal.
- speaker_role for UDHAAR: creditor if the speaker gave the money, debtor if the speaker borrowed. For KAAM and SAUDA the payer is the debtor.
- amount_inr: integer rupees, 0 if none. Indian number words: dedh hazaar = 1500, dhai sau = 250, saade teen hazaar = 3500, pachees sau = 2500, do lakh = 200000, 5k = 5000.
- due_date: absolute YYYY-MM-DD computed from "today" in the input, or "" if no date was said. Use the festival table given; "X ke baad" means the day after X. "agle mahine" (next month) without a day means the last day of next month.
- yes_no: yes/no only when the utterance is a confirmation or denial; "hmm", "dekhte hain", "maybe" are unclear; otherwise none.
- counterparty_name: the other person's name as spoken, "" if none. Never invent values that were not said.`;

let client = null;
async function anthropic() {
  if (!client) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    client = new Anthropic({ timeout: 12000, maxRetries: 1 });
  }
  return client;
}

export async function llmExtract(text, ctx) {
  const input = {
    today: ctx.today,
    speaker: ctx.speaker.name.en,
    contacts: ctx.contacts.map(u => u.name.en),
    waiting_for: ctx.pending || 'nothing',
    festivals: FESTIVALS,
    utterance: text,
  };
  if (llmMode() === 'gateway') return gatewayLLM(input);
  const c = await anthropic();
  const res = await c.beta.messages.create({
    model: env('ZUBAAN_LLM_MODEL') || 'claude-opus-5-5',
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: JSON.stringify(input) }],
  });
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  const block = res.content.find(b => b.type === 'text');
  return block ? JSON.parse(block.text) : null;
}

// ---------- AI Gateway: Claude for understanding ----------
async function gatewayLLM(input) {
  const body = {
    model: env('ZUBAAN_LLM_MODEL') || 'anthropic/claude-opus-5.5',
    max_tokens: 4000,
    reasoning_effort: 'low',
    messages: [{ role: 'system', content: SYSTEM + '\nReply with only the JSON object.' }, { role: 'user', content: JSON.stringify(input) }],
    response_format: { type: 'json_schema', json_schema: { name: 'extraction', strict: true, schema: SCHEMA } },
  };
  const call = b => fetch(`${GW}/v1/chat/completions`, { method: 'POST', headers: gwHeaders(), body: JSON.stringify(b), signal: AbortSignal.timeout(15000) });
  let res = await call(body);
  if (res.status === 400) { const { reasoning_effort, response_format, ...plain } = body; res = await call(plain); }
  if (!res.ok) throw new Error(`Gateway LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  const content = j.choices?.[0]?.message?.content || '';
  const m = content.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : null;
}
