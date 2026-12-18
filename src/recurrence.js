'use strict';
/**
 * Recurrence for Google Tasks.
 *
 * The Tasks API v1 has no recurrence field, so the rule is stored as a marker
 * line in the task's notes — which does sync to your phone. The app regenerates
 * the next occurrence; Google itself knows nothing about the rule.
 */

const MARKER = '\u{1F501}'; // 🔁
const RULES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];

const LABELS = {
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
  yearly: 'Every year',
};

const ruleLine = (rule) => `${MARKER} ${rule}`;
const matcher = new RegExp(`^\\s*${MARKER}\\s*(${RULES.join('|')})\\s*$`, 'i');

/** The rule in these notes, or null. */
function parseRule(notes) {
  if (!notes) return null;
  for (const line of String(notes).split('\n')) {
    const m = line.match(matcher);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

/** Notes without the marker line, for display and editing. */
function stripRule(notes) {
  if (!notes) return '';
  return String(notes)
    .split('\n')
    .filter((l) => !matcher.test(l))
    .join('\n')
    .replace(/\s+$/, '');
}

/** Put `rule` into `notes`, replacing any existing marker. null removes it. */
function withRule(notes, rule) {
  const body = stripRule(notes);
  if (!rule) return body;
  return body ? `${body}\n${ruleLine(rule)}` : ruleLine(rule);
}

const toDate = (s) => {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const toStr = (d) => d.toISOString().slice(0, 10);

/** The next date after `from` under `rule`. Both are YYYY-MM-DD. */
function nextDate(from, rule) {
  const d = toDate(from);
  switch (rule) {
    case 'daily':
      d.setUTCDate(d.getUTCDate() + 1);
      break;
    case 'weekdays': {
      do {
        d.setUTCDate(d.getUTCDate() + 1);
      } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
      break;
    }
    case 'weekly':
      d.setUTCDate(d.getUTCDate() + 7);
      break;
    case 'monthly': {
      const day = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + 1);
      // Clamp: the 31st of a 30-day month lands on the 30th.
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, last));
      break;
    }
    case 'yearly':
      d.setUTCFullYear(d.getUTCFullYear() + 1);
      break;
    default:
      return null;
  }
  return toStr(d);
}

/**
 * The next occurrence at or after `today`. Catches up a series that was left
 * alone for a while, without creating every missed day in between.
 */
function nextDueFrom(last, rule, today) {
  if (!RULES.includes(rule)) return null;
  let d = nextDate(last, rule);
  let guard = 0;
  while (d < today && guard++ < 1000) d = nextDate(d, rule);
  return d;
}

module.exports = { MARKER, RULES, LABELS, parseRule, stripRule, withRule, nextDate, nextDueFrom };
