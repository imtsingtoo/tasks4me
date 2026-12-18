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
