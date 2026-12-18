'use strict';
/* Tasks — renderer. No framework; all user text is set with textContent. */

const $ = (id) => document.getElementById(id);

const el = {
  signin: $('signin'), signinBtn: $('signin-btn'), signinError: $('signin-error'),
  app: $('app'), smart: $('smart'), lists: $('lists'), addList: $('add-list'), sync: $('sync'),
  title: $('view-title'), sub: $('view-sub'), toggleCompleted: $('toggle-completed'),
  addForm: $('add-form'), addInput: $('add-input'), addSelect: $('add-list-select'),
  tasks: $('tasks'), empty: $('empty'),
  detail: $('detail'), dCheck: $('d-check'), dTitle: $('d-title'), dStar: $('d-star'),
  dMyDay: $('d-myday'), dMyDayLabel: $('d-myday-label'), dDue: $('d-due'),
  dNotes: $('d-notes'), dMeta: $('d-meta'), dDelete: $('d-delete'),
  toast: $('toast'),
};

const SMART = [
  { key: 'myday', icon: '☀', label: 'My Day' },
  { key: 'all', icon: '≡', label: 'All Tasks' },
  { key: 'important', icon: '★', label: 'Important' },
];

const state = {
  snap: { lists: [], myDay: [], important: [] },
  view: { kind: 'myday', listId: null },
  selId: null,
  showCompleted: false,
  busy: false,
};

/* ------------------------------------------------------------- helpers -- */

const todayStr = () => new Date().toLocaleDateString('en-CA');

function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
}

/** Google returns `due` as RFC3339; only the date half is meaningful. */
const dueDate = (t) => (t.due ? String(t.due).slice(0, 10) : null);

function dueLabel(date) {
  if (!date) return null;
  const t = todayStr();
  if (date === t) return { text: 'Today', cls: 'today' };
  if (date === addDays(1)) return { text: 'Tomorrow', cls: '' };
  if (date < t) return { text: `Overdue · ${pretty(date)}`, cls: 'overdue' };
  return { text: pretty(date), cls: '' };
}

function pretty(date) {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const sameYear = dt.getFullYear() === new Date().getFullYear();
  return dt.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }),
  });
}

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
const isDone = (t) => t.status === 'completed';
const inMyDay = (id) => state.snap.myDay.includes(id);
const isImportant = (id) => state.snap.important.includes(id);

function currentTasks() {
  const { kind, listId } = state.view;
  let rows;
  if (kind === 'list') {
    const list = state.snap.lists.find((l) => l.id === listId);
    rows = (list ? list.tasks : []).map((t) => ({ ...t, listId, listTitle: list?.title }));
  } else if (kind === 'myday') {
    rows = allTasks().filter((t) => inMyDay(t.id));
  } else if (kind === 'important') {
    rows = allTasks().filter((t) => isImportant(t.id));
  } else {
    rows = allTasks();
  }

  if (!state.showCompleted) rows = rows.filter((t) => !isDone(t));

  return rows.sort((a, b) => {
    if (isDone(a) !== isDone(b)) return isDone(a) ? 1 : -1;
    const ad = dueDate(a), bd = dueDate(b);
    if (ad && bd && ad !== bd) return ad < bd ? -1 : 1;
    if (ad && !bd) return -1;
    if (bd && !ad) return 1;
    const ap = a.position || '', bp = b.position || '';
    if (ap !== bp) return ap < bp ? -1 : 1;
    return (a.title || '').localeCompare(b.title || '');
  });
}

function openCount(tasks) {
  return tasks.filter((t) => !isDone(t)).length;
}

/* -------------------------------------------------------------- render -- */

function navItem({ icon, label, count, active, onClick, onContext }) {
  const b = document.createElement('button');
  b.className = `nav-item${active ? ' active' : ''}`;
  b.type = 'button';

  const i = document.createElement('span');
  i.className = 'ico';
  i.textContent = icon;

  const l = document.createElement('span');
  l.className = 'label';
  l.textContent = label;

  b.append(i, l);
  if (count) {
    const c = document.createElement('span');
    c.className = 'count';
    c.textContent = String(count);
    b.append(c);
  }
  b.addEventListener('click', onClick);
  if (onContext) b.addEventListener('contextmenu', onContext);
  return b;
}

