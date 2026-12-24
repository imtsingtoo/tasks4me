'use strict';
/* Tasks — renderer. No framework; all user text is set with textContent. */

const $ = (id) => document.getElementById(id);
const rec = () => window.api.rec;

const el = {
  signin: $('signin'), signinBtn: $('signin-btn'), signinError: $('signin-error'),
  needsClient: $('needs-client'), chooseCreds: $('choose-creds'),
  signinHint: $('signin-hint'),
  app: $('app'), search: $('search'), smart: $('smart'), lists: $('lists'),
  addList: $('add-list'), sync: $('sync'),
  title: $('view-title'), sub: $('view-sub'), sort: $('sort'),
  renameList: $('rename-list'), deleteList: $('delete-list'),
  toggleCompleted: $('toggle-completed'),
  account: $('account'), accountMenu: $('account-menu'),
  manageAccess: $('manage-access'), signOutBtn: $('sign-out'),
  accountAvatar: $('account-avatar'), accountGlyph: $('account-glyph'),
  accountHead: $('account-head'),
  addForm: $('add-form'), addInput: $('add-input'), addSelect: $('add-list-select'),
  tasks: $('tasks'), empty: $('empty'),
  detail: $('detail'), dCheck: $('d-check'), dTitle: $('d-title'), dStar: $('d-star'),
  dSteps: $('d-steps'), dStepsNote: $('d-steps-note'),
  dStepForm: $('d-step-form'), dStepInput: $('d-step-input'),
  dMyDay: $('d-myday'), dMyDayLabel: $('d-myday-label'), dDue: $('d-due'),
  dPush: $('d-push'), dPushLabel: $('d-push-label'),
  dRepeat: $('d-repeat'), dDays: $('d-days'), dList: $('d-list'),
  dNotes: $('d-notes'), dMeta: $('d-meta'), dDelete: $('d-delete'),
  toast: $('toast'),
};

const SMART = [
  { key: 'myday', icon: '☀', label: 'My Day' },
  { key: 'important', icon: '★', label: 'Important' },
  { key: 'planned', icon: '▦', label: 'Planned' },
  { key: 'all', icon: '≡', label: 'All Tasks' },
];

const state = {
  snap: { lists: [], myDay: [], important: [], myDayOrder: [] },
  view: { kind: 'myday', listId: null },
  selId: null,
  query: '',
  sort: 'manual',
  showCompleted: false,
  busy: false,
};

/* ------------------------------------------------------------- helpers -- */

const todayStr = () => new Date().toLocaleDateString('en-CA');
const addDays = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};
/** The calendar day after `date`. YYYY-MM-DD in, YYYY-MM-DD out. */
const dayAfter = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d + 1).toLocaleDateString('en-CA');
};
const dueDate = (t) => (t.due ? String(t.due).slice(0, 10) : null);
const isDone = (t) => t.status === 'completed';
const inMyDay = (id) => state.snap.myDay.includes(id);
const isImportant = (id) => state.snap.important.includes(id);

function pretty(date) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const sameYear = dt.getFullYear() === new Date().getFullYear();
  return dt.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function dueLabel(date) {
  if (!date) return null;
  const t = todayStr();
  if (date === t) return { text: 'Today', cls: 'today' };
  if (date === addDays(1)) return { text: 'Tomorrow', cls: '' };
  if (date < t) return { text: `Overdue · ${pretty(date)}`, cls: 'overdue' };
  return { text: pretty(date), cls: '' };
}

/**
 * Where a push lands: one day later than the task is due now, and never in the
 * past. An undated task counts from today, and so does an overdue one --
 * pushing something three days late onto a date that is still behind you would
 * move it without un-sticking it.
 */
function pushTarget(t) {
  const due = dueDate(t);
  const from = !due || due < todayStr() ? todayStr() : due;
  return dayAfter(from);
}

/** How a push target reads in a label: “tomorrow”, or a date when it is further out. */
const pushWord = (date) => (date === addDays(1) ? 'tomorrow' : pretty(date));

let toastTimer;
function toast(message, kind) {
  el.toast.textContent = message;
  el.toast.className = `toast${kind === 'error' ? ' error' : ''}`;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, 4200);
}

const allTasks = () =>
  state.snap.lists.flatMap((l) => l.tasks.map((t) => ({ ...t, listId: l.id, listTitle: l.title })));

const findTask = (id) => allTasks().find((t) => t.id === id) || null;
const childrenOf = (id) => allTasks().filter((t) => t.parent === id);

/* --------------------------------------------------------- task source -- */

function scopeTasks() {
  const { kind, listId } = state.view;
  if (kind === 'list') {
    const list = state.snap.lists.find((l) => l.id === listId);
    return (list ? list.tasks : []).map((t) => ({ ...t, listId, listTitle: list?.title }));
  }
  const all = allTasks();
  if (kind === 'myday') return all.filter((t) => inMyDay(t.id));
  if (kind === 'important') return all.filter((t) => isImportant(t.id));
  if (kind === 'planned') return all.filter((t) => dueDate(t));
  return all;
}

