'use strict';
const path = require('path');
const {
  app, BrowserWindow, ipcMain, shell, Menu, dialog, nativeTheme, Notification,
} = require('electron');

const fs = require('fs');
const { Auth, describeClientProblem, BUNDLED } = require('./google/auth');
const { TasksClient } = require('./google/tasks');
const { StarClient, syncStars } = require('./google/stars');
const { Store } = require('./store');
const updater = require('./updater');
const pkg = require('../package.json');
const { parseRule, withRule, nextDueFrom, STEP_ONCE } = require('./recurrence');

const REPO_ROOT = path.join(__dirname, '..');
const POLL_MS = 60_000;

let win = null;
let auth = null;
let client = null;
let store = null;
let pollTimer = null;
let cache = null;

// ---------------------------------------------------------------- window ----

function createWindow() {
  win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 720,
    minHeight: 460,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    vibrancy: 'sidebar',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // External links open in the real browser, never in-app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function status(message, kind = 'info') {
  win?.webContents.send('app:status', { message, kind });
}

// ------------------------------------------------------------------ data ----

/** Fetch every list and its tasks. Google is the source of truth. */
/**
 * Keep due dates honest, and fill My Day from them.
 *
 * A task due today joins My Day by itself. An overdue task is not left to rot:
 * a plain one moves to today, and a repeating one jumps to its next occurrence
 * under its own rule, which clears the overdue state without stacking up a
 * backlog of missed days.
 *
 * This writes to Google, so it is capped per run and never touches anything
 * completed. My Day membership is marked through the store's autoAddMyDay,
 * which only acts once per task per day -- so if you take something out of
 * today, it stays out.
 */
async function rollOverAndFill(snap) {
  const today = todayStr();
  let moved = 0;

  for (const list of snap.lists) {
    for (const t of list.tasks) {
      if (t.status === 'completed' || t.parent) continue;
      const due = (t.due || '').slice(0, 10);
      if (!due) continue;

      let effective = due;
      if (due < today && moved < 50) {
        const rule = parseRule(t.notes);
        const next = rule ? nextDueFrom(due, rule, today) : today;
        if (next && next !== due) {
          await client.updateTask(list.id, t.id, { due: `${next}T00:00:00.000Z` });
          t.due = `${next}T00:00:00.000Z`;
          effective = next;
          moved++;
        }
      }
      if (effective === today) store.autoAddMyDay(t.id);
    }
  }
  return moved;
}

async function fetchSnapshot() {
  const lists = await client.taskLists();
  const withTasks = await Promise.all(
    lists.map(async (l) => ({
      id: l.id,
      title: l.title,
      updated: l.updated,
      tasks: await client.tasks(l.id),
    }))
  );
  store.reconcile(withTasks.flatMap((l) => l.tasks.map((t) => t.id)));
  return {
    lists: store.orderLists(withTasks),
    myDay: store.myDayIds(),
    important: store.importantIds(),
    myDayOrder: store.data.myDayOrder || [],
    fetchedAt: Date.now(),
  };
}

const todayStr = () => new Date().toLocaleDateString('en-CA');

/**
 * Keep recurring series alive. The Tasks API has no recurrence field, so the
 * rule lives in the notes and we materialise the next occurrence once every
 * instance of a series is complete. Idempotent: it never creates a duplicate
 * of a date that already exists.
 */
async function reconcileRecurring(snap) {
  const today = todayStr();
  let made = 0;

  for (const list of snap.lists) {
    const series = new Map();
    for (const t of list.tasks) {
      const rule = parseRule(t.notes);
      if (!rule || t.parent) continue;
      const key = `${rule}::${t.title}`;
      if (!series.has(key)) series.set(key, { rule, items: [] });
      series.get(key).items.push(t);
    }

    for (const { rule, items } of series.values()) {
      if (items.some((t) => t.status !== 'completed')) continue; // still open

      const stamp = (t) => (t.due || t.completed || t.updated || '').slice(0, 10);
      const last = items.reduce((a, b) => (stamp(a) >= stamp(b) ? a : b));
      const from = stamp(last);
      if (!from) continue;

      const due = nextDueFrom(from, rule, today);
      if (!due) continue;
      if (items.some((t) => (t.due || '').slice(0, 10) === due)) continue; // already there

      const next = await client.createTask(list.id, {
        title: last.title,
        notes: last.notes,
        due: `${due}T00:00:00.000Z`,
      });
      made++;

      // A repeating task is usually a routine, so its steps come with it,
      // unticked. Steps marked "once" were for that day only and are dropped.
      // Reversed because Google puts each new child at the top.
      const steps = list.tasks.filter((x) => x.parent === last.id);
      for (const step of steps.reverse()) {
        if (parseRule(step.notes) === STEP_ONCE) continue;
        await client.createTask(
          list.id,
          { title: step.title, notes: step.notes },
          { parent: next.id }
        );
      }
      if (made >= 25) break; // safety valve
    }
  }
  return made;
}

