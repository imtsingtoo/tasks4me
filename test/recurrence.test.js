'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseRule, stripRule, withRule, nextDate, nextDueFrom, MARKER } = require('../src/recurrence.js');

test('reads a rule out of notes', () => {
  assert.equal(parseRule(`buy milk\n${MARKER} daily`), 'daily');
  assert.equal(parseRule(`${MARKER} WEEKLY`), 'weekly');
  assert.equal(parseRule('just notes'), null);
  assert.equal(parseRule(null), null);
  assert.equal(parseRule(`${MARKER} fortnightly`), null, 'unknown rules are ignored');
});

test('strips the marker for display', () => {
  assert.equal(stripRule(`buy milk\n${MARKER} daily`), 'buy milk');
  assert.equal(stripRule(`${MARKER} daily`), '');
  assert.equal(stripRule('plain'), 'plain');
});

test('writing a rule replaces any existing one', () => {
  const once = withRule('buy milk', 'daily');
  assert.equal(parseRule(once), 'daily');
  const twice = withRule(once, 'weekly');
  assert.equal(parseRule(twice), 'weekly');
  assert.equal(stripRule(twice), 'buy milk');
  assert.equal(withRule(twice, null), 'buy milk');
});

test('notes survive a round trip unchanged', () => {
  const notes = 'line one\nline two';
  assert.equal(stripRule(withRule(notes, 'monthly')), notes);
});

test('daily and weekly step correctly', () => {
  assert.equal(nextDate('2026-12-18', 'daily'), '2026-12-19');
  assert.equal(nextDate('2026-12-18', 'weekly'), '2026-12-25');
  assert.equal(nextDate('2026-12-31', 'daily'), '2027-01-01');
});

test('weekdays skips the weekend', () => {
  assert.equal(nextDate('2026-12-18', 'weekdays'), '2026-12-21', 'Friday -> Monday');
  assert.equal(nextDate('2026-12-21', 'weekdays'), '2026-12-22', 'Monday -> Tuesday');
  assert.equal(nextDate('2026-12-19', 'weekdays'), '2026-12-21', 'Saturday -> Monday');
});

test('monthly clamps to the end of a shorter month', () => {
  assert.equal(nextDate('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(nextDate('2026-03-31', 'monthly'), '2026-04-30');
  assert.equal(nextDate('2026-01-15', 'monthly'), '2026-02-15');
});

test('yearly handles a leap day', () => {
  assert.equal(nextDate('2028-02-29', 'yearly'), '2029-03-01');
  assert.equal(nextDate('2026-06-01', 'yearly'), '2027-06-01');
});

test('catches up a stale series without filling in every missed day', () => {
  assert.equal(nextDueFrom('2026-12-01', 'daily', '2026-12-18'), '2026-12-18');
  assert.equal(nextDueFrom('2026-12-17', 'daily', '2026-12-18'), '2026-12-18');
  assert.equal(nextDueFrom('2026-12-18', 'daily', '2026-12-18'), '2026-12-19');
});

test('weekday catch-up lands on a weekday', () => {
  const d = nextDueFrom('2026-11-02', 'weekdays', '2026-12-19'); // target is a Saturday
  const day = new Date(`${d}T00:00:00Z`).getUTCDay();
  assert.ok(day >= 1 && day <= 5, `${d} should be a weekday`);
  assert.ok(d >= '2026-12-19');
});

test('an unknown rule produces nothing', () => {
  assert.equal(nextDueFrom('2026-12-18', 'hourly', '2026-12-18'), null);
});