function visibleTasks() {
  let rows = scopeTasks().filter((t) => !t.parent); // steps live in the detail pane

  if (state.query) {
    const q = state.query.toLowerCase();
    rows = rows.filter(
      (t) =>
        (t.title || '').toLowerCase().includes(q) ||
        (rec().stripRule(t.notes) || '').toLowerCase().includes(q)
    );
  }
  if (!state.showCompleted) rows = rows.filter((t) => !isDone(t));
  return sortTasks(rows);
}

function sortTasks(rows) {
  const byDue = (a, b) => {
    const ad = dueDate(a), bd = dueDate(b);
    if (ad && bd) return ad < bd ? -1 : ad > bd ? 1 : 0;
    if (ad) return -1;
    if (bd) return 1;
    return 0;
  };
  const cmp = {
    due: byDue,
    alpha: (a, b) => (a.title || '').localeCompare(b.title || ''),
    important: (a, b) => Number(isImportant(b.id)) - Number(isImportant(a.id)) || byDue(a, b),
    created: (a, b) => String(b.updated || '').localeCompare(String(a.updated || '')),
    manual: (a, b) => {
      if (state.view.kind === 'myday') {
        const o = state.snap.myDayOrder;
        const ai = o.indexOf(a.id), bi = o.indexOf(b.id);
        if (ai !== -1 || bi !== -1) return (ai === -1 ? 1e6 : ai) - (bi === -1 ? 1e6 : bi);
      }
      return String(a.position || '').localeCompare(String(b.position || ''));
    },
  }[state.sort] || (() => 0);

  return rows.sort((a, b) => {
    if (isDone(a) !== isDone(b)) return isDone(a) ? 1 : -1;
    return cmp(a, b) || byDue(a, b) || (a.title || '').localeCompare(b.title || '');
  });
}

const openCount = (tasks) => tasks.filter((t) => !isDone(t) && !t.parent).length;

/* -------------------------------------------------------------- render -- */

function navItem({ icon, label, count, active, onClick, onDropTask, listId }) {
  const b = document.createElement('button');
  b.className = `nav-item${active ? ' active' : ''}`;
  b.type = 'button';
  const i = document.createElement('span'); i.className = 'ico'; i.textContent = icon;
  const l = document.createElement('span'); l.className = 'label'; l.textContent = label;
  b.append(i, l);
  if (count) {
    const c = document.createElement('span'); c.className = 'count'; c.textContent = String(count);
    b.append(c);
  }
  b.addEventListener('click', onClick);

  // A list can also be dragged to reorder the sidebar. A task drag and a list
  // drag are told apart by what is in flight, so the two never cross.
  if (listId) {
    b.dataset.listId = listId;
    b.draggable = true;
    b.addEventListener('dragstart', (e) => {
      drag.listId = listId;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', listId);
        } catch {
          /* jsdom is fussy */
        }
      }
      b.classList.add('dragging');
    });
    b.addEventListener('dragend', () => clearDrag());
  }

  // Sidebar entries are drop targets: a row dragged onto a list moves to it,
  // and onto My Day or Important picks up that flag.
  if (onDropTask) {
    b.addEventListener('dragover', (e) => {
      if (drag.listId && listId) {
        // reordering lists: show a line, not a filled target
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const box = b.getBoundingClientRect();
        drag.listAfter = box.height ? e.clientY > box.top + box.height / 2 : false;
        drag.listOverId = listId;
        paintListDropLine();
        return;
      }
      if (!drag.task) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      b.classList.add('drop-into');
    });
    b.addEventListener('dragleave', () => b.classList.remove('drop-into'));
    b.addEventListener('drop', (e) => {
      e.preventDefault();
      b.classList.remove('drop-into');
      if (drag.listId && listId) {
        const ids = [...el.lists.querySelectorAll('[data-list-id]')].map((n) => n.dataset.listId);
        const moved = drag.listId;
        const after = drag.listAfter;
        clearDrag();
        if (moved === listId) return;
        const without = ids.filter((id) => id !== moved);
        const at = without.indexOf(listId) + (after ? 1 : 0);
        without.splice(at, 0, moved);
        act(() => window.api.reorderLists(without), 'Could not reorder your lists.');
        return;
      }
      const t = drag.task;
      clearDrag();
      if (t) onDropTask(t);
    });
  }
  return b;
}

const SMART_DROP = {
  myday: (t) => act(() => window.api.setMyDay(t.id, true), 'Could not add that to My Day.'),
  important: (t) => act(() => window.api.setImportant(t.id, true), 'Could not star that task.'),
};