function renderSidebar() {
  el.smart.replaceChildren(
    ...SMART.map((s) => {
      const saved = state.view;
      let count = 0;
      if (s.key === 'myday') count = openCount(allTasks().filter((t) => inMyDay(t.id)));
      else if (s.key === 'important') count = openCount(allTasks().filter((t) => isImportant(t.id)));
      else count = openCount(allTasks());
      return navItem({
        icon: s.icon,
        label: s.label,
        count,
        active: saved.kind === s.key,
        onClick: () => setView({ kind: s.key, listId: null }),
      });
    })
  );

  el.lists.replaceChildren(
    ...state.snap.lists.map((l) =>
      navItem({
        icon: '▤',
        label: l.title,
        count: openCount(l.tasks),
        active: state.view.kind === 'list' && state.view.listId === l.id,
        onClick: () => setView({ kind: 'list', listId: l.id }),
        onContext: (e) => {
          e.preventDefault();
          listActions(l);
        },
      })
    )
  );

  const sel = el.addSelect;
  const keep = sel.value;
  sel.replaceChildren(
    ...state.snap.lists.map((l) => {
      const o = document.createElement('option');
      o.value = l.id;
      o.textContent = l.title;
      return o;
    })
  );
  const preferred =
    state.view.kind === 'list' ? state.view.listId : keep || state.snap.lists[0]?.id;
  if (preferred) sel.value = preferred;
  sel.hidden = state.view.kind === 'list' || state.snap.lists.length < 2;
}

function taskRow(t) {
  const li = document.createElement('li');
  li.className = `task${isDone(t) ? ' done' : ''}${t.id === state.selId ? ' selected' : ''}`;
  li.dataset.id = t.id;

  const check = document.createElement('button');
  check.type = 'button';
  check.className = `check${isDone(t) ? ' done' : ''}`;
  check.setAttribute('aria-label', isDone(t) ? 'Mark not complete' : 'Mark complete');
  check.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleComplete(t);
  });

  const main = document.createElement('div');
  main.className = 'task-main';
  const title = document.createElement('div');
  title.className = 'task-title';
  title.textContent = t.title || 'Untitled task';
  main.append(title);

  const chips = [];
  const d = dueLabel(dueDate(t));
  if (d) chips.push({ text: `▦ ${d.text}`, cls: d.cls });
  if (state.view.kind !== 'list' && t.listTitle) chips.push({ text: t.listTitle, cls: '' });
  if (inMyDay(t.id) && state.view.kind !== 'myday') chips.push({ text: '☀ My Day', cls: '' });
  if (t.notes) chips.push({ text: '▤ Notes', cls: '' });

  if (chips.length) {
    const meta = document.createElement('div');
    meta.className = 'task-meta';
    for (const c of chips) {
      const s = document.createElement('span');
      s.className = `chip ${c.cls}`.trim();
      s.textContent = c.text;
      meta.append(s);
    }
    main.append(meta);
  }

  const right = document.createElement('div');
  right.className = 'task-right';
  const star = document.createElement('button');
  star.type = 'button';
  star.className = `icon-btn star${isImportant(t.id) ? ' on' : ''}`;
  star.textContent = '★';
  star.setAttribute('aria-label', isImportant(t.id) ? 'Remove importance' : 'Mark important');
  star.addEventListener('click', (e) => {
    e.stopPropagation();
    setImportant(t.id, !isImportant(t.id));
  });
  right.append(star);

  li.append(check, main, right);
  li.addEventListener('click', () => select(t.id));
  return li;
}

function renderTasks() {
  const rows = currentTasks();
  const label =
    state.view.kind === 'list'
      ? state.snap.lists.find((l) => l.id === state.view.listId)?.title || 'List'
      : SMART.find((s) => s.key === state.view.kind)?.label || 'Tasks';

  el.title.textContent = label;

  const open = openCount(rows);
  if (state.view.kind === 'myday') {
    const d = new Date().toLocaleDateString(undefined, {
      weekday: 'long', month: 'long', day: 'numeric',
    });
    el.sub.textContent = open ? `${d} · ${open} to do` : d;
  } else {
    el.sub.textContent = open === 0 ? 'Nothing left' : `${open} task${open === 1 ? '' : 's'}`;
  }

  el.toggleCompleted.textContent = state.showCompleted ? 'Hide completed' : 'Show completed';
  el.tasks.replaceChildren(...rows.map(taskRow));

  if (rows.length) {
    el.empty.hidden = true;
  } else {
    el.empty.hidden = false;
    el.empty.textContent =
      state.view.kind === 'myday'
        ? 'Nothing planned for today. Star a task’s sun icon, or add one above to get going.'
        : state.view.kind === 'important'
          ? 'No important tasks. Tap a star to mark one.'
          : 'No tasks here yet.';
  }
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
  if (document.activeElement !== el.dNotes) el.dNotes.value = t.notes || '';

  const bits = [t.listTitle].filter(Boolean);
  if (t.updated) {
    bits.push(`Updated ${new Date(t.updated).toLocaleDateString(undefined, {
      month: 'short', day: 'numeric',
    })}`);
  }
  el.dMeta.textContent = bits.join(' · ');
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
  if (!snap.signedIn) return showSignIn();
  state.snap = {
    lists: snap.lists || [],
    myDay: snap.myDay || [],
    important: snap.important || [],
  };
  if (state.view.kind === 'list' && !state.snap.lists.some((l) => l.id === state.view.listId)) {
    state.view = { kind: 'myday', listId: null };
  }
  el.sync.textContent = snap.fetchedAt
    ? `Synced ${new Date(snap.fetchedAt).toLocaleTimeString(undefined, {
        hour: 'numeric', minute: '2-digit',
      })}`
    : '';
  render();
}

