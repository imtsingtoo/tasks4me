'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { StarClient, matcher, syncStars } = require('../src/google/stars.js');
const { Store } = require('../src/store.js');

const newStore = () =>
  new Store(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stars-')), 'state.json'));
const rest = (id, extra = {}) => ({
  id, title: id, status: 'needsAction', webViewLink: `https://tasks.google.com/task/${id}?sa=6`, ...extra,
});
const mcp = (id, extra = {}) => ({
  id: `m-${id}`, title: id, link: `https://tasks.google.com/task/${id}`, ...extra,
});
function fakeApi(tasks, fail) {
  const calls = [];
  return {
    calls,
    openTasks: async () => tasks,
    setStar: async (id, on) => {
      const err = fail?.(id, on);
      if (err) throw err;
      calls.push([id, on]);
    },
  };
}
const httpError = (status, message = 'x') => Object.assign(new Error(message), { status });

test('a task in My Day is starred once, and others are left alone', async () => {
  const s = newStore();
  s.setMyDay('a', true);
  const api = fakeApi([mcp('a'), mcp('b')]);
  await syncStars(api, s, [rest('a'), rest('b')]);
  await syncStars(api, s, [rest('a'), rest('b')]);
  assert.deepEqual(api.calls, [['m-a', true]]);
});

test('a task the app adds by itself is starred too', async () => {
  const s = newStore();
  s.autoAddMyDay('a');
  const api = fakeApi([mcp('a')]);
  await syncStars(api, s, [rest('a')]);
  assert.deepEqual(api.calls, [['m-a', true]]);
});

test('leaving My Day, finishing, and a new day each take the star off', async () => {
  const leave = {
    removed: (s) => s.setMyDay('a', false),
    'day over': (s) => { s.data.myDay.a = '2020-01-01'; },
    completed: () => {},
  };
  for (const [why, fn] of Object.entries(leave)) {
    const s = newStore();
    s.setMyDay('a', true);
    const api = fakeApi([mcp('a')]);
    await syncStars(api, s, [rest('a')]);
    fn(s);
    await syncStars(api, s, [rest('a', why === 'completed' ? { status: 'completed' } : {})]);
    assert.deepEqual(api.calls, [['m-a', true], ['m-a', false]], why);
    assert.deepEqual(s.data.starred, {}, why);
  }
});

test('a star the person set themselves is never removed', async () => {
  const s = newStore();
  s.setMyDay('a', true);
  const api = fakeApi([mcp('a', { starred: true })]);
  await syncStars(api, s, [rest('a')]);
  s.setMyDay('a', false);
  await syncStars(api, s, [rest('a')]);
  assert.deepEqual(api.calls, []);
});

test('a failed star is retried, and one bad task does not block the rest', async () => {
  const s = newStore();
  s.setMyDay('a', true);
  s.setMyDay('b', true);
  let broken = true;
  const api = fakeApi([mcp('a'), mcp('b')], (id) => broken && id === 'm-a' && httpError(400));
  await assert.rejects(syncStars(api, s, [rest('a'), rest('b')]));
  assert.deepEqual(api.calls, [['m-b', true]]);
  broken = false;
  await syncStars(api, s, [rest('a'), rest('b')]);
  assert.deepEqual(api.calls, [['m-b', true], ['m-a', true]]);
});

test('unstarring a task that is gone from Google is not an error', async () => {
  const s = newStore();
  s.data.starred = { a: 'm-a', b: 'm-b' };
  const api = fakeApi([], () => httpError(404));
  await syncStars(api, s, [rest('a')]); // b is no longer listed at all
  assert.deepEqual(s.data.starred, {});
});

test('without a shared link, only an unambiguous title and date will match', () => {
  const tasks = [
    rest('r1', { title: 'solo', due: '2026-12-25T00:00:00.000Z' }),
    rest('r2', { title: 'twin' }), rest('r3', { title: 'twin' }),
  ];
  const find = matcher(tasks, [
    { id: 'm1', title: 'solo', scheduledDate: '2026-12-25' },
    { id: 'm2', title: 'twin' },
  ]);
  assert.equal(find(tasks[0]).id, 'm1');
  assert.equal(find(tasks[1]), undefined);
});

test('the client pages, sends the star, and surfaces a disabled API', async () => {
  const sent = [];
  const replies = [
    [200, { structuredContent: { tasks: [mcp('a')], nextPageToken: 'p2' } }],
    [200, { content: [{ type: 'text', text: JSON.stringify({ tasks: [mcp('b')] }) }] }],
    [200, { structuredContent: {} }],
    [403, { isError: true, content: [{ type: 'text', text: 'it is disabled' }] }],
  ];
  const api = new StarClient(async () => 'tok', async (_url, opts) => {
    sent.push(JSON.parse(opts.body).params);
    const [status, result] = replies.shift();
    return { ok: status < 300, status, text: async () => JSON.stringify({ result }) };
  });
  assert.deepEqual((await api.openTasks()).map((t) => t.id), ['m-a', 'm-b']);
  assert.equal(sent[1].arguments.pageToken, 'p2');
  await api.setStar('m-a', true);
  assert.deepEqual(sent[2], { name: 'update_task', arguments: { taskId: 'm-a', starred: true } });
  await assert.rejects(api.setStar('m-a', true), (e) => e.status === 403 && /disabled/.test(e.message));
});