function renderSidebar() {
  const all = allTasks();
  const counts = {
    myday: openCount(all.filter((t) => inMyDay(t.id))),
    important: openCount(all.filter((t) => isImportant(t.id))),
    planned: openCount(all.filter((t) => dueDate(t))),
    all: openCount(all),
  };
  el.smart.replaceChildren(
    ...SMART.map((s) =>
      navItem({
        icon: s.icon, label: s.label, count: counts[s.key],
        active: state.view.kind === s.key,
        onClick: () => setView({ kind: s.key, listId: null }),
        onDropTask: SMART_DROP[s.key],
      })
    )
  );

  el.lists.replaceChildren(
    ...state.snap.lists.map((l) =>
      navItem({
        icon: '▤', label: l.title, count: openCount(l.tasks),
        active: state.view.kind === 'list' && state.view.listId === l.id,
        onClick: () => setView({ kind: 'list', listId: l.id }),
        onDropTask: (t) => {
          if (t.listId === l.id) return; // already here
          act(() => window.api.moveToList(t.listId, t.id, l.id), 'Could not move that task.');
        },
        listId: l.id,
      })
    )
  );

  fillListSelect(el.addSelect, state.view.kind === 'list' ? state.view.listId : el.addSelect.value);
  el.addSelect.hidden = state.view.kind === 'list' || state.snap.lists.length < 2;

  const onList = state.view.kind === 'list';
  el.renameList.hidden = !onList;
  el.deleteList.hidden = !onList;
}

function fillListSelect(sel, preferred) {
  sel.replaceChildren(
    ...state.snap.lists.map((l) => {
      const o = document.createElement('option');
      o.value = l.id;
      o.textContent = l.title;
      return o;
    })
  );
  if (preferred && state.snap.lists.some((l) => l.id === preferred)) sel.value = preferred;
}

function chip(text, cls) {
  const s = document.createElement('span');
  s.className = `chip ${cls || ''}`.trim();
  s.textContent = text;
  return s;
}

/** Dragging only makes sense where an order is actually stored. */
function canReorder() {
  if (state.sort !== 'manual' || state.query) return false;
  return state.view.kind === 'list' || state.view.kind === 'myday';
}

const drag = {
  id: null, task: null, overId: null, after: false,
  listId: null, listOverId: null, listAfter: false,
};

function onDragStart(e, t) {
  drag.id = t.id;
  drag.task = t;
  e.dataTransfer.effectAllowed = 'move';
  try {
    e.dataTransfer.setData('text/plain', t.id);
  } catch {
    /* jsdom and some browsers are fussy */
  }
  e.currentTarget.classList.add('dragging');
}

function onDragOver(e, t) {
  if (!drag.id || drag.id === t.id) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  const box = e.currentTarget.getBoundingClientRect();
  const after = box.height ? e.clientY > box.top + box.height / 2 : false;
  if (drag.overId !== t.id || drag.after !== after) {
    drag.overId = t.id;
    drag.after = after;
    paintDropLine();
  }
}

function paintDropLine() {
  for (const n of document.querySelectorAll('.task')) {
    n.classList.toggle('drop-before', n.dataset.id === drag.overId && !drag.after);
    n.classList.toggle('drop-after', n.dataset.id === drag.overId && drag.after);
  }
}

function paintListDropLine() {
  for (const n of el.lists.querySelectorAll('[data-list-id]')) {
    const hit = n.dataset.listId === drag.listOverId && n.dataset.listId !== drag.listId;
    n.classList.toggle('drop-before', hit && !drag.listAfter);
    n.classList.toggle('drop-after', hit && drag.listAfter);
  }
}

function clearDrag() {
  drag.id = null;
  drag.task = null;
  drag.overId = null;
  drag.listId = null;
  drag.listOverId = null;
  for (const n of document.querySelectorAll('.nav-item')) {
    n.classList.remove('dragging', 'drop-before', 'drop-after');
  }
  for (const n of document.querySelectorAll('.nav-item.drop-into')) {
    n.classList.remove('drop-into');
  }
  for (const n of document.querySelectorAll('.task')) {
    n.classList.remove('dragging', 'drop-before', 'drop-after');
  }
}

async function onDrop(e, target) {
  e.preventDefault();
  const movedId = drag.id;
  const after = drag.after;
  clearDrag();
  if (!movedId || movedId === target.id) return;

  const rows = visibleTasks();
  const order = rows.map((r) => r.id).filter((id) => id !== movedId);
  let at = order.indexOf(target.id);
  if (at === -1) return;
  if (after) at += 1;
  order.splice(at, 0, movedId);

  if (state.view.kind === 'myday') {
    await act(() => window.api.reorderMyDay(order), 'Could not save that order.');
    return;
  }
  const idx = order.indexOf(movedId);
  const previousId = idx > 0 ? order[idx - 1] : null;
  const moved = findTask(movedId);
  if (!moved) return;
  await act(
    () => window.api.reorderTask(moved.listId, movedId, previousId),
    'Could not move that task.'
  );
}

