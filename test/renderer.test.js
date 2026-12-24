'use strict';
// Drives the real renderer inside jsdom with a stubbed IPC bridge.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const recurrence = require('../src/recurrence.js');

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

  let made = 0;
  const record = (name) => (...args) => {
    calls.push({ name, args });
    if (name === 'createTask') return Promise.resolve({ ok: true, id: `new${++made}` });
    return Promise.resolve({ ok: true });
  };

  win.api = {
    rec: {
      parseRule: recurrence.parseRule,
      stripRule: recurrence.stripRule,
      withRule: recurrence.withRule,
      labels: recurrence.LABELS,
      labelFor: recurrence.labelFor,
      ruleDays: recurrence.ruleDays,
      daysRule: recurrence.daysRule,
    },
    moveToList: record('moveToList'),
    reorderTask: record('reorderTask'),
    reorderMyDay: record('reorderMyDay'),
    reorderLists: record('reorderLists'),
    indentTask: record('indentTask'),
    authStatus: async () => ({ signedIn: snap.signedIn, hasClient: snap.hasClient !== false }),
    signIn: record('signIn'),
    chooseCredentials: record('chooseCredentials'),
    signOut: record('signOut'),
    openPermissions: record('openPermissions'),
    profile: async () => snap.profile ?? null,
    snapshot: async () => snap,
    createList: record('createList'),
    renameList: record('renameList'),
    deleteList: record('deleteList'),
    createTask: record('createTask'),
    updateTask: record('updateTask'),
    setCompleted: record('setCompleted'),
    deleteTask: record('deleteTask'),
    deleteSeries: record('deleteSeries'),
    setSeriesRule: record('setSeriesRule'),
    seriesCount: async () => snap.seriesCount ?? 0,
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
  assert.deepEqual(smart, ['My Day', 'Important', 'Planned', 'All Tasks']);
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
  $$(win, '#smart .nav-item')[3].dispatchEvent(new win.Event('click')); // All Tasks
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

/* ------------------------------------------------- features from To Do -- */

const { MARKER } = require('../src/recurrence.js');

test('search filters by title and notes, and Escape clears it', async () => {
  const { win } = await boot();
  $$(win, '#smart .nav-item')[3].dispatchEvent(new win.Event('click')); // All Tasks
  const search = $(win, '#search');
  search.value = 'wom';
  search.dispatchEvent(new win.Event('input'));
  assert.deepEqual(titles(win), ['Wombat']);
  assert.match($(win, '#view-sub').textContent, /1 match/);

  win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(search.value, '');
  assert.ok(titles(win).length > 1);
});

test('Planned groups by when things are due', async () => {
  const today = new Date().toLocaleDateString('en-CA');
  const { win } = await boot(
    snapshot({
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'a', title: 'late', due: '2020-01-01T00:00:00.000Z', status: 'needsAction' },
            { id: 'b', title: 'now', due: `${today}T00:00:00.000Z`, status: 'needsAction' },
            { id: 'c', title: 'undated', status: 'needsAction' },
          ],
        },
      ],
    })
  );
  $$(win, '#smart .nav-item')[2].dispatchEvent(new win.Event('click')); // Planned
  const heads = $$(win, '.group-head').map((h) => h.textContent);
  assert.deepEqual(heads, ['Overdue', 'Today']);
  assert.equal(titles(win).includes('undated'), false, 'undated tasks stay out of Planned');
});

test('sorting alphabetically reorders the list', async () => {
  const { win } = await boot();
  $$(win, '#smart .nav-item')[3].dispatchEvent(new win.Event('click'));
  const sort = $(win, '#sort');
  sort.value = 'alpha';
  sort.dispatchEvent(new win.Event('change'));
  assert.deepEqual(titles(win), ['make tempura', 'Wombat']);
});

test('steps are counted on the parent and hidden from the main list', async () => {
  const { win } = await boot(
    snapshot({
      myDay: ['p1'],
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'p1', title: 'dinner', status: 'needsAction' },
            { id: 's1', title: 'buy pork', parent: 'p1', status: 'completed' },
            { id: 's2', title: 'marinate', parent: 'p1', status: 'needsAction' },
          ],
        },
      ],
    })
  );
  assert.deepEqual(titles(win), ['dinner'], 'steps do not appear as their own rows');
  assert.ok($$(win, '.chip').some((c) => c.textContent === '1 of 2'));

  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.deepEqual($$(win, '.step-title').map((n) => n.textContent), ['buy pork', 'marinate']);
});

