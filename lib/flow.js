// The conversation state machine. Every key fact (person, amount, date, yes/no) is
// read back and confirmed before Zubaan acts on it.
import * as S from './store.js';
import * as P from './providers.js';
import { t, join, clause, nameOf, buttonLabel, dateText, shortDate, CARD_LABELS, money, moneyWords, LANG_NAMES } from './i18n.js';
import { analyze, detectScript, ordinal, findNames, romanize } from './nlu.js';
import { todayIST } from './dates.js';
import { formatINR, amountWords } from './numbers.js';

// ---------- plumbing ----------
const listeners = new Set();
export const onEmit = fn => listeners.add(fn);
const emit = (uid, payload) => { for (const fn of listeners) fn(uid, payload); };

const U = id => S.db().users.find(u => u.id === id);
const D = id => S.db().deals.find(d => d.id === id);
const today = () => todayIST(S.now());
const contactsOf = uid => (S.db().contacts[uid] || []).map(U).filter(Boolean);
const other = (deal, uid) => (deal.creditor_id === uid ? deal.debtor_id : deal.creditor_id);
const nm = id => lang => nameOf(U(id), lang);
export function session(uid) {
  const s = S.db().sessions;
  return (s[uid] ||= { pending: null, queue: [], noisy: 0 });
}

export function postMessage(uid, m) {
  const msg = { id: S.newId('m'), user_id: uid, created_at: S.nowIso(), ...m };
  if (msg.from === 'bot') msg.tts = P.ttsMode() === 'browser' ? 'browser' : 'pending';
  S.db().messages.push(msg);
  S.save();
  emit(uid, { type: 'message', message: msg });
  if (msg.tts === 'pending') S.track(synth(msg)); // finished before the change is saved
  return msg;
}
function updateMessage(msg) { S.save(); emit(msg.user_id, { type: 'message', message: msg }); }

async function synth(msg) {
  try { msg.audioUrl = await P.tts(msg.text, msg.lang, msg.id); msg.tts = 'server'; }
  catch (e) { console.warn('[tts]', e.message); S.logEvent(null, 'provider_error', { stage: 'tts', error: e.message.slice(0, 300) }); msg.tts = 'browser'; }
  updateMessage(msg);
}

// say(uid, L => [t(...), ...], {buttons:['yes','no'], card, clips, lines, fallback})
function say(uid, build, extra = {}) {
  const L = U(uid).language;
  const pieces = build(L);
  const p = join(Array.isArray(pieces) ? pieces : [pieces]);
  const buttons = extra.buttons?.map(b => (typeof b === 'string' ? { action: b, label: buttonLabel(b, L) } : b));
  return postMessage(uid, { from: 'bot', lang: L, text: p.text, en: p.en, ...extra, buttons });
}
const userBubble = (uid, text, extra = {}) => postMessage(uid, { from: 'user', text, ...extra });

// ---------- pending prompts (one active per user, the rest queued) ----------
const keyOf = p => p.dealId || p.paymentId;
function ask(uid, pending) {
  const s = session(uid);
  if (s.pending && keyOf(s.pending) !== keyOf(pending)) { s.queue.push(pending); S.save(); return; }
  s.pending = pending;
  S.save();
  prompt(uid, pending);
}
function resolve(uid) {
  const s = session(uid);
  s.pending = null;
  while (s.queue.length) {
    const next = s.queue.shift();
    if (!isStale(next)) { s.pending = next; prompt(uid, next); break; }
  }
  S.save();
}
function isStale(p) {
  if (p.dealId) {
    const d = D(p.dealId);
    if (!d) return true;
    if (['cp_confirm', 'counter_terms', 'counter_confirm'].includes(p.kind)) return d.status !== 'AWAITING_COUNTERPARTY';
    if (['draft_confirm', 'which_wrong', 'field', 'pick_contact'].includes(p.kind)) return d.status !== 'DRAFT';
  }
  if (p.kind === 'pay_confirm') return S.db().payments.find(x => x.id === p.paymentId)?.status !== 'pending';
  return false;
}

const YN = ['yes', 'no', 'repeat'];
function buttonsFor(uid, p) {
  switch (p.kind) {
    case 'draft_confirm': case 'counter_confirm': case 'pay_readback': case 'pay_confirm': return YN;
    case 'cp_confirm': return ['yes', 'no', 'different', 'repeat'];
    case 'which_wrong': return ['field:name', 'field:amount', 'field:date'];
    case 'pick_contact': return p.candidates.map(id => ({ action: `pick:${id}`, label: `${nameOf(U(id), U(uid).language)} · ${U(id).phone}` }));
    default: return undefined;
  }
}

