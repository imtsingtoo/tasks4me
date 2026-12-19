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

// Chosen weekdays, stored as one space-free token so the marker line stays a
// single word after the emoji: "🔁 days:mo,we,fr".
const DAY_CODES = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CUSTOM = /^days:([a-z,]+)$/;

// A marker for a step, not a schedule: this one belongs to today's occurrence
// only and is not carried forward when the series regenerates. It rides in the
// same marker line so it syncs to your phone like any other note.
const STEP_ONCE = 'once';

const LABELS = {
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'Every week',
  monthly: 'Every month',
  yearly: 'Every year',
};

/** Weekday indexes (0 = Sunday) in a days: rule, in week order. */
function ruleDays(rule) {
  const m = CUSTOM.exec(String(rule || '').toLowerCase());
  if (!m) return [];
  const seen = new Set(
    m[1].split(',').map((c) => DAY_CODES.indexOf(c.trim())).filter((i) => i >= 0)
  );
  return [...seen].sort((a, b) => a - b);
}

/** Build a days: rule from weekday indexes. No days means no rule. */
function daysRule(indexes) {
  const picked = [...new Set(indexes)].filter((i) => i >= 0 && i <= 6).sort((a, b) => a - b);
  return picked.length ? `days:${picked.map((i) => DAY_CODES[i]).join(',')}` : null;
}

function isRule(rule) {
  return RULES.includes(rule) || ruleDays(rule).length > 0;
}

/** Human label for any rule, fixed or custom. */
function labelFor(rule) {
  if (rule === STEP_ONCE) return 'Just this time';
  if (LABELS[rule]) return LABELS[rule];
  const days = ruleDays(rule);
  if (!days.length) return '';
  if (days.length === 7) return 'Every day';
  return days.map((i) => DAY_NAMES[i]).join(', ');
}

const ruleLine = (rule) => `${MARKER} ${rule}`;
const matcher = new RegExp(
  `^\\s*${MARKER}\\s*(${RULES.join('|')}|${STEP_ONCE}|days:[a-z,]+)\\s*$`,
  'i'
);

/** The rule in these notes, or null. */
function parseRule(notes) {
  if (!notes) return null;
  for (const line of String(notes).split('\n')) {
    const m = line.match(matcher);
    if (!m) continue;
    const found = m[1].toLowerCase();
    if (!CUSTOM.test(found)) return found;
    const normalised = daysRule(ruleDays(found)); // drop junk, dedupe, order
    if (normalised) return normalised;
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
    default: {
      const days = ruleDays(rule);
      if (!days.length) return null;
      // Step forward to the next chosen weekday. Seven tries is always enough.
      for (let i = 0; i < 7; i++) {
        d.setUTCDate(d.getUTCDate() + 1);
        if (days.includes(d.getUTCDay())) return toStr(d);
      }
      return null;
    }
  }
  return toStr(d);
}

/**
 * The next occurrence at or after `today`. Catches up a series that was left
 * alone for a while, without creating every missed day in between.
 */
function nextDueFrom(last, rule, today) {
  if (!isRule(rule)) return null;
  let d = nextDate(last, rule);
  let guard = 0;
  while (d < today && guard++ < 1000) d = nextDate(d, rule);
  return d;
}

module.exports = {
  MARKER, RULES, LABELS, DAY_CODES, DAY_NAMES, STEP_ONCE,
  parseRule, stripRule, withRule, nextDate, nextDueFrom,
  ruleDays, daysRule, isRule, labelFor,
};