test('a repeat rule shows as a chip and is stripped out of the notes box', async () => {
  const { win } = await boot(
    snapshot({
      myDay: ['r1'],
      lists: [
        {
          id: 'L1', title: 'Home',
          tasks: [{ id: 'r1', title: 'stretch', notes: `morning\n${MARKER} daily`, status: 'needsAction' }],
        },
      ],
    })
  );
  assert.ok($$(win, '.chip').some((c) => c.textContent === '↻ Every day'));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#d-repeat').value, 'daily');
  assert.equal($(win, '#d-notes').value, 'morning', 'the marker line is hidden');
});

test('choosing a repeat writes the rule into notes and dates the task', async () => {
  const { win, calls } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  const sel = $(win, '#d-repeat');
  sel.value = 'weekdays';
  sel.dispatchEvent(new win.Event('change'));
  await new Promise((r) => setTimeout(r, 20));
  const patch = calls.find((c) => c.name === 'updateTask').args[2];
  assert.match(patch.notes, /weekdays/);
  assert.ok(patch.due, 'a repeating task needs a due date to count from');
});

test('editing notes keeps an existing repeat rule intact', async () => {
  const { win, calls } = await boot(
    snapshot({
      myDay: ['r1'],
      lists: [
        {
          id: 'L1', title: 'Home',
          tasks: [{ id: 'r1', title: 'stretch', notes: `old\n${MARKER} daily`, status: 'needsAction' }],
        },
      ],
    })
  );
  $(win, '.task').dispatchEvent(new win.Event('click'));
  const notes = $(win, '#d-notes');
  notes.value = 'new text';
  notes.dispatchEvent(new win.Event('blur'));
  await new Promise((r) => setTimeout(r, 20));
  const sent = calls.find((c) => c.name === 'updateTask').args[2].notes;
  assert.match(sent, /new text/);
  assert.match(sent, /daily/, 'the rule must survive a notes edit');
});

test('changing the list in the detail pane moves the task', async () => {
  const { win, calls } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  const sel = $(win, '#d-list');
  sel.value = 'L1';
  sel.dispatchEvent(new win.Event('change'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls.find((c) => c.name === 'moveToList').args, ['L2', 't3', 'L1']);
});

test('list rename and delete buttons only appear on a real list', async () => {
  const { win } = await boot();
  assert.equal($(win, '#rename-list').hidden, true, 'hidden in My Day');
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#rename-list').hidden, false);
  assert.equal($(win, '#delete-list').hidden, false);
});

test('a step is created as a child in one call, not create-then-move', async () => {
  const { win, calls } = await boot(snapshot({ myDay: ['t3'] }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  $(win, '#d-step-input').value = 'first step';
  $(win, '#d-step-form').dispatchEvent(new win.Event('submit'));
  await new Promise((r) => setTimeout(r, 30));

  const made = calls.find((c) => c.name === 'createTask');
  assert.ok(made, 'the step is created');
  assert.equal(made.args[1].title, 'first step');
  assert.deepEqual(made.args[2], { parent: 't3' }, 'parented at creation time');
  assert.ok(!calls.some((c) => c.name === 'indentTask'),
    'no second call guessing the new id from a snapshot');
});

/* --------------------------------------------------- drag to set order -- */

/** Simulate a drag of one row onto another. `after` drops below the target. */
function dragRow(win, fromIdx, toIdx, after = false) {
  const rows = $$(win, '.task');
  const from = rows[fromIdx];
  const to = rows[toIdx];
  const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData: () => from.dataset.id };

  const fire = (node, type, extra = {}) => {
    const e = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: dt }, extra);
    node.dispatchEvent(e);
    return e;
  };

  // give the target a real box so "drop below" can be detected
  to.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140, left: 0, right: 0, width: 0 });

  fire(from, 'dragstart');
  fire(to, 'dragover', { clientY: after ? 135 : 105 });
  fire(to, 'drop');
}

test('rows are draggable in a list when sorted manually', async () => {
  const { win } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click')); // cook
  assert.equal($(win, '.task').draggable, true);
  assert.ok($(win, '#tasks').className.includes('reorderable'));
});

