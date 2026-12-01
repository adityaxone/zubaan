// Understanding an utterance. Rules first (deterministic, offline, handles Hinglish
// numbers and dates); Claude adds dialect / free-form understanding when a key is set.
import { parseAmount, HI_1_99 } from './numbers.js';
import { parseDate } from './dates.js';
import * as P from './providers.js';
import * as S from './store.js';

// Native-script words -> romanized tokens the rules understand.
const NATIVE = {
  // Hindi
  'हां': 'haan', 'हाँ': 'haan', 'हा': 'haan', 'हाँजी': 'haanji', 'नहीं': 'nahi', 'नही': 'nahi', 'ना': 'na', 'सही': 'sahi', 'ठीक': 'theek', 'बिल्कुल': 'bilkul', 'बिलकुल': 'bilkul',
  'गलत': 'galat', 'है': 'hai', 'था': 'tha', 'थे': 'the', 'जी': 'ji', 'मैंने': 'maine', 'मैने': 'maine', 'ने': 'ne', 'को': 'ko', 'से': 'se', 'मुझसे': 'mujhse', 'और': 'aur',
  'उधार': 'udhaar', 'उधर': 'udhaar', 'दिए': 'diye', 'दिये': 'diye', 'दिया': 'diya', 'लिए': 'liye', 'लिये': 'liye', 'लिया': 'liya', 'कर्ज': 'karz', 'कर्जा': 'karz',
  'लौटाए': 'lautaye', 'लौटाये': 'lautaye', 'लौटा': 'lauta', 'लौटाया': 'lautaya', 'लौटाएगा': 'lautayega', 'लौटायेगा': 'lautayega', 'लौटाएंगे': 'lautayenge', 'वापस': 'wapas', 'चुकाए': 'chukaye',
  'हजार': 'hazaar', 'हज़ार': 'hazaar', 'लाख': 'lakh', 'सौ': 'sau', 'करोड़': 'crore', 'करोड': 'crore', 'डेढ़': 'dedh', 'डेढ': 'dedh', 'ढाई': 'dhai', 'साढ़े': 'saade', 'साढे': 'saade', 'सवा': 'sava', 'पौने': 'paune', 'रुपये': 'rupaye', 'रुपए': 'rupaye', 'रूपये': 'rupaye',
  'तारीख': 'tareekh', 'तारीख़': 'tareekh', 'तक': 'tak', 'के': 'ke', 'का': 'ka', 'की': 'ki', 'बाद': 'baad', 'पहले': 'pehle', 'अगले': 'agle', 'महीने': 'mahine', 'महीना': 'mahina', 'हफ्ते': 'hafte', 'हफ़्ते': 'hafte', 'दिन': 'din', 'में': 'mein', 'कल': 'kal', 'परसों': 'parso', 'आज': 'aaj', 'एंड': 'end', 'आखिर': 'aakhir', 'आख़िर': 'aakhir',
  'होली': 'holi', 'दिवाली': 'diwali', 'दीवाली': 'diwali', 'ईद': 'eid', 'काम': 'kaam', 'छुट्टी': 'chhutti', 'छुट्टियां': 'chhutti', 'तनख्वाह': 'tankhwah', 'पगार': 'pagaar',
  'जनवरी': 'january', 'फरवरी': 'february', 'मार्च': 'march', 'अप्रैल': 'april', 'मई': 'may', 'जून': 'june', 'जुलाई': 'july', 'अगस्त': 'august', 'सितंबर': 'september', 'सितम्बर': 'september', 'अक्टूबर': 'october', 'अक्तूबर': 'october', 'नवंबर': 'november', 'नवम्बर': 'november', 'दिसंबर': 'december', 'दिसम्बर': 'december',
  'क्या': 'kya', 'तय': 'tay', 'हुआ': 'hua', 'ऐसा': 'aisa', 'कहा': 'kaha', 'दोबारा': 'dobara', 'फिर': 'phir', 'बोलो': 'bolo', 'तमिल': 'tamil', 'बांग्ला': 'bangla', 'बंगाली': 'bengali', 'हिंदी': 'hindi', 'अंग्रेजी': 'english', 'ब्याज': 'byaaj', 'पुलिस': 'police', 'जुर्माना': 'jurmana', 'धमकी': 'dhamki',
  'नाम': 'naam', 'पैसे': 'paise', 'रकम': 'rakam', 'रक़म': 'rakam', 'हिसाब': 'hisaab',
  // Bengali
  'হ্যাঁ': 'haan', 'হ্যা': 'haan', 'হাঁ': 'haan', 'হুম': 'hmm', 'ঠিক': 'theek', 'আছে': 'ache', 'না': 'na', 'নয়': 'na', 'ভুল': 'galat', 'আচ্ছা': 'accha', 'অবশ্যই': 'bilkul',
  'হাজার': 'hazaar', 'লাখ': 'lakh', 'শো': 'sau', 'টাকা': 'taka', 'দেড়': 'dedh', 'আড়াই': 'dhai', 'সাড়ে': 'saade', 'এক': 'ek', 'দুই': 'dui', 'তিন': 'tin', 'চার': 'char', 'পাঁচ': 'paanch', 'ছয়': 'choy', 'সাত': 'saat', 'আট': 'aath', 'দশ': 'das',
  'ছিল': 'tha', 'শেষে': 'end', 'শেষ': 'end', 'পর্যন্ত': 'tak', 'মধ্যে': 'tak', 'ফেরত': 'wapas', 'দিয়েছি': 'diye', 'দিয়েছে': 'diye', 'দিয়েছেন': 'diye', 'নিয়েছি': 'liye', 'ধার': 'udhaar', 'পরের': 'agle', 'মাসে': 'mahine', 'মাস': 'mahine',
  'জানুয়ারি': 'january', 'ফেব্রুয়ারি': 'february', 'মার্চ': 'march', 'এপ্রিল': 'april', 'মে': 'may', 'জুন': 'june', 'জুলাই': 'july', 'আগস্ট': 'august', 'সেপ্টেম্বর': 'september', 'অক্টোবর': 'october', 'নভেম্বর': 'november', 'ডিসেম্বর': 'december', 'হোলি': 'holi', 'দিওয়ালি': 'diwali',
  'বাংলায়': 'bangla', 'বাংলা': 'bangla', 'বলুন': 'bolo', 'বলো': 'bolo',
  // Tamil
  'ஆம்': 'haan', 'ஆமா': 'haan', 'ஆமாம்': 'haan', 'சரி': 'theek', 'இல்லை': 'nahi', 'இல்ல': 'nahi', 'தப்பு': 'galat', 'தவறு': 'galat',
  'ஆயிரம்': 'hazaar', 'லட்சம்': 'lakh', 'நூறு': 'sau', 'ரூபாய்': 'rupaye', 'கடன்': 'udhaar', 'திருப்பிக்': 'wapas', 'திருப்பி': 'wapas', 'கொடுத்தார்': 'diye', 'கொடுத்தேன்': 'diye', 'கொடுத்தீர்கள்': 'diye',
  'இரண்டாயிரம்': '2000', 'மூவாயிரம்': '3000', 'நாலாயிரம்': '4000', 'நான்காயிரம்': '4000', 'ஐந்தாயிரம்': '5000', 'ஆறாயிரம்': '6000', 'ஏழாயிரம்': '7000', 'எட்டாயிரம்': '8000', 'பத்தாயிரம்': '10000', 'ஆயிரத்து': 'hazaar',
  'ஜனவரி': 'january', 'பிப்ரவரி': 'february', 'மார்ச்': 'march', 'ஏப்ரல்': 'april', 'மே': 'may', 'ஜூன்': 'june', 'ஜூலை': 'july', 'ஆகஸ்ட்': 'august', 'செப்டம்பர்': 'september', 'அக்டோபர்': 'october', 'நவம்பர்': 'november', 'டிசம்பர்': 'december', 'கடைசி': 'end', 'வரை': 'tak', 'பொங்கல்': 'pongal', 'தீபாவளி': 'diwali',
  'தமிழில்': 'tamil', 'தமிழ்': 'tamil', 'பேசுங்கள்': 'bolo', 'பேசு': 'bolo',
};
const DIGITS = { '०': 0, '१': 1, '२': 2, '३': 3, '४': 4, '५': 5, '६': 6, '७': 7, '८': 8, '९': 9, '০': 0, '১': 1, '২': 2, '৩': 3, '৪': 4, '৫': 5, '৬': 6, '৭': 7, '৮': 8, '৯': 9, '௦': 0, '௧': 1, '௨': 2, '௩': 3, '௪': 4, '௫': 5, '௬': 6, '௭': 7, '௮': 8, '௯': 9 };
const normDeva = s => s.replace(/़/g, '').replace(/ँ/g, 'ं');
const HI_NUMS = HI_1_99.map((w, i) => [w, String(i)]).filter(([w]) => w).concat([['पांच', '5'], ['छः', '6'], ['छे', '6']]);
const NATIVE_N = Object.fromEntries([...HI_NUMS, ...Object.entries(NATIVE)].map(([k, v]) => [normDeva(k), v]));
const SUFFIXES = [/(কে|তে|ের|এর|র)$/, /(க்குள்|க்கு|இடம்|இல்|ஐ)$/];

