// Date helpers (all dates are IST calendar dates as 'YYYY-MM-DD') and relative /
// festival date parsing from romanized text. Weekdays are always computed here,
// never by the LLM.

export function todayIST(ms) {
  return new Date(ms + 330 * 60000).toISOString().slice(0, 10);
}
export function ymd(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
export function iso(y, m, d) { return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10); }
export function addDays(s, n) { const { y, m, d } = ymd(s); return iso(y, m, d + n); }
export function endOfMonth(y, m) { return iso(y, m + 1, 0); }
export function weekday(s) { const { y, m, d } = ymd(s); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
function daysIn(y, m) { return ymd(endOfMonth(y, m)).d; }
function clampDay(y, m, d) { return iso(y, m, Math.min(d, daysIn(y, m))); }
export function addMonths(s, n) { const { y, m, d } = ymd(s); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return clampDay(t.getUTCFullYear(), t.getUTCMonth() + 1, d); }

// Festival dates. Lunar festivals move every year: check these before a demo.
export const FESTIVALS = {
  holi: ['2026-03-04', '2027-03-22', '2028-03-11'],
  diwali: ['2026-11-08', '2027-10-29', '2028-10-17'],
  sankranti: ['2027-01-14', '2028-01-15'],
  pongal: ['2027-01-15', '2028-01-15'],
  eid: ['2026-03-20', '2027-03-10', '2028-02-27'],
  christmas: ['2026-12-25', '2027-12-25', '2028-12-25'],
};
const FEST_ALIASES = {
  holi: 'holi', diwali: 'diwali', deewali: 'diwali', dipawali: 'diwali', deepawali: 'diwali', deepavali: 'diwali',
  sankranti: 'sankranti', sankranthi: 'sankranti', pongal: 'pongal', eid: 'eid', christmas: 'christmas', xmas: 'christmas',
};

export const MONTHS = {
  january: 1, jan: 1, janwari: 1, janvari: 1, janauri: 1,
  february: 2, feb: 2, farvari: 2, farwari: 2, febuary: 2, february_: 2,
  march: 3, april: 4, apr: 4, aprail: 4, may: 5,
  june: 6, jun: 6, joon: 6, july: 7, jul: 7, julai: 7,
  august: 8, aug: 8, agast: 8, september: 9, sep: 9, sept: 9, sitambar: 9,
  october: 10, oct: 10, aktubar: 10, aktoobar: 10, november: 11, nov: 11, navambar: 11,
  december: 12, dec: 12, disambar: 12,
};
delete MONTHS.february_;

const DAYW = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, pandra: 15, solah: 16, satrah: 17, atharah: 18,
  unnis: 19, bees: 20, ikkees: 21, bais: 22, teis: 23, chaubees: 24, pachees: 25, chhabbees: 26, sattais: 27,
  atthais: 28, untees: 29, tees: 30, ikattis: 31, ikatees: 31,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  dui: 2, tin: 3, dosh: 10, ponero: 15,
};
const SMALLW = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, chhe: 6, saat: 7, aath: 8, das: 10, pandrah: 15, one: 1, two: 2, three: 3, four: 4, dui: 2, tin: 3 };

const num = (t, table) => (/^\d+$/.test(t) ? parseInt(t, 10) : table[t]);
const alt = obj => Object.keys(obj).sort((a, b) => b.length - a.length).join('|');
const D = `(\\d{1,2}|${alt(DAYW)})(?:st|nd|rd|th)?`;
const M = `(${alt(MONTHS)})`;
const N = `(\\d{1,3}|${alt(SMALLW)})`;
const END = '(?:end|ke end|ka end|ke aakhir|ke akhir|aakhir|akhir|last|ke last|shesh|shesher|kadaisi)';

function nextFestival(key, today) {
  const list = FESTIVALS[key] || [];
  return list.find(d => d >= today) || null;
}
function nextDayOfMonth(today, day) {
  const { y, m, d } = ymd(today);
  if (day >= d && day <= daysIn(y, m)) return iso(y, m, day);
  const t = ymd(addMonths(iso(y, m, 1), 1));
  return clampDay(t.y, t.m, day);
}
function nextMonthDay(today, month, day) {
  const { y } = ymd(today);
  let c = clampDay(y, month, day);
  if (c < today) c = clampDay(y + 1, month, day);
  return c;
}
function nextMonthEnd(today, month) {
  const { y } = ymd(today);
  let c = endOfMonth(y, month);
  if (c < today) c = endOfMonth(y + 1, month);
  return c;
}

