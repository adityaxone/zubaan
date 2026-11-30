// One interface for speech-to-text, text-to-speech and the LLM, so each can be swapped.
//   sttMode(): 'sarvam' | 'browser'   (browser = Web Speech API or typed transcript)
//   ttsMode(): 'sarvam' | 'browser'   (browser = speechSynthesis on the phone)
//   llmMode(): 'claude' | 'rules'
// MOCK_PROVIDERS=true forces the offline modes regardless of keys (demo-day insurance).
import * as S from './store.js';
import { BCP47 } from './i18n.js';
import { FESTIVALS } from './dates.js';

const env = k => process.env[k] || '';
// The Demo controls toggle is stored with the data, so it holds across instances.
export const isMock = () => { const o = S.db()?.mockOverride; return o === true || o === false ? o : env('MOCK_PROVIDERS') === 'true'; };
export const setMock = v => { S.db().mockOverride = v; S.save(); };
export const sttMode = () => (!isMock() && env('SARVAM_API_KEY') ? 'sarvam' : 'browser');
export const ttsMode = () => (!isMock() && env('SARVAM_API_KEY') ? 'sarvam' : 'browser');
export const llmMode = () => (!isMock() && env('ANTHROPIC_API_KEY') ? 'claude' : 'rules');
export const status = () => ({ mock: isMock(), stt: sttMode(), tts: ttsMode(), llm: llmMode() });

const SARVAM = 'https://api.sarvam.ai';

// ---------- Sarvam speech-to-text (handles code-mixed Indian speech) ----------
export async function stt(wavBuffer) {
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
  const c = await anthropic();
  const input = {
    today: ctx.today,
    speaker: ctx.speaker.name.en,
    contacts: ctx.contacts.map(u => u.name.en),
    waiting_for: ctx.pending || 'nothing',
    festivals: FESTIVALS,
    utterance: text,
  };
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