/** Notify once per task per day for things due today. */
function notifyDueToday(snap) {
  if (!Notification.isSupported()) return;
  const today = todayStr();
  const seen = store.data.notified || {};
  let changed = false;

  for (const list of snap.lists) {
    for (const t of list.tasks) {
      if (t.status === 'completed' || t.parent) continue;
      if ((t.due || '').slice(0, 10) !== today) continue;
      if (seen[t.id] === today) continue;
      seen[t.id] = today;
      changed = true;
      new Notification({ title: t.title || 'Task due today', body: list.title, silent: false }).show();
    }
  }
  if (changed) {
    for (const [id, when] of Object.entries(seen)) if (when !== today) delete seen[id];
    store.set('notified', seen);
  }
}

let starRun = null;
let starAgain = false;
let starWarned = false;

/**
 * Bring Google's stars in line with My Day, in the background.
 *
 * One run at a time: a change that arrives mid-run asks for another pass, so
 * two runs never race to star and unstar the same task. A failure is said once
 * and then retried quietly on each refresh.
 */
function queueStarSync() {
  if (!auth?.signedIn || !cache) return;
  starAgain = true;
  if (starRun) return;
  starRun = (async () => {
    while (starAgain && auth?.signedIn && cache) {
      starAgain = false;
      const api = new StarClient(() => auth.accessToken());
      await syncStars(api, store, cache.lists.flatMap((l) => l.tasks));
      starWarned = false;
    }
  })()
    .catch((err) => {
      console.error('Star sync:', err.message);
      if (starWarned) return;
      starWarned = true;
      const off = /has not been used in project|is disabled/.test(err.message);
      status(
        off
          ? 'My Day is not starring on your phone yet: turn on the Tasks MCP API in Google Cloud.'
          : 'Could not star My Day in Google Tasks. Will keep trying.',
        'error'
      );
    })
    .finally(() => {
      starRun = null;
      // A change can land after the last pass but before this line.
      if (starAgain) queueStarSync();
    });
}

async function refresh({ push = true } = {}) {
  if (!auth?.signedIn) return null;
  try {
    cache = await fetchSnapshot();
    const made = await reconcileRecurring(cache);
    if (made) cache = await fetchSnapshot();
    // Rolls dates forward and marks My Day, so the snapshot has to be rebuilt
    // from the store afterwards even when nothing moved.
    await rollOverAndFill(cache);
    cache.myDay = store.myDayIds();
    queueStarSync();
    if (store.data.remindersOn !== false) notifyDueToday(cache);
    if (push) win?.webContents.send('data:snapshot', cache);
    return cache;
  } catch (err) {
    status(err.message || 'Could not reach Google Tasks.', 'error');
    return cache;
  }
}

/** Fetch the Google avatar once and keep it next to the token. */
async function cachedAvatar(url) {
  if (!url) return null;
  const file = path.join(app.getPath('userData'), 'avatar.json');
  try {
    const hit = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (hit.src === url && hit.dataUrl) return hit.dataUrl;
  } catch {
    /* no cache yet */
  }
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || 'image/jpeg';
    if (!type.startsWith('image/')) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 512 * 1024) return null;
    const dataUrl = `data:${type};base64,${buf.toString('base64')}`;
    fs.writeFileSync(file, JSON.stringify({ src: url, dataUrl }), { mode: 0o600 });
    return dataUrl;
  } catch {
    return null; // an avatar is decoration; never let it break sign-in
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => refresh(), POLL_MS);
}
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

/** Run a write, then refresh so the UI reflects what Google actually stored. */
async function write(fn) {
  await fn();
  return refresh({ push: false });
}