test('a sort turns off reordering but rows stay draggable to a list', async () => {
  const { win } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  const sort = $(win, '#sort');
  sort.value = 'due';
  sort.dispatchEvent(new win.Event('change'));
  assert.equal($(win, '.task').draggable, true, 'still movable to another list');
  assert.equal($(win, '#tasks').className.includes('reorderable'), false, 'but not reorderable');
});

test('dragging is off in views that span lists', async () => {
  const { win } = await boot();
  $$(win, '#smart .nav-item')[3].dispatchEvent(new win.Event('click')); // All Tasks
  assert.equal($(win, '#tasks').className.includes('reorderable'), false);
});

test('dropping below a task moves it after that task in Google', async () => {
  const { win, calls } = await boot(
    snapshot({
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'a', title: 'first', status: 'needsAction', position: '001' },
            { id: 'b', title: 'second', status: 'needsAction', position: '002' },
            { id: 'c', title: 'third', status: 'needsAction', position: '003' },
          ],
        },
      ],
    })
  );
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  assert.deepEqual(titles(win), ['first', 'second', 'third']);

  dragRow(win, 0, 2, true); // drag "first" below "third"
  await new Promise((r) => setTimeout(r, 20));

  const call = calls.find((c) => c.name === 'reorderTask');
  assert.ok(call, 'expected a reorder call');
  assert.deepEqual(call.args, ['L1', 'a', 'c'], 'moves task a to sit after task c');
});

test('dropping above a task puts it first', async () => {
  const { win, calls } = await boot(
    snapshot({
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'a', title: 'first', status: 'needsAction', position: '001' },
            { id: 'b', title: 'second', status: 'needsAction', position: '002' },
          ],
        },
      ],
    })
  );
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  dragRow(win, 1, 0, false); // drag "second" above "first"
  await new Promise((r) => setTimeout(r, 20));

  const call = calls.find((c) => c.name === 'reorderTask');
  assert.deepEqual(call.args, ['L1', 'b', null], 'null previous means top of the list');
});

test('My Day keeps its own order locally', async () => {
  const { win, calls } = await boot(
    snapshot({
      myDay: ['a', 'b'],
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'a', title: 'first', status: 'needsAction', position: '001' },
            { id: 'b', title: 'second', status: 'needsAction', position: '002' },
          ],
        },
      ],
    })
  );
  assert.deepEqual(titles(win), ['first', 'second']);
  dragRow(win, 0, 1, true);
  await new Promise((r) => setTimeout(r, 20));

  const call = calls.find((c) => c.name === 'reorderMyDay');
  assert.ok(call, 'My Day order is stored locally, not pushed to Google');
  assert.deepEqual(call.args[0], ['b', 'a']);
  assert.equal(calls.some((c) => c.name === 'reorderTask'), false);
});

test('a saved My Day order is honoured on render', async () => {
  const { win } = await boot({
    ...snapshot({
      myDay: ['a', 'b'],
      lists: [
        {
          id: 'L1', title: 'cook',
          tasks: [
            { id: 'a', title: 'first', status: 'needsAction', position: '001' },
            { id: 'b', title: 'second', status: 'needsAction', position: '002' },
          ],
        },
      ],
    }),
    myDayOrder: ['b', 'a'],
  });
  assert.deepEqual(titles(win), ['second', 'first']);
});

test('completed tasks cannot be dragged', async () => {
  const { win } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $(win, '#toggle-completed').dispatchEvent(new win.Event('click'));
  const done = $$(win, '.task.done')[0];
  assert.ok(done, 'expected a completed row');
  assert.notEqual(done.draggable, true);
});

test('the account menu opens and closes', async () => {
  const { win } = await boot();
  const btn = $(win, '#account');
  assert.ok(btn, 'expected an account button in the header');
  assert.equal($(win, '#account-menu').hidden, true, 'menu starts closed');
  btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal($(win, '#account-menu').hidden, false, 'menu opens on click');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  win.document.body.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal($(win, '#account-menu').hidden, true, 'clicking away closes it');
});

test('signing out returns to the sign-in screen', async () => {
  const { win, calls } = await boot();
  $(win, '#account').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  $(win, '#sign-out').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(calls.some((c) => c.name === 'signOut'), 'signOut should reach the bridge');
  assert.equal($(win, '#signin').hidden, false, 'sign-in screen comes back');
  assert.equal($(win, '#app').hidden, true, 'the task UI is hidden');
  assert.equal($(win, '#signin-btn').textContent, 'Sign in with Google', 'button is reset');
});