/** Run a mutation with a guard so double-clicks cannot fire it twice. */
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

async function addTask(titleRaw) {
  const title = titleRaw.trim();
  if (!title) return;
  const listId = state.view.kind === 'list' ? state.view.listId : el.addSelect.value;
  if (!listId) {
    toast('Create a list first.', 'error');
    return;
  }
  const body = { title };
  if (state.view.kind === 'myday') body.due = `${todayStr()}T00:00:00.000Z`;

  await act(async () => {
    const before = new Set(state.snap.lists.flatMap((l) => l.tasks.map((t) => t.id)));
    await window.api.createTask(listId, body);
    // If the new task belongs in My Day, mark it once we know its id.
    if (state.view.kind === 'myday' || state.view.kind === 'important') {
      const snap = await window.api.snapshot(false);
      const fresh = (snap.lists || [])
        .flatMap((l) => l.tasks)
        .find((t) => !before.has(t.id) && t.title === title);
      if (fresh) {
        if (state.view.kind === 'myday') await window.api.setMyDay(fresh.id, true);
        else await window.api.setImportant(fresh.id, true);
      }
    }
  }, 'Could not add that task.');
}

async function listActions(list) {
  const name = window.prompt(`Rename “${list.title}” to:`, list.title);
  if (name === null) return;
  const title = name.trim();
  if (!title || title === list.title) return;
  await act(() => window.api.renameList(list.id, title), 'Could not rename that list.');
}

/* ---------------------------------------------------------------- wire -- */

el.signinBtn.addEventListener('click', async () => {
  el.signinBtn.disabled = true;
  el.signinBtn.textContent = 'Waiting for Google…';
  el.signinError.hidden = true;
  const res = await window.api.signIn();
  el.signinBtn.disabled = false;
  el.signinBtn.textContent = 'Sign in with Google';
  if (res.ok) {
    await showApp();
  } else {
    el.signinError.textContent = res.error || 'Sign-in failed.';
    el.signinError.hidden = false;
  }
});

el.addForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const value = el.addInput.value;
  el.addInput.value = '';
  await addTask(value);
  el.addInput.focus();
});

el.addSelect.addEventListener('change', () => el.addInput.focus());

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

el.dTitle.addEventListener('input', () => autoGrow(el.dTitle));
el.dTitle.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    el.dTitle.blur();
  }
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
  const notes = el.dNotes.value;
  if (notes === (t.notes || '')) return;
  act(() => window.api.updateTask(t.listId, t.id, { notes }), 'Could not save those notes.');
});

el.dDue.addEventListener('change', () => {
  const t = findTask(state.selId);
  if (!t) return;
  const v = el.dDue.value;
  act(
    () => window.api.updateTask(t.listId, t.id, { due: v ? `${v}T00:00:00.000Z` : null }),
    'Could not set that due date.'
  );
});

el.dDelete.addEventListener('click', async () => {
  const t = findTask(state.selId);
  if (!t) return;
  if (!window.confirm(`Delete “${t.title || 'this task'}”? This cannot be undone.`)) return;
  state.selId = null;
  await act(() => window.api.deleteTask(t.listId, t.id), 'Could not delete that task.');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.selId) {
    state.selId = null;
    render();
  }
});

window.api.onSnapshot((snap) => {
  state.snap = {
    lists: snap.lists || [],
    myDay: snap.myDay || [],
    important: snap.important || [],
  };
  el.sync.textContent = `Synced ${new Date(snap.fetchedAt).toLocaleTimeString(undefined, {
    hour: 'numeric', minute: '2-digit',
  })}`;
  render();
});

window.api.onStatus(({ message, kind }) => toast(message, kind));

window.api.onMenu(async (what) => {
  if (what === 'newTask') el.addInput.focus();
  else if (what === 'newList') el.addList.click();
  else if (what === 'toggleCompleted') el.toggleCompleted.click();
  else if (what === 'view:myday') setView({ kind: 'myday', listId: null });
  else if (what === 'view:all') setView({ kind: 'all', listId: null });
  else if (what === 'view:starred') setView({ kind: 'important', listId: null });
  else if (what === 'signOut') {
    await window.api.signOut();
    showSignIn();
  }
});

/* ---------------------------------------------------------------- boot -- */

function showSignIn() {
  el.app.hidden = true;
  el.signin.hidden = false;
}

async function showApp() {
  el.signin.hidden = true;
  el.app.hidden = false;
  await reload(true);
  const last = await window.api.getPref('lastList');
  if (last && state.snap.lists.some((l) => l.id === last)) {
    // keep My Day as the landing view, but remember the list for the add-row
    el.addSelect.value = last;
  }
  el.addInput.focus();
}

(async function boot() {
  const { signedIn } = await window.api.authStatus();
  if (signedIn) await showApp();
  else showSignIn();
})();