function prompt(uid, p, prefix = null) {
  const deal = p.dealId ? D(p.dealId) : null;
  const pre = L => (prefix ? [prefix(L)] : []);
  const buttons = buttonsFor(uid, p);
  const extra = { buttons, prompt: p.kind };
  switch (p.kind) {
    case 'draft_confirm':
      return say(uid, L => [...pre(L), t('understood', L, { clause: clause(deal, uid, S.db().users, today()) })], extra);
    case 'which_wrong':
      return say(uid, L => [...pre(L), t('what_wrong', L)], extra);
    case 'field':
      return say(uid, L => [...pre(L), ...(p.unknownName ? [t('unknown_contact', L, { name: p.unknownName })] : []), t(`ask_${p.field}`, L)], { ...extra, fallback: (p.tries || 0) >= 2 });
    case 'pick_contact':
      return say(uid, L => [...pre(L), t('which_contact', L, { name: lang => nameOf(U(p.candidates[0]), lang).split(' ')[0] })], extra);
    case 'cp_confirm': {
      const pr = deal.proposal;
      const terms = { ...deal, ...pr };
      const c = clause(terms, uid, S.db().users, today());
      const clips = pr.round === 0 ? clipsFor(deal, { users: [pr.proposed_by], roles: ['statement'] }) : clipsFor(deal, { users: [pr.proposed_by], roles: ['counter', 'statement'], last: true });
      return say(uid, L => [
        ...pre(L),
        ...(p.consent ? [t('consent', L, { other: nm(pr.proposed_by) })] : []),
        pr.round === 0 ? t('cp_ask', L, { other: nm(pr.proposed_by), clause: c }) : t('counter_ask', L, { other: nm(pr.proposed_by), clause: c }),
      ], { ...extra, clips });
    }
    case 'counter_terms':
      return say(uid, L => [...pre(L), t('ask_counter', L)], extra);
    case 'counter_confirm':
      return say(uid, L => [...pre(L), t('understood', L, { clause: clause({ ...deal, ...p.proposal }, uid, S.db().users, today()) })], extra);
    case 'pay_amount':
      return say(uid, L => [...pre(L), t('pay_ask_amount', L)], extra);
    case 'pay_readback': {
      const payer = deal.debtor_id;
      const key = payer === uid ? 'pay_rb_self' : 'pay_rb_other';
      return say(uid, L => [...pre(L), t(key, L, { other: nm(other(deal, uid)), amount: moneyWords(p.amount) })], extra);
    }
    case 'pay_confirm': {
      const pay = S.db().payments.find(x => x.id === p.paymentId);
      const d = D(pay.deal_id);
      const key = d.debtor_id === uid ? 'pay_ask_payer' : 'pay_ask_receiver';
      return say(uid, L => [...pre(L), t(key, L, { other: nm(pay.reported_by), amount: moneyWords(pay.amount_inr) })], extra);
    }
  }
}

// ---------- voice entry point (quality gate, STT, then handle) ----------
// body: {audio (base64 wav) | null, metrics: {durationMs, speechRatio, snrDb, rms}, browserTranscript, simulated}
export async function handleVoice(uid, body) {
  const s = session(uid);
  const m = body.metrics || {};
  if (!m.durationMs || m.durationMs < 1000 || m.tooShort) {
    return say(uid, L => t('too_short', L), { buttons: s.pending ? buttonsFor(uid, s.pending) : undefined });
  }
  let utt = null;
  const uttId = S.newId('u');
  let audioUrl = null, hash = null;
  if (body.audio) {
    const buf = Buffer.from(body.audio, 'base64');
    hash = S.sha256(buf); // hash of the raw uploaded bytes, before any processing
    audioUrl = S.saveAudio(uttId, buf);
  }
  let transcript = (body.browserTranscript || '').trim();
  let lang = detectScript(transcript);
  let conf = null;
  if (P.sttMode() !== 'browser' && body.audio) {
    try {
      const r = await P.stt(Buffer.from(body.audio, 'base64'));
      if (r.transcript.trim()) { transcript = r.transcript.trim(); lang = r.language || detectScript(transcript); conf = r.confidence; }
    } catch (e) { console.warn('[stt]', e.message); S.logEvent(null, 'provider_error', { stage: 'stt', error: e.message.slice(0, 300) }); }
  }
  utt = { id: uttId, deal_id: null, user_id: uid, audio_url: audioUrl, sha256_of_audio: hash, transcript, detected_language: lang || U(uid).language, stt_confidence: conf, metrics: m, created_at: S.nowIso(), role: null };
  S.db().utterances.push(utt);
  const words = romanize(transcript).split(' ').filter(Boolean).length;
  const noisy = (m.speechRatio !== undefined && m.speechRatio < 0.12) || (m.snrDb !== undefined && m.snrDb < 6) || words === 0 || (conf !== null && conf < 0.4);
  userBubble(uid, transcript || '…', { audioUrl, uttId, voice: true, simulated: !!body.simulated });
  if (noisy) {
    s.noisy = (s.noisy || 0) + 1;
    utt.role = 'rejected_noisy';
    S.logEvent(null, 'noisy_clip', { user: uid, metrics: m, words });
    const buttons = s.pending ? buttonsFor(uid, s.pending) : undefined;
    if (s.noisy === 1) return say(uid, L => t('noisy', L), { buttons });
    return say(uid, L => t('noisy_fallback', L), { buttons, fallback: true });
  }
  s.noisy = 0;
  const u = U(uid);
  if (u.language_source === 'unset' && lang) { u.language = lang; u.language_source = 'detected'; }
  return handle(uid, { text: transcript, utt });
}