test('the account button shows the Google avatar and email', async () => {
  const { win } = await boot(
    Object.assign(snapshot(), {
      profile: { email: 'you@example.com', name: 'You', avatar: 'data:image/png;base64,iVBORw0KGgo=' },
    })
  );
  await new Promise((r) => setTimeout(r, 20));
  const img = $(win, '#account-avatar');
  assert.equal(img.hidden, false, 'avatar should be shown');
  assert.match(img.getAttribute('src'), /^data:image\//, 'avatar is a data URL, never a remote one');
  assert.ok($(win, '#account-glyph').hasAttribute('hidden'), 'fallback glyph hides');
  assert.equal($(win, '#account-head').textContent, 'you@example.com');
});

test('an older token with no profile keeps the fallback glyph', async () => {
  const { win } = await boot();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal($(win, '#account-avatar').hidden, true, 'no avatar without a profile');
  assert.ok(!$(win, '#account-glyph').hasAttribute('hidden'), 'glyph stays visible');
  assert.equal($(win, '#account-head').textContent, 'Signed in to Google Tasks');
});

/* ------------------------------------------- drag onto the sidebar -- */

/** Drag a task row onto a sidebar entry. */
function dragOnto(win, row, navEl) {
  const dt = { effectAllowed: '', dropEffect: '', setData() {}, getData: () => row.dataset.id };
  const fire = (node, type) => {
    const e = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: dt });
    node.dispatchEvent(e);
  };
  fire(row, 'dragstart');
  fire(navEl, 'dragover');
  fire(navEl, 'drop');
}

test('dragging a task onto another list moves it', async () => {
  const { win, calls } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click')); // cook
  dragOnto(win, $(win, '.task'), $$(win, '#lists .nav-item')[1]); // onto draw
  await new Promise((r) => setTimeout(r, 20));
  const move = calls.find((c) => c.name === 'moveToList');
  assert.ok(move, 'moveToList should be called');
  assert.deepEqual(move.args, ['L1', 't1', 'L2'], 'from cook, task t1, to draw');
});

test('dropping a task on the list it is already in does nothing', async () => {
  const { win, calls } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  dragOnto(win, $(win, '.task'), $$(win, '#lists .nav-item')[0]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.filter((c) => c.name === 'moveToList').length, 0);
});

test('dragging onto My Day and Important sets those flags', async () => {
  const { win, calls } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  const smart = $$(win, '#smart .nav-item');
  dragOnto(win, $(win, '.task'), smart[0]); // My Day
  await new Promise((r) => setTimeout(r, 20));
  const myDay = calls.find((c) => c.name === 'setMyDay');
  assert.ok(myDay, 'setMyDay should be called');
  assert.deepEqual(myDay.args, ['t1', true]);

  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  dragOnto(win, $(win, '.task'), $$(win, '#smart .nav-item')[1]); // Important
  await new Promise((r) => setTimeout(r, 20));
  const star = calls.find((c) => c.name === 'setImportant');
  assert.ok(star, 'setImportant should be called');
  assert.deepEqual(star.args, ['t1', true]);
});

test('Planned and All Tasks are not drop targets', async () => {
  const { win, calls } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  const smart = $$(win, '#smart .nav-item');
  dragOnto(win, $(win, '.task'), smart[2]); // Planned
  dragOnto(win, $(win, '.task'), smart[3]); // All Tasks
  await new Promise((r) => setTimeout(r, 20));
  const touched = calls.filter((c) =>
    ['moveToList', 'setMyDay', 'setImportant'].includes(c.name)
  );
  assert.equal(touched.length, 0, 'neither is something a task can go into');
});

test('lists can be dragged into a new order', async () => {
  const { win, calls } = await boot();
  const navs = $$(win, '#lists .nav-item');
  assert.equal(navs[0].draggable, true, 'list rows are draggable');

  const dt = { effectAllowed: '', dropEffect: '', setData() {} };
  const fire = (node, type, extra = {}) => {
    const e = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: dt }, extra);
    node.dispatchEvent(e);
  };
  // drop "cook" below "draw"
  navs[1].getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140, left: 0, right: 0, width: 0 });
  fire(navs[0], 'dragstart');
  fire(navs[1], 'dragover', { clientY: 135 });
  fire(navs[1], 'drop');
  await new Promise((r) => setTimeout(r, 20));

  const call = calls.find((c) => c.name === 'reorderLists');
  assert.ok(call, 'reorderLists should be called');
  assert.deepEqual(call.args[0], ['L2', 'L1'], 'draw now comes before cook');
});

