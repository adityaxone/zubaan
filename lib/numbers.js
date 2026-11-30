// Amount formatting (Indian numbering, words in each language) and amount parsing
// from romanized Hinglish / Banglish text. Native-script words are mapped to the
// romanized forms by nlu.romanize() before parseAmount() sees them.

export const HI_1_99 = ['', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस',
  'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस',
  'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस', 'तीस',
  'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस', 'चालीस',
  'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास', 'पचास',
  'इक्यावन', 'बावन', 'तिरेपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ', 'साठ',
  'इकसठ', 'बासठ', 'तिरसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर', 'सत्तर',
  'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी', 'अस्सी',
  'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी', 'नब्बे',
  'इक्यानबे', 'बानबे', 'तिरानबे', 'चौरानबे', 'पचानबे', 'छियानबे', 'सत्तानबे', 'अट्ठानबे', 'निन्यानबे'];

const EN_1_19 = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const UNITS = {
  hi: { crore: 'करोड़', lakh: 'लाख', thousand: 'हज़ार', hundred: 'सौ' },
  bn: { crore: 'কোটি', lakh: 'লাখ', thousand: 'হাজার', hundred: 'শো' },
  ta: { crore: 'கோடி', lakh: 'லட்சம்', thousand: 'ஆயிரம்', hundred: 'நூறு' },
  en: { crore: 'crore', lakh: 'lakh', thousand: 'thousand', hundred: 'hundred' },
};

export function formatINR(n) {
  const s = Math.round(n).toString();
  if (s.length <= 3) return s;
  const last3 = s.slice(-3);
  let rest = s.slice(0, -3);
  const parts = [];
  while (rest.length > 2) { parts.unshift(rest.slice(-2)); rest = rest.slice(0, -2); }
  if (rest) parts.unshift(rest);
  return parts.join(',') + ',' + last3;
}

function en99(n) {
  if (n < 20) return EN_1_19[n];
  return EN_TENS[Math.floor(n / 10)] + (n % 10 ? '-' + EN_1_19[n % 10] : '');
}

function small(n, lang) {
  if (lang === 'hi') return HI_1_99[n];
  if (lang === 'en') return en99(n);
  return String(n); // bn/ta: digits + unit words; TTS reads digits natively
}

export function amountWords(n, lang) {
  n = Math.round(n);
  if (n === 0) return lang === 'hi' ? 'शून्य' : lang === 'en' ? 'zero' : '0';
  const special = {
    hi: { 150: 'डेढ़ सौ', 250: 'ढाई सौ', 1500: 'डेढ़ हज़ार', 2500: 'ढाई हज़ार', 150000: 'डेढ़ लाख', 250000: 'ढाई लाख' },
    bn: { 1500: 'দেড় হাজার', 2500: 'আড়াই হাজার', 150000: 'দেড় লাখ', 250000: 'আড়াই লাখ' },
  };
  if (special[lang]?.[n]) return special[lang][n];
  const u = UNITS[lang];
  // "saade teen hazaar" style for x,500 between 3,500 and 99,500
  if (n >= 3500 && n < 100000 && n % 1000 === 500) {
    const th = Math.floor(n / 1000);
    if (lang === 'hi') return `साढ़े ${HI_1_99[th]} हज़ार`;
    if (lang === 'bn') return `সাড়ে ${th} হাজার`;
  }
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const th = Math.floor((n % 1e5) / 1000);
  const h = Math.floor((n % 1000) / 100);
  const r = n % 100;
  const out = [];
  if (crore) out.push(`${crore < 100 ? small(crore, lang) : crore} ${u.crore}`);
  if (lakh) out.push(`${small(lakh, lang)} ${u.lakh}`);
  if (th) out.push(`${small(th, lang)} ${u.thousand}`);
  if (h) out.push(`${small(h, lang)} ${u.hundred}`);
  if (r) out.push(small(r, lang));
  return out.join(' ');
}

export function amountPhrase(n, lang) {
  return `₹${formatINR(n)} (${amountWords(n, lang)})`;
}

// ---------- parsing ----------