// Parses the first date expression. Returns {iso, phrase, ambiguous, label} or null.
export function parseDate(r, today) {
  let m;
  const res = (isoDate, phrase, ambiguous = false, label = null) => isoDate && ({ iso: isoDate, phrase, ambiguous, label });

  // festivals: "holi ke baad", "diwali tak", "after diwali"
  const festRe = new RegExp(`\\b(after\\s+)?(${alt(FEST_ALIASES)})(\\s+(?:ke|ka|ki|er|ku)?\\s*(baad|bad|after|pore|por|piragu)|\\s+se\\s+pehle|\\s+(?:ke|ka)?\\s*pehle|\\s+before)?\\b`);
  if ((m = r.match(festRe)) && FEST_ALIASES[m[2]]) {
    const key = FEST_ALIASES[m[2]];
    const base = nextFestival(key, today);
    if (base) {
      const after = !!(m[1] || m[4]);
      const before = /pehle|before/.test(m[3] || '');
      const d = after ? addDays(base, 1) : before ? addDays(base, -1) : base;
      return res(d, m[0], true, key);
    }
  }
  // "feb end", "end of february"
  if ((m = r.match(new RegExp(`\\b${M}\\s+${END}\\b`)))) return res(nextMonthEnd(today, MONTHS[m[1]]), m[0]);
  if ((m = r.match(new RegExp(`\\bend\\s+of\\s+${M}\\b`)))) return res(nextMonthEnd(today, MONTHS[m[1]]), m[0]);
  // "15 january", "pandrah january", "15th of jan"
  if ((m = r.match(new RegExp(`\\b${D}\\s+(?:of\\s+)?${M}\\b`)))) return res(nextMonthDay(today, MONTHS[m[2]], num(m[1], DAYW)), m[0]);
  // "january 15"
  if ((m = r.match(new RegExp(`\\b${M}\\s+${D}\\b`)))) return res(nextMonthDay(today, MONTHS[m[1]], num(m[2], DAYW)), m[0]);
  // "15 tareekh"
  if ((m = r.match(new RegExp(`\\b${D}\\s+(?:tareekh|tarikh|taarikh|tarik|tareek|tarikhe|tarikhey|date)\\b`)))) return res(nextDayOfMonth(today, num(m[1], DAYW)), m[0]);
  // dd/mm(/yyyy)
  if ((m = r.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
    const d = +m[1], mo = +m[2];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      if (m[3]) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return res(clampDay(y, mo, d), m[0]); }
      return res(nextMonthDay(today, mo, d), m[0]);
    }
  }
  // "agle mahine ke end"
  if ((m = r.match(new RegExp(`\\b(?:agle|next|porer|aduththa)\\s+(?:mahine|month|mash|maasam)\\s+${END}\\b`)))) {
    const t = ymd(addMonths(iso(ymd(today).y, ymd(today).m, 1), 1));
    return res(endOfMonth(t.y, t.m), m[0]);
  }
  // "month end", "mahine ke end"
  if ((m = r.match(new RegExp(`\\b(?:mahine|month|mahina|maser)\\s+${END}\\b|\\bend\\s+of\\s+(?:the\\s+)?month\\b`)))) {
    const { y, m: mo } = ymd(today);
    let e = endOfMonth(y, mo);
    if (e <= today) { const t = ymd(addMonths(iso(y, mo, 1), 1)); e = endOfMonth(t.y, t.m); }
    return res(e, m[0]);
  }
  // "agle mahine" / "next month" -> end of next month (ambiguous, read back)
  if ((m = r.match(/\b(?:agle|next|porer|aduththa)\s+(?:mahine|month|mash|maasam)\b/))) {
    const t = ymd(addMonths(iso(ymd(today).y, ymd(today).m, 1), 1));
    return res(endOfMonth(t.y, t.m), m[0], true, 'next_month');
  }
  if ((m = r.match(/\b(?:agle|next)\s+(?:hafte|week)\b/))) return res(addDays(today, 7), m[0]);
  if ((m = r.match(new RegExp(`\\b${N}\\s+(?:hafte|hafton|haftay|week|weeks|saptah|sopta)\\b`)))) return res(addDays(today, 7 * num(m[1], SMALLW)), m[0]);
  if ((m = r.match(new RegExp(`\\b${N}\\s+(?:din|dino|dinon|days|day|dine)\\b`)))) return res(addDays(today, num(m[1], SMALLW)), m[0]);
  if ((m = r.match(new RegExp(`\\b${N}\\s+(?:mahine|mahino|months|month|mash)\\s+(?:mein|me|main|in|baad|bad|pore)\\b`)))) return res(addMonths(today, num(m[1], SMALLW)), m[0]);
  if ((m = r.match(/\b(?:parso|parson|porshu)\b/))) return res(addDays(today, 2), m[0]);
  if ((m = r.match(/\b(?:kal|tomorrow|kaal|naalai)\b/))) return res(addDays(today, 1), m[0], true);
  if ((m = r.match(/\b(?:aaj|today|aj|indru)\b/))) return res(today, m[0]);
  return null;
}