test('dragging a list onto itself changes nothing', async () => {
  const { win, calls } = await boot();
  const navs = $$(win, '#lists .nav-item');
  const dt = { effectAllowed: '', dropEffect: '', setData() {} };
  const fire = (node, type, extra = {}) => {
    const e = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: dt }, extra);
    node.dispatchEvent(e);
  };
  navs[0].getBoundingClientRect = () => ({ top: 0, height: 40, bottom: 40, left: 0, right: 0, width: 0 });
  fire(navs[0], 'dragstart');
  fire(navs[0], 'dragover', { clientY: 5 });
  fire(navs[0], 'drop');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.filter((c) => c.name === 'reorderLists').length, 0);
});

/* --------------------------------------------- a repeat is one series -- */

const repeating = (extra = {}) =>
  Object.assign(
    snapshot({
      lists: [
        {
          id: 'L1',
          title: 'cook',
          tasks: [
            { id: 'r1', title: 'gym', status: 'needsAction', position: '001',
              notes: '\u{1F501} daily', due: '2026-12-19T00:00:00.000Z' },
            { id: 'p1', title: 'plain', status: 'needsAction', position: '002' },
          ],
        },
      ],
    }),
    extra
  );

test('deleting one occurrence offers to delete the whole series', async () => {
  const { win, calls } = await boot(repeating({ seriesCount: 4 }));
  const asked = [];
  win.confirm = (msg) => { asked.push(msg); return true; };

  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));
  $(win, '#d-delete').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));

  assert.match(asked[0], /all 4 occurrences/, 'the count is in the question');
  assert.match(asked[0], /completed/, 'and it says completed ones go too');
  assert.ok(calls.some((c) => c.name === 'deleteSeries'), 'deletes the series');
  assert.ok(!calls.some((c) => c.name === 'deleteTask'), 'not just the one row');
});

test('a task with no repeat is deleted on its own', async () => {
  const { win, calls } = await boot(repeating({ seriesCount: 0 }));
  const asked = [];
  win.confirm = (msg) => { asked.push(msg); return true; };

  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[1].dispatchEvent(new win.Event('click')); // the plain one
  await new Promise((r) => setTimeout(r, 20));
  $(win, '#d-delete').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));

  assert.doesNotMatch(asked[0], /occurrences/, 'no series wording');
  assert.ok(calls.some((c) => c.name === 'deleteTask'));
  assert.ok(!calls.some((c) => c.name === 'deleteSeries'));
});

test('changing the repeat propagates across the series', async () => {
  const { win, calls } = await boot(repeating({ seriesCount: 3 }));
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));

  const sel = $(win, '#d-repeat');
  sel.value = 'weekly';
  sel.dispatchEvent(new win.Event('change'));
  await new Promise((r) => setTimeout(r, 30));

  const call = calls.find((c) => c.name === 'setSeriesRule');
  assert.ok(call, 'the whole series is updated');
  assert.deepEqual(call.args, ['L1', 'r1', 'weekly']);
  assert.ok(!calls.some((c) => c.name === 'updateTask' && c.args[2] && c.args[2].notes),
    'no lone-occurrence notes write');
});

test('picking custom days propagates across the series too', async () => {
  const { win, calls } = await boot(repeating({ seriesCount: 3 }));
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));

  const sel = $(win, '#d-repeat');
  sel.value = 'custom';
  sel.dispatchEvent(new win.Event('change'));
  await new Promise((r) => setTimeout(r, 20));
  $$(win, '#d-days button')[3].dispatchEvent(new win.Event('click')); // toggle Wed
  await new Promise((r) => setTimeout(r, 30));

  const rules = calls.filter((c) => c.name === 'setSeriesRule').map((c) => c.args[2]);
  assert.ok(rules.length >= 1, 'the series is updated');
  assert.ok(rules.every((r) => r === null || /^days:/.test(r)), `got ${JSON.stringify(rules)}`);
});