export async function handleText(uid, text) {
  userBubble(uid, text, { typed: true });
  return handle(uid, { text });
}

export async function handleAction(uid, action) {
  const L = U(uid).language;
  let label = buttonLabel(action, L);
  if (action.startsWith('pick:')) label = nameOf(U(action.slice(5)), L);
  userBubble(uid, label, { action: true });
  return handle(uid, { action });
}

// ---------- the dispatcher ----------
async function handle(uid, inp) {
  const s = session(uid);
  if (s.pending && isStale(s.pending)) resolve(uid);
  const p = s.pending;
  let a = null;
  if (inp.text) {
    a = await analyze(inp.text, { speaker: U(uid), contacts: contactsOf(uid), today: today(), pending: p?.kind, lang: U(uid).language });
    S.logEvent(null, 'utterance_understood', { user: uid, text: inp.text, intent: a.intent, amount: a.amount, date: a.date?.iso || null, yn: a.yn, names: a.names.ids, llm: !!a.llm });
  }
  if (a?.intent === 'lang' && a.langReq) return setLanguage(uid, a.langReq);
  if (a?.intent === 'harsh') { say(uid, L => t('refuse_harsh', L)); if (p) prompt(uid, p); return; }
  if (a?.intent === 'query') { query(uid, a); if (p) prompt(uid, p); return; }
  if (a?.intent === 'dispute') return dispute(uid, a);
  if (p) return onPending(uid, p, a, inp);
  return idle(uid, a, inp);
}

function setLanguage(uid, lang) {
  const u = U(uid);
  u.language = lang; u.language_source = 'user';
  S.save();
  emit(uid, { type: 'user', user: u });
  say(uid, L => t('lang_changed', L));
  const p = session(uid).pending;
  if (p) prompt(uid, p);
}
export function adminSetLanguage(uid, lang) { setLanguage(uid, lang); }

function idle(uid, a, inp) {
  if (!a) return say(uid, L => t('nothing_pending', L));
  if (a.intent === 'payment') return startPayment(uid, a, inp.utt);
  if (a.intent === 'new_deal' || (a.intent === 'answer' && a.amount)) return startDeal(uid, a, inp.utt);
  if (a.intent === 'repeat') {
    const last = [...S.db().messages].reverse().find(m => m.user_id === uid && m.from === 'bot');
    if (last) { const { id, created_at, ...rest } = last; return postMessage(uid, { ...rest, repeat: true }); }
  }
  if (a.intent === 'yesno') return say(uid, L => t('nothing_pending', L));
  const ex = contactsOf(uid)[0];
  return say(uid, L => t('didnt_understand', L, { example: ex ? nm(ex.id) : 'Sunil' }));
}

function attach(deal, utt, role) {
  if (!utt) return;
  utt.deal_id = deal.id; utt.role = role;
  S.save();
}
const hasTerms = a => !!(a && (a.amount || a.date));
const hasFields = a => !!(a && (a.amount || a.date || a.names.ids.length));

function unclear(uid, p) {
  p.tries = (p.tries || 0) + 1;
  S.save();
  const buttons = buttonsFor(uid, p);
  if (p.tries === 1) return say(uid, L => t('yesno_retry', L), { buttons });
  return say(uid, L => t('yesno_fallback', L), { buttons, fallback: true });
}

