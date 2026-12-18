'use strict';
// Drives the real renderer inside jsdom with a stubbed IPC bridge.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const HTML = path.join(__dirname, '..', 'src', 'renderer', 'index.html');
const APP = path.join(__dirname, '..', 'src', 'renderer', 'app.js');

const today = () => new Date().toLocaleDateString('en-CA');

function snapshot({ signedIn = true, lists, myDay = [], important = [] } = {}) {
  return {
    signedIn,
    lists: lists || [
      {
        id: 'L1',
        title: 'cook',
        tasks: [
          { id: 't1', title: 'make tempura', status: 'needsAction', position: '001' },
          { id: 't2', title: 'garlic noodles', status: 'completed', position: '002' },
        ],
      },
      {
        id: 'L2',
        title: 'draw',
        tasks: [{ id: 't3', title: 'Wombat', status: 'needsAction', position: '001' }],
      },
    ],
    myDay,
    important,
    fetchedAt: Date.now(),
  };
}

/** Boot the renderer. Returns { dom, win, api, calls }. */
async function boot(initial) {
  const dom = await JSDOM.fromFile(HTML, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const win = dom.window;
  const calls = [];
  let snap = initial ?? snapshot();

  const record = (name) => (...args) => {
    calls.push({ name, args });
    return Promise.resolve({ ok: true });
  };

  win.api = {
    authStatus: async () => ({ signedIn: snap.signedIn }),
    signIn: record('signIn'),
    signOut: record('signOut'),
    snapshot: async () => snap,
    createList: record('createList'),
    renameList: record('renameList'),
    deleteList: record('deleteList'),
    createTask: record('createTask'),
    updateTask: record('updateTask'),
    setCompleted: record('setCompleted'),
    deleteTask: record('deleteTask'),
    clearCompleted: record('clearCompleted'),
    setMyDay: record('setMyDay'),
    setImportant: record('setImportant'),
    getPref: async () => null,
    setPref: record('setPref'),
    onSnapshot: () => () => {},
    onStatus: () => () => {},
    onMenu: () => () => {},
  };
  win.prompt = () => null;
  win.confirm = () => true;

  win.eval(fs.readFileSync(APP, 'utf8'));
  await new Promise((r) => setTimeout(r, 30));
  return { dom, win, calls, setSnap: (s) => { snap = s; } };
}

const $ = (win, sel) => win.document.querySelector(sel);
const $$ = (win, sel) => [...win.document.querySelectorAll(sel)];
const titles = (win) => $$(win, '.task-title').map((n) => n.textContent);

test('shows the sign-in screen when not signed in', async () => {
  const { win } = await boot(snapshot({ signedIn: false }));
  assert.equal($(win, '#signin').hidden, false);
  assert.equal($(win, '#app').hidden, true);
});

test('renders lists and smart views in the sidebar', async () => {
  const { win } = await boot();
  assert.equal($(win, '#app').hidden, false);
  const sidebar = $$(win, '#lists .nav-item .label').map((n) => n.textContent);
  assert.deepEqual(sidebar, ['cook', 'draw']);
  const smart = $$(win, '#smart .nav-item .label').map((n) => n.textContent);
  assert.deepEqual(smart, ['My Day', 'All Tasks', 'Important']);
});

test('My Day starts empty and explains itself', async () => {
  const { win } = await boot();
  assert.equal($(win, '#view-title').textContent, 'My Day');
  assert.deepEqual(titles(win), []);
  assert.equal($(win, '#empty').hidden, false);
  assert.match($(win, '#empty').textContent, /Nothing planned/);
});

test('My Day shows only tasks marked for today', async () => {
  const { win } = await boot(snapshot({ myDay: ['t3'] }));
  assert.deepEqual(titles(win), ['Wombat']);
});

test('completed tasks are hidden until asked for', async () => {
  const { win } = await boot();
  $$(win, '#smart .nav-item')[1].dispatchEvent(new win.Event('click')); // All Tasks
  assert.deepEqual(titles(win).sort(), ['Wombat', 'make tempura']);

  $(win, '#toggle-completed').dispatchEvent(new win.Event('click'));
  assert.ok(titles(win).includes('garlic noodles'));
  assert.equal($(win, '#toggle-completed').textContent, 'Hide completed');
});

test('clicking a list shows just that list', async () => {
  const { win } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#view-title').textContent, 'cook');
  assert.deepEqual(titles(win), ['make tempura']);
});

test('open-task counts ignore completed tasks', async () => {
  const { win } = await boot();
  const counts = $$(win, '#lists .nav-item').map(
    (n) => n.querySelector('.count')?.textContent ?? '0'
  );
  assert.deepEqual(counts, ['1', '1']); // cook has 1 open of 2, draw has 1
});

test('ticking the circle completes the task through the API', async () => {
  const { win, calls } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task .check').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));
  const call = calls.find((c) => c.name === 'setCompleted');
  assert.deepEqual(call.args, ['L2', 't3', true]);
});

test('the star toggles Important', async () => {
  const { win, calls } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task .star').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls.find((c) => c.name === 'setImportant').args, ['t3', true]);
});

test('adding a task in My Day gives it today as the due date', async () => {
  const { win, calls } = await boot();
  $(win, '#add-input').value = 'buy skewers';
  $(win, '#add-form').dispatchEvent(new win.Event('submit'));
  await new Promise((r) => setTimeout(r, 30));
  const call = calls.find((c) => c.name === 'createTask');
  assert.equal(call.args[0], 'L1');
  assert.equal(call.args[1].title, 'buy skewers');
  assert.equal(call.args[1].due, `${today()}T00:00:00.000Z`);
});

test('blank input adds nothing', async () => {
  const { win, calls } = await boot();
  $(win, '#add-input').value = '   ';
  $(win, '#add-form').dispatchEvent(new win.Event('submit'));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.some((c) => c.name === 'createTask'), false);
});