// ------------------------------------------------------------------- ipc ----

function registerIpc() {
  ipcMain.handle('auth:status', () => ({
    signedIn: Boolean(auth?.signedIn),
    hasClient: Boolean(auth?.hasClient),
  }));

  // Let the person point at their Google credentials file; we copy it into the
  // app's data folder so a packaged build keeps working after a move or update.
  ipcMain.handle('auth:chooseCredentials', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Choose your Google OAuth client file',
      message: 'Select the JSON you downloaded from Google Cloud (Desktop app client).',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePaths?.length) return { ok: false, cancelled: true };

    const problem = describeClientProblem(filePaths[0]);
    if (problem) return { ok: false, error: problem };

    const dest = path.join(app.getPath('userData'), 'credentials.json');
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(filePaths[0], dest);
      fs.chmodSync(dest, 0o600);
    } catch (err) {
      return { ok: false, error: `Could not save that file: ${err.message}` };
    }
    return { ok: true };
  });

  ipcMain.handle('auth:signIn', async () => {
    try {
      await auth.signIn();
      // Sign-in happens in the browser because Google requires it to, so the
      // app brings itself back rather than leaving the user to find it.
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
      if (process.platform === 'darwin') app.focus({ steal: true });
      client = new TasksClient(() => auth.accessToken());
      startPolling();
      await refresh();
      return { ok: true };
    } catch (err) {
      const msg =
        err.message === 'NO_CLIENT'
          ? 'No Google credentials yet — choose your OAuth client file first.'
          : err.message;
      return { ok: false, error: msg, needsClient: err.message === 'NO_CLIENT' };
    }
  });

  // A fixed URL, not one the renderer supplies: the renderer must never be
  // able to ask the main process to open an arbitrary link.
  // The avatar is fetched once here and cached as a data URL, rather than
  // letting the renderer load it from googleusercontent on every launch. That
  // keeps the renderer's CSP at img-src 'self' data:, makes the header work
  // offline, and means opening the app is not a request to Google's CDN.
  ipcMain.handle('auth:profile', async () => {
    const p = auth?.profile;
    if (!p) return null;
    return { email: p.email, name: p.name, avatar: await cachedAvatar(p.picture) };
  });

  ipcMain.handle('app:openPermissions', () => {
    shell.openExternal('https://myaccount.google.com/permissions');
    return { ok: true };
  });

  ipcMain.handle('auth:signOut', () => {
    auth.signOut();
    try {
      fs.unlinkSync(path.join(app.getPath('userData'), 'avatar.json'));
    } catch {
      /* nothing cached */
    }
    stopPolling();
    cache = null;
    return { ok: true };
  });

  ipcMain.handle('data:snapshot', async (_e, force) => {
    if (!auth?.signedIn) return { signedIn: false };
    if (!cache || force) await refresh({ push: false });
    return { signedIn: true, ...(cache || { lists: [], myDay: [], important: [], myDayOrder: [] }) };
  });

  ipcMain.handle('list:create', (_e, title) => write(() => client.createTaskList(title)));
  ipcMain.handle('list:rename', (_e, id, title) => write(() => client.renameTaskList(id, title)));
  ipcMain.handle('list:delete', async (_e, id) => {
    const list = cache?.lists.find((l) => l.id === id);
    const open = (list?.tasks || []).filter((t) => t.status !== 'completed').length;
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['Cancel', 'Delete list'],
      defaultId: 0,
      cancelId: 0,
      message: `Delete “${list?.title ?? 'this list'}”?`,
      detail:
        open > 0
          ? `${open} unfinished task${open === 1 ? '' : 's'} will be deleted from Google Tasks. This cannot be undone.`
          : 'This deletes the list from Google Tasks and cannot be undone.',
    });
    if (response !== 1) return { ok: false, cancelled: true };
    await write(() => client.deleteTaskList(id));
    return { ok: true };
  });

  // Takes { parent } so a step is created as a child in one call. Doing it as
  // create-then-move meant guessing the new task's id from a snapshot, and the
  // guess was a title match across every list -- which quietly indented a
  // same-named task in a different list, or 404'd.
  ipcMain.handle('task:create', async (_e, listId, body, opts) => {
    const made = await client.createTask(listId, body, opts || {});
    await refresh({ push: false });
    return { ok: true, id: made && made.id };
  });
  ipcMain.handle('task:update', (_e, listId, taskId, patch) =>
    write(() => client.updateTask(listId, taskId, patch))
  );
  ipcMain.handle('task:complete', (_e, listId, taskId, done) =>
    write(() => client.setCompleted(listId, taskId, done))
  );
  /**
   * Every occurrence of one repeat, in one list.
   *
   * A repeat is not a single Google task -- it is a line of them sharing a
   * title and a rule, because the API has no recurrence of its own. So a
   * change to "the task" has to mean a change to all of them, or the series
   * splits in two and the reconciler starts treating it as two routines.
   */
  function seriesOf(listId, taskId) {
    const list = cache?.lists.find((l) => l.id === listId);
    const me = list?.tasks.find((t) => t.id === taskId);
    if (!list || !me || me.parent || !parseRule(me.notes)) return [];
    return list.tasks.filter((t) => !t.parent && t.title === me.title && parseRule(t.notes));
  }

  ipcMain.handle('task:seriesCount', (_e, listId, taskId) => seriesOf(listId, taskId).length);

  ipcMain.handle('task:deleteSeries', async (_e, listId, taskId) => {
    const all = seriesOf(listId, taskId);
    if (!all.length) return write(() => client.deleteTask(listId, taskId));
    return write(async () => {
      for (const t of all) {
        store.setMyDay(t.id, false);
        store.setImportant(t.id, false);
        // Children go with their parent; Google does not cascade.
        for (const kid of (cache?.lists.find((l) => l.id === listId)?.tasks || [])
          .filter((k) => k.parent === t.id)) {
          await client.deleteTask(listId, kid.id).catch(() => {});
        }
        await client.deleteTask(listId, t.id);
      }
    });
  });

  ipcMain.handle('task:setSeriesRule', async (_e, listId, taskId, rule) => {
    const all = seriesOf(listId, taskId);
    const targets = all.length ? all : [{ id: taskId, notes: null }];
    return write(async () => {
      for (const t of targets) {
        await client.updateTask(listId, t.id, { notes: withRule(t.notes, rule) });
      }
    });
  });

  ipcMain.handle('task:delete', (_e, listId, taskId) => {
    store.setMyDay(taskId, false);
    store.setImportant(taskId, false);
    return write(() => client.deleteTask(listId, taskId));
  });
  ipcMain.handle('task:clearCompleted', (_e, listId) =>
    write(() => client.clearCompleted(listId))
  );

  // Google has no cross-list move, so copy then delete.
  ipcMain.handle('task:moveToList', async (_e, fromList, taskId, toList) => {
    const t = cache?.lists.find((l) => l.id === fromList)?.tasks.find((x) => x.id === taskId);
    if (!t) return { ok: false, error: 'That task is no longer here.' };
    const kids = (cache?.lists.find((l) => l.id === fromList)?.tasks || []).filter(
      (x) => x.parent === taskId
    );
    await write(async () => {
      const made = await client.createTask(toList, {
        title: t.title,
        notes: t.notes,
        due: t.due || null,
        status: t.status,
      });
      for (const k of kids) {
        await client.createTask(toList, { title: k.title, notes: k.notes, status: k.status }, { parent: made.id });
      }
      await client.deleteTask(fromList, taskId);
      if (store.isImportant(taskId)) store.setImportant(made.id, true);
      if (store.inMyDay(taskId)) store.setMyDay(made.id, true);
      store.setImportant(taskId, false);
      store.setMyDay(taskId, false);
    });
    return { ok: true };
  });

  ipcMain.handle('task:indent', (_e, listId, taskId, parentId) =>
    write(() => client.moveTask(listId, taskId, { parent: parentId || undefined }))
  );

  ipcMain.handle('myday:set', (_e, taskId, on) => {
    store.setMyDay(taskId, on);
    if (cache) cache.myDay = store.myDayIds();
    queueStarSync();
    return { myDay: store.myDayIds() };
  });

  // Real reordering: Google's move endpoint takes the task it should follow.
  ipcMain.handle('task:reorder', (_e, listId, taskId, previousId) =>
    write(() => client.moveTask(listId, taskId, { previous: previousId || undefined }))
  );

  ipcMain.handle('lists:reorder', (_e, ids) => {
    store.setListOrder(ids);
    if (cache) cache.lists = store.orderLists(cache.lists);
    return { ok: true };
  });

  ipcMain.handle('myday:reorder', (_e, ids) => {
    store.setMyDayOrder(ids);
    if (cache) cache.myDayOrder = store.data.myDayOrder;
    return { ok: true };
  });

  ipcMain.handle('important:set', (_e, taskId, on) => {
    store.setImportant(taskId, on);
    if (cache) cache.important = store.importantIds();
    return { important: store.importantIds() };
  });

  ipcMain.handle('pref:get', (_e, k) => store.data[k]);
  ipcMain.handle('pref:set', (_e, k, v) => {
    store.set(k, v);
    return { ok: true };
  });
}