// ---------- step 1-2: draft and read-back ----------
function startDeal(uid, a, utt) {
  const me = U(uid);
  me.consented = true; // the initiator chose to record
  const deal = {
    id: S.newId('deal'), type: a.type || 'UDHAAR', initiator_id: uid, role: a.role || 'creditor',
    creditor_id: null, debtor_id: null, amount_inr: a.amount || null, due_date: a.date?.iso || null,
    date_phrase: a.date?.phrase || null, terms: { leave_days: a.leaveDays || null, note: a.note || '' },
    status: 'DRAFT', proposal: null, agreed: {}, reminders: { sent: 0, done: [], stopped: false },
    created_at: S.nowIso(), confirmed_at: null,
  };
  S.db().deals.push(deal);
  attach(deal, utt, 'statement');
  S.logEvent(deal.id, 'draft_created', { by: uid, type: deal.type, amount: deal.amount_inr, due: deal.due_date, names: a.names.ids, phrase: deal.date_phrase });
  setCounterparty(deal, uid, a);
  continueDraft(uid, deal);
}

function setCounterparty(deal, uid, a) {
  const ids = a.names.ids.filter(id => id !== uid);
  if (ids.length === 1) {
    const cp = ids[0];
    if (deal.role === 'creditor') { deal.creditor_id = uid; deal.debtor_id = cp; } else { deal.debtor_id = uid; deal.creditor_id = cp; }
    deal._candidates = null; deal._unknown = null;
  } else if (ids.length > 1) {
    deal._candidates = ids; deal._candidateName = a.names.token;
  } else if (a.names.token) {
    deal._unknown = a.names.token;
  }
  S.save();
}

function continueDraft(uid, deal, prefix) {
  const cp = deal.creditor_id === uid ? deal.debtor_id : deal.creditor_id;
  let p;
  if (!cp && deal._candidates) p = { kind: 'pick_contact', dealId: deal.id, candidates: deal._candidates, name: deal._candidateName };
  else if (!cp) { p = { kind: 'field', dealId: deal.id, field: 'name', unknownName: deal._unknown || null }; deal._unknown = null; }
  else if (!deal.amount_inr) p = { kind: 'field', dealId: deal.id, field: 'amount' };
  else if (!deal.due_date && deal.type === 'UDHAAR') p = { kind: 'field', dealId: deal.id, field: 'date' };
  else p = { kind: 'draft_confirm', dealId: deal.id };
  const s = session(uid);
  s.pending = p; S.save();
  prompt(uid, p, prefix);
}

function applyCorrection(uid, deal, a) {
  const before = { amount: deal.amount_inr, due: deal.due_date, cp: other(deal, uid) };
  if (a.amount) deal.amount_inr = a.amount;
  if (a.date) { deal.due_date = a.date.iso; deal.date_phrase = a.date.phrase; }
  if (a.names.ids.filter(id => id !== uid).length) setCounterparty(deal, uid, a);
  S.logEvent(deal.id, 'draft_corrected', { by: uid, before, after: { amount: deal.amount_inr, due: deal.due_date, cp: other(deal, uid) } });
}