export function words(text) {
  let s = normDeva(String(text || '').normalize('NFC'));
  s = s.replace(/[०-९০-৯௦-௯]/g, d => DIGITS[d]);
  s = s.replace(/(\d),(?=\d)/g, '$1').replace(/₹\s*/g, ' rs ');
  return s.split(/[\s,.!?।॥;:"'()\[\]–—-]+/).filter(Boolean);
}

export function romanize(text) {
  return words(text).map(w => {
    const lw = w.toLowerCase();
    if (NATIVE_N[lw]) return NATIVE_N[lw];
    for (const re of SUFFIXES) {
      const stripped = lw.replace(re, '');
      if (stripped !== lw && NATIVE_N[stripped]) return NATIVE_N[stripped];
    }
    return lw;
  }).join(' ');
}

export function detectScript(text) {
  if (/[ऀ-ॿ]/.test(text)) return 'hi';
  if (/[ঀ-৿]/.test(text)) return 'bn';
  if (/[஀-௿]/.test(text)) return 'ta';
  return null;
}

const YES = new Set(['haan', 'han', 'haa', 'ha', 'haanji', 'hanji', 'theek', 'thik', 'sahi', 'bilkul', 'ok', 'okay', 'okk', 'yes', 'yeah', 'yep', 'ho', 'correct', 'right', 'hyan', 'hya', 'hyaan', 'accha', 'acha', 'achha', 'aama', 'aamaa', 'ama', 'sari', 'seri', 'confirm', 'ache', 'ji_haan']);
const NO = new Set(['nahi', 'nahin', 'nai', 'na', 'naa', 'no', 'nope', 'galat', 'nako', 'illai', 'illa', 'bhul', 'thappu', 'wrong', 'nehi']);
const UNCLEAR = /\b(dekhte|dekhenge|pata nahi|pata nahin|shayad|maybe|soch ?ke|baad mein|hmm+|umm+|uh+|malum nahi|jaanta nahi|dekhi|parkalam)\b/;

export function yesNo(r) {
  if (!r) return null;
  if (UNCLEAR.test(r)) return 'unclear';
  if (/\b(theek|thik|sahi)\s+(nahi|nahin|na|nai)\b/.test(r) || /\baisa nahi\b/.test(r)) return 'no';
  const toks = r.split(' ');
  // "thik ache" (bn) = yes
  const y = toks.some(t => YES.has(t));
  const n = toks.some(t => NO.has(t));
  if (y && !n) return 'yes';
  if (n && !y) return 'no';
  if (y && n) return 'unclear';
  return null;
}

const RE = {
  lang: /\b(tamil|bangla|bengali|bangali|hindi|english|angrezi)\b.*\b(mein|me|main|e|te|il|la)?\s*(bolo|boliye|baat|bol|bolun|speak|pesu|pesungal|talk)\b|\bspeak\s+(in\s+)?(tamil|bengali|bangla|hindi|english)\b/,
  harsh: /\b(byaj|byaaj|biyaj|interest|sood|sud|penalty|jurmana|police|thana|court|dhamki|dhamka|darao|daraao|insult|sharminda|beizzat)\b/,
  dispute: /(aisa nahi kaha|aisa nahin kaha|maine aisa nahi|maine kabhi nahi|kabhi nahi kaha|never said|did not say|didn't say|didnt say|galat record|jhooth|jhoot|ami bolini|eta bolini|naan sollavillai)/,
  query: /(kya tay|kya tai|kya taye|kya tha hisaab|kya hua tha|what did we agree|what was agreed|(hisaab|hisab|record) (batao|dikhao|sunao)|ki thik hoyechilo|ki kotha hoyechilo|enna pesinom|enna mudivu)/,
  repeat: /\b(dobara|dubara|phir se|fir se|repeat|again|abar|aabar|meendum)\b/,
  cancel: /\b(cancel|radd|rehne do|chhodo|band karo|baatil|batil|vendam)\b/,
  payment: /\b(lautaye|lautae|lautaya|lauta diye|lauta diya|lautai|wapas (kiye|kiya|diye|diya|de diye|de diya|mil gaye|mile|kore)|paid back|repaid|returned|pay kar diye|paid kar diye|chukaye|chuka diye|chukaya|de diye|de diya|mil gaye|mile)\b/,
  deal: /\b(udhaar|udhar|udhari|loan|lent|borrowed|karz|karza|qarz|dhar|dhaar|kadan|kaam|naukri|salary|tankhwah|tankha|pagaar|mahina|per month|monthly|repair|mechanic|quote|sauda|deal)\b/,
  debtor: /\b(maine\s+.*\b(liye|liya|li)\b|i borrowed|borrowed from|liye the|liya tha|niyechi|vanginen)\b/,
  creditor: /\b(mujhse|from me|amar theke|ennidam)\b/,
  kaam: /\b(kaam|naukri|salary|tankhwah|tankha|pagaar|mahina|per month|monthly|chhutti|chutti|leave)\b/,
  sauda: /\b(repair|mechanic|quote|sauda|service|theek karne|banane)\b/,
  leave: /\b(\d+|ek|do|teen|char|chaar|paanch)\s+(?:paid\s+)?(?:chhutti|chhuttiyan|chutti|chuttiyan|leave|leaves|chhuti)/,
  field_name: /\b(naam|name|nam)\b/,
  field_amount: /\b(paise|paisa|amount|rakam|raqam|rupaye|rupay|taka|money)\b/,
  field_date: /\b(tareekh|tarikh|date|tarik|tithi)\b/,
};
const LANG_MAP = { tamil: 'ta', bangla: 'bn', bengali: 'bn', bangali: 'bn', hindi: 'hi', english: 'en', angrezi: 'en' };
const SMALL = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5 };

// Contacts mentioned in the text. Returns {ids, token} (ids sorted by score).
export function findNames(text, contacts) {
  const toks = new Set();
  for (const w of words(text)) {
    const lw = w.toLowerCase();
    toks.add(lw);
    for (const re of SUFFIXES) toks.add(lw.replace(re, ''));
    toks.add(lw.replace(/(ko|ne|se|ji|ka|ki|ke)$/, ''));
  }
  const scored = contacts.map(c => ({ id: c.id, score: c.aliases.filter(a => toks.has(a.toLowerCase())).length, first: c.aliases[0] }))
    .filter(x => x.score > 0);
  if (!scored.length) return { ids: [], token: null };
  const best = Math.max(...scored.map(x => x.score));
  const top = scored.filter(x => x.score === best);
  return { ids: top.map(x => x.id), token: top[0].first };
}

export function ordinal(r) {
  if (/\b(pehla|pehle|pahla|first|1|prothom|mudhal)\b/.test(r)) return 0;
  if (/\b(doosra|dusra|doosre|dusre|second|2|ditiyo|irandavathu)\b/.test(r)) return 1;
  return null;
}

export function parseRules(text, ctx) {
  const r = romanize(text);
  const out = { r, yn: yesNo(r), intent: null, type: null, role: null, names: { ids: [], token: null }, amount: null, date: null, leaveDays: null, field: null, langReq: null, note: '' };
  const lm = r.match(RE.lang);
  if (lm) { const w = (lm[1] || lm[5]); out.langReq = LANG_MAP[w] || null; }
  out.names = findNames(text, ctx.contacts);
  out.date = parseDate(r, ctx.today);
  // strip the date phrase and contact names before looking for an amount
  let rest = out.date ? r.replace(out.date.phrase, ' ') : r;
  for (const c of ctx.contacts.concat([ctx.speaker])) for (const a of c.aliases) rest = rest.replace(new RegExp(`\\b${a}\\b`, 'g'), ' ');
  const lv = rest.match(RE.leave);
  if (lv) { out.leaveDays = /^\d+$/.test(lv[1]) ? +lv[1] : SMALL[lv[1]]; rest = rest.replace(lv[0], ' '); }
  out.amount = parseAmount(rest);
  if (RE.field_name.test(r)) out.field = 'name';
  else if (RE.field_amount.test(r)) out.field = 'amount';
  else if (RE.field_date.test(r)) out.field = 'date';

  if (out.langReq) out.intent = 'lang';
  else if (RE.harsh.test(r)) out.intent = 'harsh';
  else if (RE.dispute.test(r)) out.intent = 'dispute';
  else if (RE.query.test(r)) out.intent = 'query';
  else if (RE.cancel.test(r)) out.intent = 'cancel';
  else if (RE.payment.test(r) && !/\b(udhaar|udhar|dhar|kadan)\b/.test(r) && out.amount !== null) out.intent = 'payment';
  else if (RE.payment.test(r) && !/\b(udhaar|udhar|dhar|kadan)\b/.test(r) && out.names.ids.length) out.intent = 'payment';
  else if (RE.deal.test(r) || (out.amount && (out.names.ids.length || out.date))) out.intent = 'new_deal';
  else if (RE.repeat.test(r) && !out.amount) out.intent = 'repeat';
  else if (out.yn) out.intent = 'yesno';
  else if (out.amount || out.date || out.names.ids.length) out.intent = 'answer';

  out.type = RE.kaam.test(r) || out.leaveDays ? 'KAAM' : RE.sauda.test(r) ? 'SAUDA' : 'UDHAAR';
  if (out.type === 'UDHAAR') out.role = RE.creditor.test(r) ? 'creditor' : RE.debtor.test(r) ? 'debtor' : 'creditor';
  else out.role = 'debtor'; // KAAM: speaker is the employer; SAUDA: speaker is the customer
  return out;
}

const YESNO_CONTEXT = new Set(['draft_confirm', 'cp_confirm', 'counter_confirm', 'pay_readback', 'pay_confirm']);

export async function analyze(text, ctx) {
  const rules = parseRules(text, ctx);
  if (P.llmMode() === 'rules') return rules;
  const nWords = rules.r.split(' ').length;
  if (YESNO_CONTEXT.has(ctx.pending) && (rules.yn === 'yes' || rules.yn === 'no') && nWords <= 4 && !rules.amount && !rules.date) return rules;
  try {
    const l = await P.llmExtract(text, ctx);
    if (!l) return rules;
    return merge(rules, l, ctx);
  } catch (e) {
    console.warn('[llm] falling back to rules:', e.message);
    S.logEvent(null, 'provider_error', { stage: 'llm', error: String(e.message).slice(0, 300) });
    return rules;
  }
}

function merge(rules, l, ctx) {
  const out = { ...rules, llm: l };
  const intentMap = { new_deal: 'new_deal', payment: 'payment', query: 'query', dispute: 'dispute', harsh_request: 'harsh', repeat: 'repeat', cancel: 'cancel', change_language: 'lang' };
  if (!['lang', 'harsh', 'dispute', 'query'].includes(rules.intent) && intentMap[l.intent]) out.intent = intentMap[l.intent];
  if (!out.intent && (l.intent === 'answer' || l.intent === 'yes_no')) out.intent = rules.intent || 'answer';
  if (l.language_request !== 'none') { out.langReq = l.language_request; out.intent = 'lang'; }
  if (l.amount_inr > 0) out.amount = l.amount_inr;
  if (!rules.date && /^\d{4}-\d{2}-\d{2}$/.test(l.due_date) && l.due_date >= ctx.today) out.date = { iso: l.due_date, phrase: l.date_phrase, ambiguous: true };
  if (l.counterparty_name) {
    const n = findNames(l.counterparty_name, ctx.contacts);
    if (n.ids.length) out.names = n; else if (!rules.names.ids.length) out.names = { ids: [], token: l.counterparty_name };
  }
  if (rules.yn !== 'yes' && rules.yn !== 'no' && l.yes_no !== 'none') out.yn = l.yes_no;
  if (l.field !== 'none') out.field = l.field;
  if (l.deal_type !== 'NONE') out.type = l.deal_type;
  if (l.speaker_role !== 'unknown') out.role = l.speaker_role;
  if (l.leave_days_per_month > 0) out.leaveDays = l.leave_days_per_month;
  if (l.note) out.note = l.note;
  return out;
}
