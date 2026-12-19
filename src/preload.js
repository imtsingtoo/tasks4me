'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const {
  parseRule, stripRule, withRule, LABELS, labelFor, ruleDays, daysRule,
} = require('./recurrence');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  // recurrence helpers, shared with the main process so there is one source of truth
  rec: {
    parseRule, stripRule, withRule, labels: LABELS,
    labelFor, ruleDays, daysRule,
  },

  // auth
  authStatus: () => invoke('auth:status'),
  signIn: () => invoke('auth:signIn'),
  chooseCredentials: () => invoke('auth:chooseCredentials'),
  signOut: () => invoke('auth:signOut'),
  openPermissions: () => invoke('app:openPermissions'),
  profile: () => invoke('auth:profile'),

  // data
  snapshot: (force) => invoke('data:snapshot', force),

  // lists
  createList: (title) => invoke('list:create', title),
  renameList: (id, title) => invoke('list:rename', id, title),
  deleteList: (id) => invoke('list:delete', id),

  // tasks
  createTask: (listId, body, opts) => invoke('task:create', listId, body, opts),
  updateTask: (listId, taskId, patch) => invoke('task:update', listId, taskId, patch),
  setCompleted: (listId, taskId, done) => invoke('task:complete', listId, taskId, done),
  deleteTask: (listId, taskId) => invoke('task:delete', listId, taskId),
  deleteSeries: (listId, taskId) => invoke('task:deleteSeries', listId, taskId),
  seriesCount: (listId, taskId) => invoke('task:seriesCount', listId, taskId),
  setSeriesRule: (listId, taskId, rule) => invoke('task:setSeriesRule', listId, taskId, rule),
  clearCompleted: (listId) => invoke('task:clearCompleted', listId),

  // my day (local)
  moveToList: (fromList, taskId, toList) => invoke('task:moveToList', fromList, taskId, toList),
  indentTask: (listId, taskId, parentId) => invoke('task:indent', listId, taskId, parentId),
  reorderTask: (listId, taskId, previousId) => invoke('task:reorder', listId, taskId, previousId),
  reorderMyDay: (ids) => invoke('myday:reorder', ids),
  reorderLists: (ids) => invoke('lists:reorder', ids),

  setMyDay: (taskId, on) => invoke('myday:set', taskId, on),
  setImportant: (taskId, on) => invoke('important:set', taskId, on),

  // prefs
  getPref: (k) => invoke('pref:get', k),
  setPref: (k, v) => invoke('pref:set', k, v),

  // events
  onSnapshot: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('data:snapshot', h);
    return () => ipcRenderer.removeListener('data:snapshot', h);
  },
  onStatus: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('app:status', h);
    return () => ipcRenderer.removeListener('app:status', h);
  },
  onMenu: (cb) => {
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('menu', h);
    return () => ipcRenderer.removeListener('menu', h);
  },
});