function taskRow(t) {
  const li = document.createElement('li');
  li.className = `task${isDone(t) ? ' done' : ''}${t.id === state.selId ? ' selected' : ''}`;
  li.dataset.id = t.id;

  if (!isDone(t)) {
    // Draggable everywhere, because moving to another list always makes sense.
    // Reordering is the part that needs a stored order, so only those two
    // handlers are gated.
    li.draggable = true;
    li.addEventListener('dragstart', (e) => onDragStart(e, t));
    li.addEventListener('dragend', () => clearDrag());
    if (canReorder()) {
      li.addEventListener('dragover', (e) => onDragOver(e, t));
      li.addEventListener('drop', (e) => onDrop(e, t));
    }
    li.addEventListener('dragend', clearDrag);
  }

  const check = document.createElement('button');
  check.type = 'button';
  check.className = `check${isDone(t) ? ' done' : ''}`;
  check.setAttribute('aria-label', isDone(t) ? 'Mark not complete' : 'Mark complete');
  check.addEventListener('click', (e) => { e.stopPropagation(); toggleComplete(t); });

  const main = document.createElement('div');
  main.className = 'task-main';
  const title = document.createElement('div');
  title.className = 'task-title';
  title.textContent = t.title || 'Untitled task';
  main.append(title);

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  if (state.view.kind !== 'list' && t.listTitle) meta.append(chip(t.listTitle));

  const steps = childrenOf(t.id);
  if (steps.length) meta.append(chip(`${steps.filter(isDone).length} of ${steps.length}`));

  const d = dueLabel(dueDate(t));
  if (d) meta.append(chip(`▦ ${d.text}`, d.cls));

  const rule = rec().parseRule(t.notes);
  if (rule) meta.append(chip(`↻ ${rec().labels[rule] || rule}`));

  if (inMyDay(t.id) && state.view.kind !== 'myday') meta.append(chip('☀ My Day'));
  if (rec().stripRule(t.notes)) meta.append(chip('▤ Note'));
  if (meta.childElementCount) main.append(meta);

  const right = document.createElement('div');
  right.className = 'task-right';
  if (!isDone(t)) {
    const push = document.createElement('button');
    push.type = 'button';
    push.className = 'icon-btn push';
    push.textContent = '→';
    const to = `Push to ${pushWord(pushTarget(t))}`;
    push.title = to;
    push.setAttribute('aria-label', to);
    push.addEventListener('click', (e) => { e.stopPropagation(); pushToNextDay(t); });
    right.append(push);
  }
  const star = document.createElement('button');
  star.type = 'button';
  star.className = `icon-btn star${isImportant(t.id) ? ' on' : ''}`;
  star.textContent = '★';
  star.setAttribute('aria-label', isImportant(t.id) ? 'Remove importance' : 'Mark important');
  star.addEventListener('click', (e) => { e.stopPropagation(); setImportant(t.id, !isImportant(t.id)); });
  right.append(star);

  li.append(check, main, right);
  li.addEventListener('click', () => select(t.id));
  return li;
}

function group(rows) {
  if (state.view.kind !== 'planned') return [{ label: null, rows }];
  const t = todayStr(), tm = addDays(1), wk = addDays(7);
  const buckets = [
    { label: 'Overdue', test: (d) => d < t },
    { label: 'Today', test: (d) => d === t },
    { label: 'Tomorrow', test: (d) => d === tm },
    { label: 'This week', test: (d) => d > tm && d <= wk },
    { label: 'Later', test: (d) => d > wk },
  ];
  return buckets
    .map((b) => ({ label: b.label, rows: rows.filter((r) => b.test(dueDate(r))) }))
    .filter((g) => g.rows.length);
}

function renderTasks() {
  const rows = visibleTasks();
  const label =
    state.view.kind === 'list'
      ? state.snap.lists.find((l) => l.id === state.view.listId)?.title || 'List'
      : SMART.find((s) => s.key === state.view.kind)?.label || 'Tasks';
  el.title.textContent = state.query ? `Search · ${label}` : label;

  const open = rows.filter((t) => !isDone(t)).length;
  if (state.query) {
    el.sub.textContent = `${rows.length} match${rows.length === 1 ? '' : 'es'} for “${state.query}”`;
  } else if (state.view.kind === 'myday') {
    const d = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    el.sub.textContent = open ? `${d} · ${open} to do` : d;
  } else {
    el.sub.textContent = open === 0 ? 'Nothing left' : `${open} task${open === 1 ? '' : 's'}`;
  }
  el.toggleCompleted.textContent = state.showCompleted ? 'Hide completed' : 'Show completed';
  el.tasks.classList.toggle('reorderable', canReorder());

  const frag = document.createDocumentFragment();
  for (const g of group(rows)) {
    if (g.label) {
      const h = document.createElement('h3');
      h.className = 'group-head';
      h.textContent = g.label;
      frag.append(h);
    }
    const ul = document.createElement('ul');
    ul.className = 'tasks';
    ul.append(...g.rows.map(taskRow));
    frag.append(ul);
  }
  el.tasks.replaceChildren(frag);

  el.empty.hidden = rows.length > 0;
  if (!rows.length) {
    el.empty.textContent = state.query
      ? 'Nothing matches that search.'
      : state.view.kind === 'myday'
        ? 'Nothing planned for today. Add a task above, or use the sun icon on any task.'
        : state.view.kind === 'important'
          ? 'No important tasks. Tap a star to mark one.'
          : state.view.kind === 'planned'
            ? 'Nothing has a due date yet.'
            : 'No tasks here yet.';
  }
}