test('task titles are rendered as text, never as markup', async () => {
  const nasty = '<img src=x onerror="window.__pwned=1">';
  const { win } = await boot(
    snapshot({
      myDay: ['x1'],
      lists: [{ id: 'L1', title: 'cook', tasks: [{ id: 'x1', title: nasty, status: 'needsAction' }] }],
    })
  );
  assert.equal(win.document.querySelectorAll('.task-title img').length, 0);
  assert.equal($(win, '.task-title').textContent, nasty);
  assert.equal(win.__pwned, undefined);
});

test('list names are rendered as text too', async () => {
  const { win } = await boot(
    snapshot({ lists: [{ id: 'L1', title: '<b>bold</b>', tasks: [] }] })
  );
  assert.equal(win.document.querySelectorAll('#lists b').length, 0);
  assert.equal($(win, '#lists .label').textContent, '<b>bold</b>');
});

test('selecting a task opens the detail pane and fills it', async () => {
  const { win } = await boot(
    snapshot({
      myDay: ['t9'],
      lists: [
        {
          id: 'L1',
          title: 'cook',
          tasks: [
            {
              id: 't9', title: 'make tempura', notes: 'use cold water',
              due: '2026-12-25T00:00:00.000Z', status: 'needsAction',
            },
          ],
        },
      ],
    })
  );
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#detail').hidden, false);
  assert.equal($(win, '#d-title').value, 'make tempura');
  assert.equal($(win, '#d-notes').value, 'use cold water');
  assert.equal($(win, '#d-due').value, '2026-12-25');
  assert.ok($(win, '#app').className.includes('with-detail'));
});

test('clicking the same task again closes the pane', async () => {
  const { win } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#detail').hidden, false);
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#detail').hidden, true);
});

test('overdue and today are labelled distinctly', async () => {
  const past = '2020-01-01T00:00:00.000Z';
  const { win } = await boot(
    snapshot({
      myDay: ['a', 'b'],
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'a', title: 'late thing', due: past, status: 'needsAction' },
            { id: 'b', title: 'today thing', due: `${today()}T00:00:00.000Z`, status: 'needsAction' },
          ],
        },
      ],
    })
  );
  const chips = $$(win, '.chip').map((c) => c.textContent);
  assert.ok(chips.some((c) => /Overdue/.test(c)), 'expected an overdue chip');
  assert.ok(chips.some((c) => /Today/.test(c)), 'expected a today chip');
  assert.equal($$(win, '.chip.overdue').length, 1);
});

test('a task with no lists to add to does not crash', async () => {
  const { win, calls } = await boot(snapshot({ lists: [] }));
  $(win, '#add-input').value = 'orphan';
  $(win, '#add-form').dispatchEvent(new win.Event('submit'));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.some((c) => c.name === 'createTask'), false);
  assert.equal($(win, '#toast').hidden, false);
});

test('deleting the open task closes the pane and calls the API', async () => {
  const { win, calls } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  $(win, '#d-delete').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls.find((c) => c.name === 'deleteTask').args, ['L2', 't3']);
  assert.equal($(win, '#detail').hidden, true);
});
