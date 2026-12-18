'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { TasksClient, toDue, fromDue } = require('../src/google/tasks.js');

/** Build a fake fetch that replays queued responses and records calls. */
function fakeFetch(queue) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), ...opts });
    const next = queue.shift();
    if (!next) throw new Error('fakeFetch: no response queued');
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      text: async () => (next.body === undefined ? '' : JSON.stringify(next.body)),
      json: async () => next.body,
    };
  };
  fn.calls = calls;
  return fn;
}

const token = async () => 'tok';

test('due date helpers round-trip', () => {
  assert.equal(toDue('2026-12-25'), '2026-12-25T00:00:00.000Z');
  assert.equal(toDue(null), null);
  assert.equal(fromDue('2026-12-25T00:00:00.000Z'), '2026-12-25');
  assert.equal(fromDue(null), null);
});

test('sends a bearer token and parses the body', async () => {
  const f = fakeFetch([{ status: 200, body: { items: [{ id: 'l1', title: 'Books' }] } }]);
  const api = new TasksClient(token, f);
  const lists = await api.taskLists();
  assert.deepEqual(lists, [{ id: 'l1', title: 'Books' }]);
  assert.equal(f.calls[0].headers.Authorization, 'Bearer tok');
});

test('follows pagination until nextPageToken runs out', async () => {
  const f = fakeFetch([
    { status: 200, body: { items: [{ id: 'a' }], nextPageToken: 'p2' } },
    { status: 200, body: { items: [{ id: 'b' }] } },
  ]);
  const api = new TasksClient(token, f);
  const tasks = await api.tasks('list1');
  assert.deepEqual(tasks.map((t) => t.id), ['a', 'b']);
  assert.match(f.calls[1].url, /pageToken=p2/);
});

test('retries on 429 then succeeds', async () => {
  const f = fakeFetch([{ status: 429 }, { status: 200, body: { items: [] } }]);
  const api = new TasksClient(token, f);
  await api.taskLists();
  assert.equal(f.calls.length, 2);
});

test('surfaces the API error message', async () => {
  const f = fakeFetch([{ status: 400, body: { error: { message: 'Invalid task ID' } } }]);
  const api = new TasksClient(token, f);
  await assert.rejects(() => api.tasks('bad'), /Invalid task ID/);
});

test('un-completing clears the completed timestamp', async () => {
  const f = fakeFetch([{ status: 200, body: {} }, { status: 200, body: {} }]);
  const api = new TasksClient(token, f);

  await api.setCompleted('l', 't', true);
  assert.deepEqual(JSON.parse(f.calls[0].body), { status: 'completed' });

  await api.setCompleted('l', 't', false);
  assert.deepEqual(JSON.parse(f.calls[1].body), { status: 'needsAction', completed: null });
});

test('ids with awkward characters are encoded', async () => {
  const f = fakeFetch([{ status: 200, body: {} }]);
  const api = new TasksClient(token, f);
  await api.updateTask('a/b', 'c d', { title: 'x' });
  assert.match(f.calls[0].url, /lists\/a%2Fb\/tasks\/c%20d/);
});

test('204 responses come back as null rather than crashing', async () => {
  const f = fakeFetch([{ status: 204 }]);
  const api = new TasksClient(token, f);
  assert.equal(await api.deleteTask('l', 't'), null);
});