function stepRow(s, parent) {
  const li = document.createElement('li');
  const stepOnce = rec().parseRule(s.notes) === 'once';
  li.className = `step${isDone(s) ? ' done' : ''}${stepOnce ? ' once' : ''}`;
  const c = document.createElement('button');
  c.type = 'button';
  c.className = `check small${isDone(s) ? ' done' : ''}`;
  c.setAttribute('aria-label', isDone(s) ? 'Mark step not done' : 'Mark step done');
  c.addEventListener('click', () => act(
    () => window.api.setCompleted(parent.listId, s.id, !isDone(s)), 'Could not update that step.'
  ));
  const t = document.createElement('span');
  t.className = 'step-title';
  t.textContent = s.title || '';
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'icon-btn';
  x.textContent = '×';
  x.setAttribute('aria-label', 'Delete step');
  x.addEventListener('click', () => act(
    () => window.api.deleteTask(parent.listId, s.id), 'Could not delete that step.'
  ));

  li.append(c, t);

  // Always offered, even on a task that does not repeat yet: marking the
  // steps first and adding the repeat afterwards is the natural order, and
  // hiding the control until then makes it undiscoverable.
  {
    const once = stepOnce;
    const rep = document.createElement('button');
    rep.type = 'button';
    rep.className = `step-repeat${once ? '' : ' on'}`;
    rep.dataset.once = String(once);
    rep.textContent = once ? 'Just today' : 'Repeats';
    rep.title = once
      ? 'This step is only for today. Click to carry it to every occurrence.'
      : 'This step comes back each time. Click to keep it for today only.';
    rep.setAttribute('aria-pressed', String(!once));
    rep.addEventListener('click', () => act(
      () => window.api.updateTask(parent.listId, s.id, {
        notes: rec().withRule(s.notes, once ? null : 'once'),
      }),
      'Could not change that step.'
    ));
    li.append(rep);
  }

  li.append(x);
  return li;
}

function renderDetail() {
  const t = state.selId ? findTask(state.selId) : null;
  if (!t) {
    el.detail.hidden = true;
    el.app.classList.remove('with-detail');
    return;
  }
  el.detail.hidden = false;
  el.app.classList.add('with-detail');

  el.dCheck.className = `check${isDone(t) ? ' done' : ''}`;
  if (document.activeElement !== el.dTitle) el.dTitle.value = t.title || '';
  autoGrow(el.dTitle);
  el.dStar.className = `icon-btn star${isImportant(t.id) ? ' on' : ''}`;
  el.dMyDay.className = `row-btn${inMyDay(t.id) ? ' on' : ''}`;
  el.dMyDayLabel.textContent = inMyDay(t.id) ? 'In My Day' : 'Add to My Day';
  if (document.activeElement !== el.dDue) el.dDue.value = dueDate(t) || '';
  // Nothing to defer on a task that is already done.
  el.dPush.hidden = isDone(t);
  el.dPushLabel.textContent = `Push to ${pushWord(pushTarget(t))}`;
  const rule = rec().parseRule(t.notes) || '';
  const custom = rec().ruleDays(rule);
  if (document.activeElement !== el.dRepeat) {
    el.dRepeat.value = custom.length ? 'custom' : rule;
  }
  paintDayPicker(custom, el.dRepeat.value === 'custom');
  if (document.activeElement !== el.dNotes) el.dNotes.value = rec().stripRule(t.notes);
  fillListSelect(el.dList, t.listId);

  const kids = childrenOf(t.id);
  el.dSteps.replaceChildren(...kids.map((s) => stepRow(s, t)));

  // Spell out what the next occurrence will inherit, so it is not something
  // you have to work out by reading every pill.
  if (el.dStepsNote) {
    const repeats = rec().parseRule(t.notes);
    const once = kids.filter((s) => rec().parseRule(s.notes) === 'once').length;
    el.dStepsNote.hidden = !kids.length;
    if (kids.length) {
      const keep = kids.length - once;
      const plural = (n) => (n === 1 ? '' : 's');
      if (!repeats) {
        // The marks are set but inert until the task itself repeats.
        el.dStepsNote.textContent = once
          ? `Set a repeat and ${keep} step${plural(keep)} will carry over, ${once} will not`
          : `Set a repeat and these steps will carry over each time`;
      } else {
        el.dStepsNote.textContent = once
          ? `Next time: ${keep} step${plural(keep)} come${keep === 1 ? 's' : ''} back, ${once} dropped`
          : `All ${kids.length} step${plural(kids.length)} come back next time`;
      }
    }
  }

  const bits = [t.listTitle].filter(Boolean);
  if (t.updated) {
    bits.push(`Updated ${new Date(t.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`);
  }
  el.dMeta.textContent = bits.join(' · ');
}

/** Light up the chosen weekdays, and show the row only for a custom rule. */
function paintDayPicker(days, show) {
  if (!el.dDays) return;
  el.dDays.hidden = !show;
  for (const b of el.dDays.querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(days.includes(Number(b.dataset.day))));
  }
}

