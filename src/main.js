'use strict';
const path = require('path');
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, nativeTheme } = require('electron');

const { Auth } = require('./google/auth');
const { TasksClient } = require('./google/tasks');
const { Store } = require('./store');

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
    lists: withTasks,
    myDay: store.myDayIds(),
    important: store.importantIds(),
    fetchedAt: Date.now(),
  };
}

async function refresh({ push = true } = {}) {
  if (!auth?.signedIn) return null;
  try {
    cache = await fetchSnapshot();
    if (push) win?.webContents.send('data:snapshot', cache);
    return cache;
  } catch (err) {
    status(err.message || 'Could not reach Google Tasks.', 'error');
    return cache;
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
  ipcMain.handle('auth:status', () => ({ signedIn: Boolean(auth?.signedIn) }));

  ipcMain.handle('auth:signIn', async () => {
    try {
      await auth.signIn();
      client = new TasksClient(() => auth.accessToken());
      startPolling();
      await refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('auth:signOut', () => {
    auth.signOut();
    stopPolling();
    cache = null;
    return { ok: true };
  });

  ipcMain.handle('data:snapshot', async (_e, force) => {
    if (!auth?.signedIn) return { signedIn: false };
    if (!cache || force) await refresh({ push: false });
    return { signedIn: true, ...(cache || { lists: [], myDay: [], important: [] }) };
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

  ipcMain.handle('task:create', (_e, listId, body) => write(() => client.createTask(listId, body)));
  ipcMain.handle('task:update', (_e, listId, taskId, patch) =>
    write(() => client.updateTask(listId, taskId, patch))
  );
  ipcMain.handle('task:complete', (_e, listId, taskId, done) =>
    write(() => client.setCompleted(listId, taskId, done))
  );
  ipcMain.handle('task:delete', (_e, listId, taskId) => {
    store.setMyDay(taskId, false);
    store.setImportant(taskId, false);
    return write(() => client.deleteTask(listId, taskId));
  });
  ipcMain.handle('task:clearCompleted', (_e, listId) =>
    write(() => client.clearCompleted(listId))
  );

  ipcMain.handle('myday:set', (_e, taskId, on) => {
    store.setMyDay(taskId, on);
    if (cache) cache.myDay = store.myDayIds();
    return { myDay: store.myDayIds() };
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

// ------------------------------------------------------------------ menu ----

function buildMenu() {
  const send = (what) => () => win?.webContents.send('menu', what);
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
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
        { label: 'Refresh', accelerator: 'CmdOrCtrl+R', click: () => refresh() },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'My Day', accelerator: 'CmdOrCtrl+1', click: send('view:myday') },
        { label: 'All Tasks', accelerator: 'CmdOrCtrl+2', click: send('view:all') },
        { label: 'Important', accelerator: 'CmdOrCtrl+3', click: send('view:starred') },
        { type: 'separator' },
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
  app.setName('Tasks');
  nativeTheme.themeSource = 'system';

  store = new Store(path.join(app.getPath('userData'), 'state.json'));
  auth = new Auth(REPO_ROOT, path.join(app.getPath('userData'), 'token.json'), (url) =>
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

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopPolling();
  if (process.platform !== 'darwin') app.quit();
});