export const NUMWORDS = {
  // Hindi / Hinglish
  ek: 1, ik: 1, do: 2, teen: 3, tin: 3, char: 4, chaar: 4, char_: 4, paanch: 5, panch: 5, paach: 5, panc: 5,
  chhe: 6, chhah: 6, chah: 6, chhai: 6, saat: 7, sat: 7, aath: 8, aat: 8, nau: 9, das: 10, dus: 10,
  gyarah: 11, gyaarah: 11, barah: 12, baarah: 12, terah: 13, chaudah: 14, chodah: 14, pandrah: 15, pandra: 15,
  solah: 16, sola: 16, satrah: 17, satra: 17, atharah: 18, athara: 18, unnis: 19, unees: 19, bees: 20, bis: 20,
  ikkees: 21, ikkis: 21, bais: 22, baees: 22, teis: 23, tees_: 23, chaubees: 24, chaubis: 24, pachees: 25,
  pachis: 25, pacchis: 25, pachchis: 25, chhabbees: 26, chhabbis: 26, sattais: 27, sattaees: 27, atthais: 28,
  untees: 29, tees: 30, tis: 30, chalees: 40, chalis: 40, chaalis: 40, pachaas: 50, pachas: 50, saath: 60,
  sattar: 70, assi: 80, nabbe: 90,
  // Bengali (romanized)
  dui: 2, choy: 6, noy: 9, dosh: 10, egaro: 11, baro: 12, tero: 13, choddo: 14, ponero: 15, kuri: 20,
  // Tamil (romanized, a few)
  onnu: 1, rendu: 2, moonu: 3, naalu: 4, anju: 5, aaru: 6, ezhu: 7, ettu: 8, ombodhu: 9, pathu: 10,
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
delete NUMWORDS.char_; delete NUMWORDS.tees_;

const MULT = {
  sau: 100, so: 100, shau: 100, sho: 100, hundred: 100,
  hazaar: 1000, hazar: 1000, hajar: 1000, hajaar: 1000, hazzar: 1000, thousand: 1000, k: 1000, aayiram: 1000,
  lakh: 1e5, lac: 1e5, laakh: 1e5, lakhs: 1e5, lacs: 1e5, latcham: 1e5,
  crore: 1e7, karod: 1e7, karor: 1e7, koti: 1e7, crores: 1e7,
};
const FRAC = { dedh: 1.5, derh: 1.5, der: 1.5, dhai: 2.5, dhaai: 2.5, adhai: 2.5, arai: 2.5, araai: 2.5 };
const MOD = { saade: 0.5, sade: 0.5, sare: 0.5, sadhe: 0.5, saare: 0.5, sava: 0.25, sawa: 0.25, paune: -0.25, pone: -0.25 };
const MONEY = new Set(['rs', 'rupaye', 'rupay', 'rupees', 'rupee', 'rupiya', 'taka', 'inr', 'paise']);
const JOIN = new Set(['aur', 'and', 'or']);

function tokenValue(tok) {
  let m;
  if ((m = tok.match(/^(\d+(?:\.\d+)?)k$/))) return { num: parseFloat(m[1]) * 1000, k: true };
  if ((m = tok.match(/^(?:rs)?(\d+(?:\.\d+)?)(?:rs|\/-)?$/))) return { num: parseFloat(m[1]) };
  if (tok in NUMWORDS) return { num: NUMWORDS[tok] };
  if (tok in FRAC) return { frac: FRAC[tok] };
  if (tok in MOD) return { mod: MOD[tok] };
  if (tok in MULT) return { mult: MULT[tok] };
  return null;
}

// Returns the most likely money amount in the text, or null.
export function parseAmount(r) {
  const toks = r.split(/\s+/).filter(Boolean);
  const groups = [];
  let g = null;
  let moneyNext = false;
  const close = () => { if (g) { groups.push(g); g = null; } };
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    const v = tokenValue(tok);
    if (MONEY.has(tok)) { if (g) g.money = true; else moneyNext = true; continue; }
    if (!v) {
      if (g && JOIN.has(tok) && tokenValue(toks[i + 1] || '')) continue;
      close();
      moneyNext = false;
      continue;
    }
    if (!g) { g = { total: 0, cur: 0, mod: 0, mult: false, money: moneyNext, any: false }; moneyNext = false; }
    if (v.mod !== undefined) { g.mod = v.mod; continue; }
    if (v.num !== undefined) {
      if (v.k) { g.total += g.cur; g.cur = 0; g.total += v.num; g.mult = true; g.any = true; continue; }
      g.cur += v.num + g.mod; g.mod = 0; g.any = true; continue;
    }
    if (v.frac !== undefined) { g.cur += v.frac; g.any = true; continue; }
    if (v.mult !== undefined) {
      g.mult = true; g.any = true;
      if (v.mult === 100) g.cur = (g.cur || 1) * 100;
      else { g.total += (g.cur || 1) * v.mult; g.cur = 0; }
    }
  }
  close();
  const vals = groups.filter(x => x.any).map(x => ({ value: Math.round(x.total + x.cur), strong: x.mult || x.money }))
    .filter(x => x.value >= 10);
  if (!vals.length) return null;
  const strong = vals.filter(x => x.strong);
  const pool = strong.length ? strong : vals;
  return pool.reduce((a, b) => (b.value > a.value ? b : a)).value;
}