/** The weekdays currently lit in the picker. */
function pickedDays() {
  if (!el.dDays) return [];
  return [...el.dDays.querySelectorAll('button[aria-pressed="true"]')].map((b) =>
    Number(b.dataset.day)
  );
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight}px`;
}

function render() {
  renderSidebar();
  renderTasks();
  renderDetail();
}

/* ------------------------------------------------------------- actions -- */

function setView(view) {
  state.view = view;
  state.selId = null;
  if (view.kind === 'list') window.api.setPref('lastList', view.listId);
  render();
  el.addInput.focus();
}

function select(id) {
  state.selId = state.selId === id ? null : id;
  render();
}

async function reload(force = false) {
  const snap = await window.api.snapshot(force);
  if (!snap.signedIn) return showSignIn(true);
  state.snap = {
    lists: snap.lists || [], myDay: snap.myDay || [],
    important: snap.important || [], myDayOrder: snap.myDayOrder || [],
  };
  if (state.view.kind === 'list' && !state.snap.lists.some((l) => l.id === state.view.listId)) {
    state.view = { kind: 'myday', listId: null };
  }
  el.sync.textContent = snap.fetchedAt
    ? `Synced ${new Date(snap.fetchedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
    : '';
  render();
}

async function act(fn, errorMessage) {
  if (state.busy) return;
  state.busy = true;
  try {
    await fn();
    await reload();
  } catch (err) {
    toast(err?.message || errorMessage || 'Something went wrong.', 'error');
    await reload(true);
  } finally {
    state.busy = false;
  }
}

const toggleComplete = (t) =>
  act(() => window.api.setCompleted(t.listId, t.id, !isDone(t)), 'Could not update that task.');

const setImportant = (id, on) =>
  act(() => window.api.setImportant(id, on), 'Could not change importance.');

/**
 * Move a task on by a day.
 *
 * Pushing says "not today", so a task that was today's work leaves My Day as
 * it goes -- and lands back there by itself tomorrow, when the rollover sees
 * its new date. A task already dated further out was never today's work, so
 * its My Day mark is left alone.
 *
 * One occurrence of a repeat moves on its own: the rule and every other
 * occurrence stay where they are. The reconciler counts from the last
 * occurrence, so the series simply continues from the day it was pushed to.
 */
async function pushToNextDay(t) {
  if (!t || isDone(t)) return;
  const to = pushTarget(t);
  const due = dueDate(t);
  const dropFromMyDay = (!due || due <= todayStr()) && inMyDay(t.id);

  let moved = false;
  await act(async () => {
    await window.api.updateTask(t.listId, t.id, { due: `${to}T00:00:00.000Z` });
    if (dropFromMyDay) await window.api.setMyDay(t.id, false);
    moved = true;
  }, 'Could not push that task.');

  // The row usually leaves the view it was pushed from, so say where it went.
  if (moved) toast(`“${t.title || 'Task'}” moved to ${pushWord(to)}`);
}

/** The menu's push acts on whatever is open in the detail pane. */
function pushSelected() {
  const t = state.selId ? findTask(state.selId) : null;
  if (!t) {
    toast('Open a task first, then push it to the next day.');
    return;
  }
  pushToNextDay(t);
}

async function addTask(titleRaw) {
  const title = titleRaw.trim();
  if (!title) return;
  const listId = state.view.kind === 'list' ? state.view.listId : el.addSelect.value;
  if (!listId) {
    toast('Create a list first.', 'error');
    return;
  }
  const body = { title };
  if (state.view.kind === 'myday' || state.view.kind === 'planned') {
    body.due = `${todayStr()}T00:00:00.000Z`;
  }
  await act(async () => {
    const before = new Set(allTasks().map((t) => t.id));
    await window.api.createTask(listId, body);
    if (state.view.kind === 'myday' || state.view.kind === 'important') {
      const snap = await window.api.snapshot(false);
      const fresh = (snap.lists || []).flatMap((l) => l.tasks)
        .find((t) => !before.has(t.id) && t.title === title);
      if (fresh) {
        if (state.view.kind === 'myday') await window.api.setMyDay(fresh.id, true);
        else await window.api.setImportant(fresh.id, true);
      }
    }
  }, 'Could not add that task.');
}

/* ---------------------------------------------------------------- wire -- */

el.signinBtn.addEventListener('click', async () => {
  el.signinBtn.disabled = true;
  el.signinBtn.textContent = 'Waiting for Google…';
  el.signinError.hidden = true;
  if (el.signinHint) el.signinHint.hidden = false;
  const res = await window.api.signIn();
  el.signinBtn.disabled = false;
  el.signinBtn.textContent = 'Sign in with Google';
  if (el.signinHint) el.signinHint.hidden = true;
  if (res.ok) {
    await showApp();
    return;
  }
  if (res.needsClient && el.needsClient) el.needsClient.hidden = false;
  el.signinError.textContent = res.error || 'Sign-in failed.';
  el.signinError.hidden = false;
});

el.chooseCreds?.addEventListener('click', async () => {
  const res = await window.api.chooseCredentials();
  if (res.cancelled) return;
  if (!res.ok) {
    el.signinError.textContent = res.error || 'That file did not work.';
    el.signinError.hidden = false;
    return;
  }
  el.signinError.hidden = true;
  el.needsClient.hidden = true;
  el.signinBtn.click();
});

el.addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = el.addInput.value;
  el.addInput.value = '';
  await addTask(v);
  el.addInput.focus();
});

el.search.addEventListener('input', () => {
  state.query = el.search.value.trim();
  render();
});

el.sort.addEventListener('change', () => {
  state.sort = el.sort.value;
  window.api.setPref('sortBy', state.sort);
  render();
});