test('the steps note says what the next occurrence inherits', async () => {
  const snap = snapshot({
    lists: [{
      id: 'L1', title: 'cook',
      tasks: [
        { id: 'r1', title: 'morning', status: 'needsAction', position: '001',
          notes: '\u{1F501} daily', due: '2026-12-19T00:00:00.000Z' },
        { id: 's1', title: 'stretch', status: 'needsAction', position: '001', parent: 'r1' },
        { id: 's2', title: 'coffee', status: 'needsAction', position: '002', parent: 'r1' },
        { id: 's3', title: 'call the bank', status: 'needsAction', position: '003',
          parent: 'r1', notes: '\u{1F501} once' },
      ],
    }],
  });
  const { win } = await boot(snap);
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));

  const note = $(win, '#d-steps-note');
  assert.equal(note.hidden, false, 'the note shows on a repeating task');
  assert.match(note.textContent, /2 steps come back/);
  assert.match(note.textContent, /1 dropped/);

  const rows = $$(win, '.step');
  assert.equal(rows.length, 3, 'each step is one row, not wrapped onto two');
  assert.ok(rows[2].className.includes('once'), 'the one-off step is marked');
  assert.ok(!rows[0].className.includes('once'));

  // every step of a repeating task carries its own visible toggle
  const pills = $$(win, '.step-repeat');
  assert.equal(pills.length, 3, 'one pill per step');
  assert.deepEqual(pills.map((p) => p.textContent), ['Repeats', 'Repeats', 'Just today']);
  assert.deepEqual(pills.map((p) => p.getAttribute('aria-pressed')), ['true', 'true', 'false']);
});

test('steps can be marked before the task itself repeats', async () => {
  const snap = snapshot({
    lists: [{
      id: 'L1', title: 'cook',
      tasks: [
        { id: 'p1', title: 'plain', status: 'needsAction', position: '001' },
        { id: 's1', title: 'a step', status: 'needsAction', position: '001', parent: 'p1' },
      ],
    }],
  });
  const { win } = await boot(snap);
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));

  // the control is available before the task repeats -- that is the order
  // people actually work in
  assert.equal($(win, '#d-steps-note').hidden, false);
  assert.match($(win, '#d-steps-note').textContent, /Set a repeat/);
  assert.equal($$(win, '.step-repeat').length, 1, 'the toggle is still offered');
});

test('marking one step as just-today leaves the others repeating', async () => {
  // the Lab case: three steps, only the first should not come back
  const snap = snapshot({
    lists: [{
      id: 'L1', title: 'cook',
      tasks: [
        { id: 'lab', title: 'Lab', status: 'needsAction', position: '001' },
        { id: 'k1', title: 'go over code', status: 'needsAction', position: '001', parent: 'lab' },
        { id: 'k2', title: 'figure out next step', status: 'needsAction', position: '002', parent: 'lab' },
        { id: 'k3', title: 'look at obsidian', status: 'needsAction', position: '003', parent: 'lab' },
      ],
    }],
  });
  const { win, calls } = await boot(snap);
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 20));

  const pills = $$(win, '.step-repeat');
  assert.equal(pills.length, 3, 'every step is markable, repeat or not');
  assert.deepEqual(pills.map((p) => p.textContent), ['Repeats', 'Repeats', 'Repeats']);

  pills[0].dispatchEvent(new win.Event('click')); // only the first is for today
  await new Promise((r) => setTimeout(r, 20));

  const call = calls.find((c) => c.name === 'updateTask' && c.args[1] === 'k1');
  assert.ok(call, 'the first step is updated');
  assert.match(call.args[2].notes, /\u{1F501} once/u, 'and marked as one-off');
  assert.ok(!calls.some((c) => c.name === 'updateTask' && ['k2', 'k3'].includes(c.args[1])),
    'the other two are left alone');
});

/* ------------------------------------------------ push to the next day -- */

const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toLocaleDateString('en-CA');
};
const plusDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};

/** A list holding one task, in My Day, with whatever due date is given. */
const oneTask = (extra = {}) =>
  snapshot({
    myDay: ['t1'],
    lists: [
      {
        id: 'L1',
        title: 'cook',
        tasks: [{ id: 't1', title: 'make tempura', status: 'needsAction', position: '001', ...extra }],
      },
    ],
  });

const pushed = (calls) => calls.find((c) => c.name === 'updateTask')?.args[2]?.due;