/** Check GitHub for a newer release. `quiet` suppresses the "you're current" box. */
async function checkForUpdates({ quiet = true } = {}) {
  try {
    const res = await updater.check(pkg, app.getVersion());
    if (!res.update) {
      if (!quiet) {
        await dialog.showMessageBox(win, {
          type: 'info',
          message: `tasks4me ${app.getVersion()} is the latest version.`,
          buttons: ['OK'],
        });
      }
      return;
    }
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Download', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `tasks4me ${res.version} is available`,
      detail:
        (res.notes ? `${res.notes.slice(0, 400)}\n\n` : '') +
        'The download opens in your browser. Replace the app in Applications, ' +
        'then reopen it — your sign-in and settings are kept.',
    });
    if (response === 0) shell.openExternal(res.url);
  } catch (err) {
    if (!quiet) {
      await dialog.showMessageBox(win, {
        type: 'warning',
        message: 'Could not check for updates.',
        detail: err.message,
        buttons: ['OK'],
      });
    }
  }
}

// ------------------------------------------------------------------ menu ----

function buildMenu() {
  const send = (what) => () => win?.webContents.send('menu', what);
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { label: 'Check for Updates…', click: () => checkForUpdates({ quiet: false }) },
        { type: 'separator' },
        { label: 'Sign Out', click: () => win?.webContents.send('menu', 'signOut') },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Task', accelerator: 'CmdOrCtrl+N', click: send('newTask') },
        { label: 'New List', accelerator: 'CmdOrCtrl+Shift+N', click: send('newList') },
        { type: 'separator' },
        { label: 'Push to Next Day', accelerator: 'CmdOrCtrl+]', click: send('pushTomorrow') },
        { type: 'separator' },
        { label: 'Refresh', accelerator: 'CmdOrCtrl+R', click: () => refresh() },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'My Day', accelerator: 'CmdOrCtrl+1', click: send('view:myday') },
        { label: 'Important', accelerator: 'CmdOrCtrl+2', click: send('view:starred') },
        { label: 'Planned', accelerator: 'CmdOrCtrl+3', click: send('view:planned') },
        { label: 'All Tasks', accelerator: 'CmdOrCtrl+4', click: send('view:all') },
        { type: 'separator' },
        { label: 'Find', accelerator: 'CmdOrCtrl+F', click: send('search') },
        { label: 'Show Completed', accelerator: 'CmdOrCtrl+Shift+C', click: send('toggleCompleted') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------------ boot ----

app.whenReady().then(() => {
  app.setName('tasks4me');
  nativeTheme.themeSource = 'system';

  store = new Store(path.join(app.getPath('userData'), 'state.json'));
  // Search order: the app's own data folder first (where the picker copies it),
  // then the project root for running from source, then the bundle resources.
  // userData first (what the person chose), then the project root when running
  // from source, then the credentials baked into the build.
  const searchDirs = [app.getPath('userData'), REPO_ROOT, process.resourcesPath, BUNDLED];
  auth = new Auth(searchDirs, path.join(app.getPath('userData'), 'token.json'), (url) =>
    shell.openExternal(url)
  );
  auth.load();
  if (auth.signedIn) {
    client = new TasksClient(() => auth.accessToken());
    startPolling();
  }

  registerIpc();
  buildMenu();
  createWindow();

  // A quiet look for a newer release, once, shortly after launch.
  setTimeout(() => checkForUpdates({ quiet: true }), 8000).unref?.();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopPolling();
  if (process.platform !== 'darwin') app.quit();
});