el.toggleCompleted.addEventListener('click', () => {
  state.showCompleted = !state.showCompleted;
  render();
});

el.addList.addEventListener('click', async () => {
  const name = window.prompt('Name for the new list:');
  if (name === null) return;
  const title = name.trim();
  if (!title) return;
  await act(() => window.api.createList(title), 'Could not create that list.');
  const made = state.snap.lists.find((l) => l.title === title);
  if (made) setView({ kind: 'list', listId: made.id });
});

el.renameList.addEventListener('click', async () => {
  const list = state.snap.lists.find((l) => l.id === state.view.listId);
  if (!list) return;
  const name = window.prompt(`Rename “${list.title}” to:`, list.title);
  if (name === null) return;
  const title = name.trim();
  if (!title || title === list.title) return;
  await act(() => window.api.renameList(list.id, title), 'Could not rename that list.');
});

el.deleteList.addEventListener('click', async () => {
  const list = state.snap.lists.find((l) => l.id === state.view.listId);
  if (!list) return;
  await act(() => window.api.deleteList(list.id), 'Could not delete that list.');
});

el.dCheck.addEventListener('click', () => {
  const t = findTask(state.selId);
  if (t) toggleComplete(t);
});

el.dStar.addEventListener('click', () => {
  if (state.selId) setImportant(state.selId, !isImportant(state.selId));
});

el.dMyDay.addEventListener('click', () =>
  act(() => window.api.setMyDay(state.selId, !inMyDay(state.selId)), 'Could not update My Day.')
);

el.dPush.addEventListener('click', () => pushToNextDay(findTask(state.selId)));

el.dStepForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = findTask(state.selId);
  const title = el.dStepInput.value.trim();
  el.dStepInput.value = '';
  if (!t || !title) return;
  await act(
    () => window.api.createTask(t.listId, { title }, { parent: t.id }),
    'Could not add that step.'
  );
  el.dStepInput.focus();
});

el.dTitle.addEventListener('input', () => autoGrow(el.dTitle));
el.dTitle.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); el.dTitle.blur(); }
});
el.dTitle.addEventListener('blur', () => {
  const t = findTask(state.selId);
  if (!t) return;
  const title = el.dTitle.value.trim();
  if (!title || title === t.title) {
    el.dTitle.value = t.title || '';
    autoGrow(el.dTitle);
    return;
  }
  act(() => window.api.updateTask(t.listId, t.id, { title }), 'Could not rename that task.');
});

el.dNotes.addEventListener('blur', () => {
  const t = findTask(state.selId);
  if (!t) return;
  const notes = rec().withRule(el.dNotes.value, rec().parseRule(t.notes));
  if (notes === (t.notes || '')) return;
  act(() => window.api.updateTask(t.listId, t.id, { notes }), 'Could not save those notes.');
});

el.dDue.addEventListener('change', () => {
  const t = findTask(state.selId);
  if (!t) return;
  const v = el.dDue.value;
  act(() => window.api.updateTask(t.listId, t.id, { due: v ? `${v}T00:00:00.000Z` : null }),
    'Could not set that due date.');
});

/** Write a repeat rule onto the selected task. */
function applyRepeat(rule) {
  const t = findTask(state.selId);
  if (!t) return;

  // Changing the schedule on one occurrence has to change them all, or the
  // series splits and the reconciler sees two separate routines.
  if (rec().parseRule(t.notes) && window.api.setSeriesRule) {
    act(async () => {
      await window.api.setSeriesRule(t.listId, t.id, rule);
      if (rule && !dueDate(t)) {
        await window.api.updateTask(t.listId, t.id, { due: `${todayStr()}T00:00:00.000Z` });
      }
      return { ok: true };
    }, 'Could not set that repeat.');
    return;
  }

  const patch = { notes: rec().withRule(t.notes, rule) };
  // A repeat needs a date to count from, so start it today if there is none.
  if (rule && !dueDate(t)) patch.due = `${todayStr()}T00:00:00.000Z`;
  act(() => window.api.updateTask(t.listId, t.id, patch), 'Could not set that repeat.');
}

el.dRepeat.addEventListener('change', () => {
  if (el.dRepeat.value === 'custom') {
    // Opening the picker with nothing chosen would be a dead end, so start on
    // the task's own due day — the one day a repeat certainly applies to.
    const t = findTask(state.selId);
    const seed = rec().ruleDays(rec().parseRule(t && t.notes) || '');
    const days = seed.length ? seed : [new Date().getDay()];
    paintDayPicker(days, true);
    applyRepeat(rec().daysRule(days));
    return;
  }
  paintDayPicker([], false);
  applyRepeat(el.dRepeat.value || null);
});

if (el.dDays) {
  el.dDays.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-day]');
    if (!b) return;
    b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    const days = pickedDays();
    // Unticking the last day means no repeat at all, so fall back to Never.
    if (!days.length) el.dRepeat.value = '';
    applyRepeat(rec().daysRule(days));
  });
}

el.dList.addEventListener('change', () => {
  const t = findTask(state.selId);
  if (!t) return;
  const target = el.dList.value;
  if (!target || target === t.listId) return;
  state.selId = null;
  act(() => window.api.moveToList(t.listId, t.id, target), 'Could not move that task.');
});