function onPending(uid, p, a, inp) {
  const act = inp.action || null;
  const yn = act === 'yes' ? 'yes' : act === 'no' ? 'no' : a?.yn;
  const deal = p.dealId ? D(p.dealId) : null;
  const cancel = act === 'cancel' || a?.intent === 'cancel';

  switch (p.kind) {
    case 'draft_confirm': {
      if (cancel) return cancelDraft(uid, deal);
      if (hasFields(a) && yn !== 'yes') { attach(deal, inp.utt, 'correction'); applyCorrection(uid, deal, a); return continueDraft(uid, deal); }
      if (yn === 'yes') {
        attach(deal, inp.utt, 'confirm');
        deal.agreed[uid] = inp.utt?.id || 'button';
        S.logEvent(deal.id, 'initiator_confirmed', { by: uid, utterance: inp.utt?.id || null });
        session(uid).pending = null;
        say(uid, L => t('sent_to_cp', L, { other: nm(other(deal, uid)) }));
        resolve(uid);
        return sendToCounterparty(deal);
      }
      if (yn === 'no') { const np = { kind: 'which_wrong', dealId: deal.id }; session(uid).pending = np; return prompt(uid, np); }
      if (a?.intent === 'repeat') return prompt(uid, p);
      return unclear(uid, p);
    }
    case 'which_wrong': {
      if (cancel) return cancelDraft(uid, deal);
      if (hasFields(a)) { applyCorrection(uid, deal, a); return continueDraft(uid, deal); }
      const field = act?.startsWith('field:') ? act.slice(6) : a?.field;
      if (field) {
        if (field === 'name') { deal.creditor_id = deal.role === 'creditor' ? uid : null; deal.debtor_id = deal.role === 'debtor' ? uid : null; }
        const np = { kind: 'field', dealId: deal.id, field };
        session(uid).pending = np; S.save();
        return prompt(uid, np);
      }
      return prompt(uid, p, L => t('field_retry', L));
    }
    case 'field': {
      if (cancel) return cancelDraft(uid, deal);
      let ok = false;
      if (p.field === 'name' && a && (a.names.ids.length || a.names.token)) { setCounterparty(deal, uid, a); ok = !!(a.names.ids.length); if (!ok) { p.unknownName = deal._unknown; deal._unknown = null; } }
      if (p.field === 'amount' && a?.amount) { deal.amount_inr = a.amount; ok = true; }
      if (p.field === 'date' && a?.date) { deal.due_date = a.date.iso; deal.date_phrase = a.date.phrase; ok = true; }
      if (a && !ok && hasFields(a)) { applyCorrection(uid, deal, a); ok = true; }
      if (ok) { attach(deal, inp.utt, 'correction'); S.logEvent(deal.id, 'field_answered', { by: uid, field: p.field }); return continueDraft(uid, deal); }
      p.tries = (p.tries || 0) + 1; S.save();
      return prompt(uid, p, L => t('field_retry', L));
    }
    case 'pick_contact': {
      if (cancel) return cancelDraft(uid, deal);
      let pick = act?.startsWith('pick:') ? act.slice(5) : null;
      if (!pick && inp.text) {
        const n = findNames(inp.text, p.candidates.map(U));
        if (n.ids.length === 1) pick = n.ids[0];
        else { const o = ordinal(a.r); if (o !== null) pick = p.candidates[o]; }
      }
      if (pick && p.candidates.includes(pick)) {
        setCounterparty(deal, uid, { names: { ids: [pick], token: null } });
        S.logEvent(deal.id, 'contact_picked', { by: uid, contact: pick });
        return continueDraft(uid, deal);
      }
      return prompt(uid, p, L => t('field_retry', L));
    }
    case 'cp_confirm': {
      if (act === 'different') { const np = { kind: 'counter_terms', dealId: deal.id }; session(uid).pending = np; S.save(); return prompt(uid, np); }
      if (hasTerms(a) && yn !== 'yes') return proposeCounter(uid, deal, a, inp.utt);
      if (yn === 'yes') return accept(uid, deal, inp.utt);
      if (yn === 'no' || cancel) return reject(uid, deal);
      if (a?.intent === 'repeat') return prompt(uid, p);
      return unclear(uid, p);
    }
    case 'counter_terms': {
      if (hasTerms(a)) return proposeCounter(uid, deal, a, inp.utt);
      if (cancel) return reject(uid, deal);
      p.tries = (p.tries || 0) + 1;
      return prompt(uid, p, L => t('field_retry', L));
    }
    case 'counter_confirm': {
      if (hasTerms(a) && yn !== 'yes') return proposeCounter(uid, deal, a, inp.utt);
      if (yn === 'yes') {
        U(uid).consented = true;
        attach(deal, inp.utt, 'confirm');
        deal.proposal = { ...p.proposal, proposed_by: uid, round: (deal.proposal?.round || 0) + 1 };
        deal.agreed = { [uid]: inp.utt?.id || 'button' };
        S.logEvent(deal.id, 'counter_proposed', { by: uid, amount: deal.proposal.amount_inr, due: deal.proposal.due_date });
        const to = other(deal, uid);
        session(uid).pending = null;
        say(uid, L => t('sent_to_cp', L, { other: nm(to) }));
        resolve(uid);
        return ask(to, { kind: 'cp_confirm', dealId: deal.id, consent: !U(to).consented });
      }
      if (yn === 'no') { const np = { kind: 'counter_terms', dealId: deal.id }; session(uid).pending = np; S.save(); return prompt(uid, np); }
      return unclear(uid, p);
    }
    case 'pay_amount': {
      if (a?.amount) return payReadback(uid, deal, a.amount, inp.utt);
      if (cancel) { resolve(uid); return say(uid, L => t('not_recorded', L)); }
      return prompt(uid, p, L => t('field_retry', L));
    }
    case 'pay_readback': {
      if (a?.amount && yn !== 'yes') return payReadback(uid, deal, a.amount, inp.utt);
      if (yn === 'yes') return reportPayment(uid, deal, p.amount, inp.utt);
      if (yn === 'no' || cancel) { resolve(uid); return say(uid, L => t('not_recorded', L)); }
      return unclear(uid, p);
    }
    case 'pay_confirm': {
      if (yn === 'yes') return confirmPayment(uid, p.paymentId, inp.utt);
      if (yn === 'no') return denyPayment(uid, p.paymentId, inp.utt);
      return unclear(uid, p);
    }
  }
  return idle(uid, a, inp);
}

