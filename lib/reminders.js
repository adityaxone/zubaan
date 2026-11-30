// Polite reminders: 3 days before, on the due date, then at most one a week,
// at most 3 in total. Then stop and tell the creditor. Paused while DISPUTED.
import * as S from './store.js';
import { todayIST, addDays } from './dates.js';
import { sendReminder, remindersStopped } from './flow.js';

const MAX = 3;

export function tick() {
  const today = todayIST(S.now());
  for (const deal of S.db().deals) {
    if (!['CONFIRMED', 'PARTLY_PAID'].includes(deal.status) || !deal.due_date || deal.type === 'KAAM') continue;
    const r = deal.reminders ||= { sent: 0, done: [], stopped: false };
    if (r.stopped) continue;
    const stages = [
      { k: 'before', date: addDays(deal.due_date, -3) },
      { k: 'due', date: deal.due_date },
      ...[7, 14, 21, 28, 35, 42].map(n => ({ k: `after${n}`, date: addDays(deal.due_date, n) })),
    ];
    // stages that fell before the deal was confirmed never fire
    const eligible = stages.filter(s => s.date <= today && !r.done.includes(s.k) && s.date > (deal.confirmed_on || '0000'));
    for (const s of stages) if (s.date <= (deal.confirmed_on || '0000') && !r.done.includes(s.k)) r.done.push(s.k);
    if (!eligible.length) continue;
    // after a jump in time, send only the latest one (no burst of reminders)
    const st = eligible[eligible.length - 1];
    for (const s of eligible) r.done.push(s.k);
    sendReminder(deal, st.k.startsWith('after') ? 'after' : st.k);
    r.sent += 1;
    if (r.sent >= MAX) { r.stopped = true; remindersStopped(deal); }
    S.save();
  }
}

export function start() { setInterval(tick, 15000); }