el.dDelete.addEventListener('click', async () => {
  const t = findTask(state.selId);
  if (!t) return;
  const name = t.title || 'this task';

  // A repeat is many Google tasks wearing one name, so deleting "it" has to
  // take the whole series -- otherwise the reconciler just regenerates it.
  const n = rec().parseRule(t.notes) && window.api.seriesCount
    ? await window.api.seriesCount(t.listId, t.id)
    : 0;
  const ask = n > 1
    ? `Delete all ${n} occurrences of “${name}”, including completed ones? This cannot be undone.`
    : `Delete “${name}”? This cannot be undone.`;
  if (!window.confirm(ask)) return;

  state.selId = null;
  await act(
    () => (n > 1
      ? window.api.deleteSeries(t.listId, t.id)
      : window.api.deleteTask(t.listId, t.id)),
    'Could not delete that task.'
  );
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.query) { state.query = ''; el.search.value = ''; render(); }
    else if (state.selId) { state.selId = null; render(); }
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'f') { e.preventDefault(); el.search.focus(); }
});

window.api.onSnapshot((snap) => {
  state.snap = {
    lists: snap.lists || [], myDay: snap.myDay || [],
    important: snap.important || [], myDayOrder: snap.myDayOrder || [],
  };
  el.sync.textContent = `Synced ${new Date(snap.fetchedAt).toLocaleTimeString(undefined, {
    hour: 'numeric', minute: '2-digit' })}`;
  render();
});

window.api.onStatus(({ message, kind }) => toast(message, kind));

window.api.onMenu(async (what) => {
  if (what === 'newTask') el.addInput.focus();
  else if (what === 'newList') el.addList.click();
  else if (what === 'toggleCompleted') el.toggleCompleted.click();
  else if (what === 'pushTomorrow') pushSelected();
  else if (what === 'view:myday') setView({ kind: 'myday', listId: null });
  else if (what === 'view:all') setView({ kind: 'all', listId: null });
  else if (what === 'view:starred') setView({ kind: 'important', listId: null });
  else if (what === 'view:planned') setView({ kind: 'planned', listId: null });
  else if (what === 'search') el.search.focus();
  else if (what === 'signOut') { await window.api.signOut(); showSignIn(); }
});

/* ---------------------------------------------------------------- boot -- */

function showSignIn(hasClient = true) {
  el.app.hidden = true;
  el.signin.hidden = false;
  // Only surface the manual file picker when the build has no client of its own.
  if (el.needsClient) el.needsClient.hidden = hasClient;
}

async function showApp() {
  el.signin.hidden = true;
  el.app.hidden = false;
  const saved = await window.api.getPref('sortBy');
  if (saved) { state.sort = saved; el.sort.value = saved; }
  await reload(true);
  loadProfile();
  el.addInput.focus();
}

/* ------------------------------------------------------------ account -- */

/** Show who is signed in, if the token is new enough to say. */
async function loadProfile() {
  if (!window.api.profile) return;
  let p = null;
  try {
    p = await window.api.profile();
  } catch {
    return; // decoration only
  }
  if (!p) return;
  if (p.email && el.accountHead) {
    el.accountHead.textContent = p.email;
    el.account.title = p.name ? `${p.name} — ${p.email}` : p.email;
  }
  if (p.avatar && el.accountAvatar) {
    el.accountAvatar.src = p.avatar;
    el.accountAvatar.hidden = false;
    if (el.accountGlyph) el.accountGlyph.setAttribute('hidden', '');
  }
}

function closeAccountMenu() {
  if (!el.accountMenu) return;
  el.accountMenu.hidden = true;
  el.account.setAttribute('aria-expanded', 'false');
}

function showSignin() {
  el.app.hidden = true;
  el.signin.hidden = false;
  el.signinError.hidden = true;
  if (el.signinHint) el.signinHint.hidden = true;
  el.signinBtn.disabled = false;
  el.signinBtn.textContent = 'Sign in with Google';
  if (el.accountAvatar) { el.accountAvatar.hidden = true; el.accountAvatar.removeAttribute('src'); }
  if (el.accountGlyph) el.accountGlyph.removeAttribute('hidden');
  if (el.accountHead) el.accountHead.textContent = 'Signed in to Google Tasks';
}

if (el.account) {
  el.account.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = el.accountMenu.hidden;
    el.accountMenu.hidden = !opening;
    el.account.setAttribute('aria-expanded', String(opening));
  });
  document.addEventListener('click', (e) => {
    if (!el.accountMenu.hidden && !el.accountMenu.contains(e.target)) closeAccountMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAccountMenu();
  });
}

if (el.manageAccess) {
  el.manageAccess.addEventListener('click', () => {
    closeAccountMenu();
    window.api.openPermissions();
  });
}

if (el.signOutBtn) {
  el.signOutBtn.addEventListener('click', async () => {
    closeAccountMenu();
    await window.api.signOut();
    showSignin();
  });
}

(async function boot() {
  const { signedIn, hasClient } = await window.api.authStatus();
  if (signedIn) await showApp();
  else showSignIn(hasClient);
})();