function cancelDraft(uid, deal) {
  deal.status = 'CANCELLED';
  S.logEvent(deal.id, 'draft_cancelled', { by: uid });
  resolve(uid);
  say(uid, L => t('cancelled', L));
}

// ---------- step 3-4: counterparty ----------
function sendToCounterparty(deal) {
  deal.status = 'AWAITING_COUNTERPARTY';
  deal.proposal = { amount_inr: deal.amount_inr, due_date: deal.due_date, terms: deal.terms, proposed_by: deal.initiator_id, round: 0 };
  S.logEvent(deal.id, 'sent_to_counterparty', { to: other(deal, deal.initiator_id) });
  const cp = other(deal, deal.initiator_id);
  ask(cp, { kind: 'cp_confirm', dealId: deal.id, consent: !U(cp).consented });
}

function proposeCounter(uid, deal, a, utt) {
  U(uid).consented = true; // replying with terms is taking part
  attach(deal, utt, 'counter');
  const base = deal.proposal;
  const proposal = { amount_inr: a.amount || base.amount_inr, due_date: a.date?.iso || base.due_date, terms: base.terms };
  S.logEvent(deal.id, 'counter_terms_heard', { by: uid, amount: proposal.amount_inr, due: proposal.due_date });
  const np = { kind: 'counter_confirm', dealId: deal.id, proposal };
  session(uid).pending = np; S.save();
  prompt(uid, np);
}

function accept(uid, deal, utt) {
  U(uid).consented = true;
  attach(deal, utt, 'confirm');
  const pr = deal.proposal;
  deal.amount_inr = pr.amount_inr; deal.due_date = pr.due_date; deal.terms = pr.terms;
  deal.agreed[uid] = utt?.id || 'button';
  deal.status = 'CONFIRMED';
  deal.confirmed_at = S.nowIso();
  deal.confirmed_on = today();
  S.logEvent(deal.id, 'confirmed', { by: uid, amount: deal.amount_inr, due: deal.due_date, agreed: deal.agreed });
  session(uid).pending = null;
  for (const id of [deal.creditor_id, deal.debtor_id]) say(id, L => t('confirmed', L), { card: receiptCard(deal, id) });
  resolve(uid);
}

function reject(uid, deal) {
  deal.status = 'REJECTED';
  const hadConsent = U(uid).consented;
  let deleted = 0;
  if (!hadConsent) {
    // no consent: delete this person's clips for the deal; keep only the event
    for (const u of S.db().utterances.filter(x => x.deal_id === deal.id && x.user_id === uid)) { S.deleteAudio(u.audio_url); u.audio_url = null; deleted++; }
    for (const m of S.db().messages.filter(x => x.user_id === uid && x.audioUrl && S.db().utterances.find(u => u.id === x.uttId && u.deal_id === deal.id))) { m.audioUrl = null; m.audioDeleted = true; updateMessage(m); }
    // the reply that said "no" may not be attached yet
    const lastUtt = [...S.db().utterances].reverse().find(x => x.user_id === uid);
    if (lastUtt?.audio_url && !lastUtt.deal_id) { S.deleteAudio(lastUtt.audio_url); lastUtt.audio_url = null; deleted++; const m = S.db().messages.find(x => x.uttId === lastUtt.id); if (m) { m.audioUrl = null; m.audioDeleted = true; updateMessage(m); } }
  }
  S.logEvent(deal.id, hadConsent ? 'rejected' : 'declined', { by: uid, audio_deleted: deleted });
  session(uid).pending = null;
  say(uid, L => [t('rejected_to_cp', L), ...(!hadConsent ? [t('voice_deleted', L)] : [])]);
  say(deal.proposal.proposed_by, L => t('rejected_to_init', L, { other: nm(uid) }));
  resolve(uid);
}

