'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store.js');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tasks-')), 'state.json');

test('My Day membership persists across reloads', () => {
  const f = tmp();
  const a = new Store(f);
  a.setMyDay('t1', true);
  assert.deepEqual(new Store(f).myDayIds(), ['t1']);
});

test('My Day entries from earlier days drop off', () => {
  const f = tmp();
  const s = new Store(f);
  s.data.myDay = { old: '2020-01-01', fresh: new Date().toLocaleDateString('en-CA') };
  assert.deepEqual(s.myDayIds(), ['fresh']);
});

test('Important has no expiry', () => {
  const f = tmp();
  const s = new Store(f);
  s.setImportant('t2', true);
  assert.ok(s.isImportant('t2'));
  s.setImportant('t2', false);
  assert.equal(s.isImportant('t2'), false);
});

test('reconcile forgets metadata for deleted tasks', () => {
  const f = tmp();
  const s = new Store(f);
  s.setMyDay('gone', true);
  s.setImportant('gone', true);
  s.setImportant('stays', true);
  s.reconcile(['stays']);
  assert.deepEqual(s.importantIds(), ['stays']);
  assert.deepEqual(s.myDayIds(), []);
});

test('a corrupt state file does not throw', () => {
  const f = tmp();
  fs.writeFileSync(f, '{ not json');
  const s = new Store(f);
  assert.deepEqual(s.myDayIds(), []);
});

test('auto My Day runs once a day, so removing a task by hand sticks', () => {
  const s = new Store(tmp());

  assert.equal(s.autoAddMyDay('t1'), true, 'first time it is added');
  assert.ok(s.myDayIds().includes('t1'));

  assert.equal(s.autoAddMyDay('t1'), false, 'not added twice in one day');

  s.setMyDay('t1', false); // the person takes it out
  assert.equal(s.autoAddMyDay('t1'), false, 'and it is not quietly put back');
  assert.equal(s.myDayIds().includes('t1'), false);
});

test('a new day lets auto My Day add the task again', () => {
  const file = tmp();
  const s = new Store(file);
  s.autoAddMyDay('t1');
  s.setMyDay('t1', false);

  // pretend yesterday handled it
  const yday = new Date();
  yday.setDate(yday.getDate() - 1);
  s.data.autoMyDay.t1 = yday.toLocaleDateString('en-CA');
  s.save();

  const fresh = new Store(file);
  assert.equal(fresh.autoAddMyDay('t1'), true, 'a new day is a fresh decision');
  assert.ok(fresh.myDayIds().includes('t1'));
});

test('lists sort by the stored order, unknown ones keep their place at the end', () => {
  const s = new Store(tmp());
  const lists = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  assert.deepEqual(s.orderLists(lists).map((l) => l.id), ['a', 'b', 'c'], 'untouched by default');

  s.setListOrder(['c', 'a']);
  assert.deepEqual(s.orderLists(lists).map((l) => l.id), ['c', 'a', 'b'], 'b is new, so it trails');

  s.setListOrder(['c', 'a']);
  const added = [...lists, { id: 'd' }];
  assert.deepEqual(s.orderLists(added).map((l) => l.id), ['c', 'a', 'b', 'd'], 'stable among newcomers');
});