test('pushing a task due today moves it to tomorrow', async () => {
  const { win, calls } = await boot(oneTask({ due: `${today()}T00:00:00.000Z` }));
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushed(calls), `${tomorrow()}T00:00:00.000Z`);
});

test('an undated task is pushed onto tomorrow too', async () => {
  const { win, calls } = await boot(oneTask());
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushed(calls), `${tomorrow()}T00:00:00.000Z`);
});

test('an overdue task lands on tomorrow, not on another day in the past', async () => {
  const { win, calls } = await boot(oneTask({ due: '2020-01-01T00:00:00.000Z' }));
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushed(calls), `${tomorrow()}T00:00:00.000Z`,
    'counting from the overdue date would leave it overdue');
});

test('a task dated further out just slips by one day', async () => {
  const { win, calls } = await boot(oneTask({ due: `${plusDays(10)}T00:00:00.000Z` }));
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushed(calls), `${plusDays(11)}T00:00:00.000Z`);
});

test("pushing today's work takes it out of My Day", async () => {
  const { win, calls } = await boot(oneTask({ due: `${today()}T00:00:00.000Z` }));
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(calls.find((c) => c.name === 'setMyDay')?.args, ['t1', false],
    'it comes back by itself tomorrow, when the rollover sees the new date');
});

test('pushing a task dated further out leaves its My Day mark alone', async () => {
  const { win, calls } = await boot(oneTask({ due: `${plusDays(10)}T00:00:00.000Z` }));
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(calls.some((c) => c.name === 'setMyDay'), false,
    'that task was never today’s work');
});

test('a push says where the task went, since the row leaves the view', async () => {
  const { win } = await boot(oneTask({ due: `${today()}T00:00:00.000Z` }));
  $(win, '.task .push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal($(win, '#toast').hidden, false);
  assert.match($(win, '#toast').textContent, /make tempura/);
  assert.match($(win, '#toast').textContent, /tomorrow/);
  assert.equal($(win, '#toast').className.includes('error'), false);
});

test('pushing one occurrence of a repeat leaves the series rule alone', async () => {
  const { win, calls } = await boot(repeating({ seriesCount: 4 }));
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click'));
  $$(win, '.task')[0].querySelector('.push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));

  const patch = calls.find((c) => c.name === 'updateTask')?.args;
  assert.ok(patch, 'the occurrence itself is moved');
  assert.equal(patch[1], 'r1');
  assert.equal(patch[2].notes, undefined, 'the rule is untouched');
  assert.equal(calls.some((c) => c.name === 'setSeriesRule'), false);
  assert.equal(calls.some((c) => c.name === 'deleteSeries'), false);
});

test('completed tasks have nothing to push', async () => {
  const { win } = await boot();
  $$(win, '#lists .nav-item')[0].dispatchEvent(new win.Event('click')); // cook
  $(win, '#toggle-completed').dispatchEvent(new win.Event('click'));
  const done = $$(win, '.task.done')[0];
  assert.ok(done, 'expected a completed row');
  assert.equal(done.querySelector('.push'), null);
});

test('the detail pane names the day a push would land on', async () => {
  const { win, calls } = await boot(oneTask({ due: `${today()}T00:00:00.000Z` }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#d-push').hidden, false);
  assert.equal($(win, '#d-push-label').textContent, 'Push to tomorrow');

  $(win, '#d-push').dispatchEvent(new win.Event('click'));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushed(calls), `${tomorrow()}T00:00:00.000Z`);
});

test('a task due further out says which date a push would reach', async () => {
  const { win } = await boot(oneTask({ due: `${plusDays(10)}T00:00:00.000Z` }));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.doesNotMatch($(win, '#d-push-label').textContent, /tomorrow/);
  // pretty() adds the year once the date is outside this one
  assert.match($(win, '#d-push-label').textContent, /^Push to \w+ \d+(, \d{4})?$/);
});

test('the push row hides on a completed task', async () => {
  const { win } = await boot(
    oneTask({ status: 'completed', due: `${today()}T00:00:00.000Z` })
  );
  $(win, '#toggle-completed').dispatchEvent(new win.Event('click'));
  $(win, '.task').dispatchEvent(new win.Event('click'));
  assert.equal($(win, '#detail').hidden, false);
  assert.equal($(win, '#d-push').hidden, true);
});