// ---------- receipts and clips ----------
export function clipsFor(deal, { users = null, roles = null, last = false } = {}) {
  let list = S.db().utterances.filter(u => u.deal_id === deal.id && u.audio_url && (!users || users.includes(u.user_id)) && (!roles || roles.includes(u.role)));
  if (last) list = list.slice(-1);
  return list.map(u => ({ uttId: u.id, user: u.user_id, name: U(u.user_id).name.en, role: u.role, audioUrl: u.audio_url, sha256: u.sha256_of_audio, at: u.created_at, transcript: u.transcript }));
}
function receiptClips(deal) {
  // each party's confirmation clip, falling back to the clip where they stated the terms
  const out = [];
  for (const id of [deal.initiator_id, other(deal, deal.initiator_id)]) {
    const mine = S.db().utterances.filter(u => u.deal_id === deal.id && u.user_id === id && u.audio_url);
    const pick = [...mine].reverse().find(u => u.role === 'confirm') || [...mine].reverse().find(u => u.role === 'counter') || mine.find(u => u.role === 'statement');
    if (pick) out.push(...clipsFor(deal).filter(c => c.uttId === pick.id));
  }
  return out;
}
export function balance(deal) {
  const paid = S.db().payments.filter(p => p.deal_id === deal.id && p.status === 'confirmed').reduce((s, p) => s + p.amount_inr, 0);
  return { paid, bal: Math.max(0, (deal.amount_inr || 0) - paid) };
}
function receiptCard(deal, viewer) {
  const L = U(viewer).language;
  const td = today();
  return {
    kind: 'receipt', dealId: deal.id, type: deal.type, status: deal.status, labels: CARD_LABELS[L], labelsEn: CARD_LABELS.en,
    amount: `₹${formatINR(deal.amount_inr)}`, amountWords: amountWords(deal.amount_inr, L), amountWordsEn: amountWords(deal.amount_inr, 'en'),
    monthly: deal.type === 'KAAM',
    debtor: nameOf(U(deal.debtor_id), L), creditor: nameOf(U(deal.creditor_id), L),
    debtorEn: U(deal.debtor_id).name.en, creditorEn: U(deal.creditor_id).name.en,
    due: deal.due_date ? dateText(deal.due_date, L, td) : null, dueEn: deal.due_date ? dateText(deal.due_date, 'en', td) : null,
    summaries: [deal.creditor_id, deal.debtor_id].map(id => {
      const lang = U(id).language;
      const c = clause(deal, id, S.db().users, td);
      return { name: U(id).name.en, lang, langName: LANG_NAMES[lang], text: c(lang) };
    }),
    clips: receiptClips(deal), confirmedAt: deal.confirmed_at,
    disclaimer: t('disclaimer', L),
  };
}

// ---------- step 6: reminders (called by the scheduler) ----------
export function sendReminder(deal, stage) {
  const { bal } = balance(deal);
  const d = deal.debtor_id, c = deal.creditor_id;
  const key = stage === 'before' ? 'rem_before' : stage === 'due' ? 'rem_due' : 'rem_after';
  say(d, L => t(key, L, { me: lang => nameOf(U(d), lang).split(' ')[0], other: nm(c), bal: money(bal), date: lang => dateText(deal.due_date, lang, today()) }), { reminder: stage });
  say(c, L => t('rem_notice', L, { other: nm(d) }), { reminder: 'notice' });
  S.logEvent(deal.id, 'reminder_sent', { stage, to: d, balance: bal });
}
export function remindersStopped(deal) {
  say(deal.creditor_id, L => t('rem_stopped', L, { other: nm(deal.debtor_id) }));
  S.logEvent(deal.id, 'reminders_stopped', { sent: deal.reminders.sent });
}

// ---------- step 7: payments ----------
const ACTIVE = ['CONFIRMED', 'PARTLY_PAID', 'DISPUTED'];
function findDeal(uid, a, statuses = ACTIVE) {
  let list = S.db().deals.filter(d => statuses.includes(d.status) && (d.creditor_id === uid || d.debtor_id === uid));
  const ids = a?.names?.ids?.filter(id => id !== uid) || [];
  if (ids.length) { const f = list.filter(d => ids.includes(other(d, uid))); if (f.length) list = f; }
  return list[list.length - 1] || null;
}
function startPayment(uid, a, utt) {
  const deal = findDeal(uid, a, ['CONFIRMED', 'PARTLY_PAID']);
  if (!deal) return say(uid, L => t('no_deal', L));
  attach(deal, utt, 'payment');
  if (!a.amount) { const np = { kind: 'pay_amount', dealId: deal.id }; return ask(uid, np); }
  return payReadback(uid, deal, a.amount, utt);
}
function payReadback(uid, deal, amount, utt) {
  attach(deal, utt, 'payment');
  const { bal } = balance(deal);
  if (deal.type !== 'KAAM' && amount > bal) {
    const np = { kind: 'pay_amount', dealId: deal.id };
    session(uid).pending = np; S.save();
    return say(uid, L => t('pay_too_much', L, { bal: money(bal) }));
  }
  const np = { kind: 'pay_readback', dealId: deal.id, amount };
  session(uid).pending = np; S.save();
  prompt(uid, np);
}
function reportPayment(uid, deal, amount, utt) {
  attach(deal, utt, 'payment');
  const pay = { id: S.newId('pay'), deal_id: deal.id, amount_inr: amount, reported_by: uid, confirmed_by_both: false, status: 'pending', created_at: S.nowIso() };
  S.db().payments.push(pay);
  S.logEvent(deal.id, 'payment_reported', { by: uid, amount, payment: pay.id });
  const to = other(deal, uid);
  session(uid).pending = null;
  say(uid, L => t('pay_waiting', L, { other: nm(to) }));
  resolve(uid);
  ask(to, { kind: 'pay_confirm', paymentId: pay.id, dealId: deal.id });
}
function confirmPayment(uid, paymentId, utt) {
  const pay = S.db().payments.find(x => x.id === paymentId);
  const deal = D(pay.deal_id);
  attach(deal, utt, 'payment_confirm');
  pay.status = 'confirmed'; pay.confirmed_by_both = true; pay.confirmed_at = S.nowIso();
  const { bal } = balance(deal);
  if (deal.type !== 'KAAM') deal.status = bal <= 0 ? 'SETTLED' : 'PARTLY_PAID';
  S.logEvent(deal.id, 'payment_confirmed', { by: uid, amount: pay.amount_inr, balance: bal, status: deal.status });
  session(uid).pending = null;
  for (const id of [deal.creditor_id, deal.debtor_id]) {
    if (deal.type === 'KAAM') say(id, L => t('pay_logged', L, { amount: money(pay.amount_inr) }));
    else if (deal.status === 'SETTLED') say(id, L => [t('pay_done', L, { amount: money(pay.amount_inr), bal: money(0) }), t('settled', L)], { card: receiptCard(deal, id) });
    else say(id, L => t('pay_done', L, { amount: money(pay.amount_inr), bal: money(bal) }));
  }
  resolve(uid);
}
function denyPayment(uid, paymentId, utt) {
  const pay = S.db().payments.find(x => x.id === paymentId);
  attach(D(pay.deal_id), utt, 'payment_confirm');
  pay.status = 'denied';
  S.logEvent(pay.deal_id, 'payment_denied', { by: uid, amount: pay.amount_inr });
  session(uid).pending = null;
  say(uid, L => t('not_recorded', L));
  say(pay.reported_by, L => t('pay_denied', L, { other: nm(uid) }));
  resolve(uid);
}

// ---------- step 8: "kya tay hua tha?" and disputes ----------
function paymentLines(deal, L) {
  return S.db().payments.filter(p => p.deal_id === deal.id).map(p => {
    const mark = p.status === 'confirmed' ? '✅' : p.status === 'denied' ? '❌' : '⏳';
    return `${mark} ₹${formatINR(p.amount_inr)} · ${shortDate(p.created_at.slice(0, 10), L)}`;
  });
}
function query(uid, a) {
  const deal = findDeal(uid, a, ['CONFIRMED', 'PARTLY_PAID', 'DISPUTED', 'SETTLED']);
  if (!deal) return say(uid, L => t('no_deal', L));
  const { paid, bal } = balance(deal);
  const key = deal.type === 'KAAM' ? 'summary_kaam' : 'summary';
  S.logEvent(deal.id, 'record_played', { by: uid });
  say(uid, L => t(key, L, { other: nm(other(deal, uid)), clause: clause(deal, uid, S.db().users, today()), paid: money(paid), bal: money(bal) }),
    { clips: clipsFor(deal, { roles: ['statement', 'confirm', 'counter'] }), lines: paymentLines(deal, U(uid).language), card: receiptCard(deal, uid) });
}
function dispute(uid, a) {
  const deal = findDeal(uid, a, ['CONFIRMED', 'PARTLY_PAID', 'SETTLED', 'DISPUTED']);
  if (!deal) return say(uid, L => t('no_deal', L));
  deal.status = 'DISPUTED';
  S.logEvent(deal.id, 'disputed', { by: uid });
  const clips = clipsFor(deal, { roles: ['statement', 'confirm', 'counter'] });
  say(uid, L => t('disputed', L), { clips, lines: paymentLines(deal, U(uid).language) });
  const o = other(deal, uid);
  say(o, L => t('disputed_other', L, { other: nm(uid) }), { clips, lines: paymentLines(deal, U(o).language) });
}

export async function verifyClip(uttId) {
  const u = S.db().utterances.find(x => x.id === uttId);
  if (!u || !u.audio_url) return { ok: false, reason: 'no audio' };
  const buf = await S.readAudio(u.audio_url);
  if (!buf) return { ok: false, reason: 'file missing' };
  const actual = S.sha256(buf);
  return { ok: actual === u.sha256_of_audio, stored: u.sha256_of_audio, actual };
}
