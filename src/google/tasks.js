'use strict';
// Thin client over the Google Tasks REST API.
// https://developers.google.com/workspace/tasks/reference/rest

const API = 'https://tasks.googleapis.com/tasks/v1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class TasksClient {
  /**
   * @param {() => Promise<string>} getToken
   * @param {typeof fetch} [fetchImpl] injectable for tests
   */
  constructor(getToken, fetchImpl) {
    this.getToken = getToken;
    this.fetch = fetchImpl || globalThis.fetch;
  }

  async _call(method, path, { query, body } = {}) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }

    let lastErr;
    for (let attempt = 0; attempt < 4; attempt++) {
      const token = await this.getToken();
      const res = await this.fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`${method} ${path} -> ${res.status}`);
        await sleep(400 * 2 ** attempt);
        continue;
      }
      if (res.status === 204) return null;
      if (!res.ok) {
        let detail = '';
        try {
          const j = await res.json();
          detail = j?.error?.message || '';
        } catch {
          /* non-JSON body */
        }
        throw new Error(detail || `${method} ${path} failed with ${res.status}`);
      }
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }
    throw lastErr || new Error(`${method} ${path} failed`);
  }

  async _paged(path, query, key = 'items') {
    const out = [];
    let pageToken;
    do {
      const page = await this._call('GET', path, {
        query: { ...query, maxResults: 100, pageToken },
      });
      out.push(...((page && page[key]) || []));
      pageToken = page && page.nextPageToken;
    } while (pageToken);
    return out;
  }

  // ---- task lists ----
  taskLists() {
    return this._paged('/users/@me/lists');
  }
  createTaskList(title) {
    return this._call('POST', '/users/@me/lists', { body: { title } });
  }
  renameTaskList(id, title) {
    return this._call('PATCH', `/users/@me/lists/${encodeURIComponent(id)}`, { body: { title } });
  }
  deleteTaskList(id) {
    return this._call('DELETE', `/users/@me/lists/${encodeURIComponent(id)}`);
  }

  // ---- tasks ----
  tasks(listId, { showCompleted = true, showHidden = true } = {}) {
    return this._paged(`/lists/${encodeURIComponent(listId)}/tasks`, {
      showCompleted,
      showHidden,
    });
  }
  createTask(listId, body, { parent, previous } = {}) {
    return this._call('POST', `/lists/${encodeURIComponent(listId)}/tasks`, {
      query: { parent, previous },
      body,
    });
  }
  updateTask(listId, taskId, patch) {
    return this._call(
      'PATCH',
      `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
      { body: patch }
    );
  }
  deleteTask(listId, taskId) {
    return this._call(
      'DELETE',
      `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`
    );
  }
  moveTask(listId, taskId, { parent, previous } = {}) {
    return this._call(
      'POST',
      `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}/move`,
      { query: { parent, previous } }
    );
  }
  clearCompleted(listId) {
    return this._call('POST', `/lists/${encodeURIComponent(listId)}/clear`);
  }

  /** Mark complete / incomplete. Google needs `completed` cleared explicitly. */
  setCompleted(listId, taskId, done) {
    return this.updateTask(listId, taskId, {
      status: done ? 'completed' : 'needsAction',
      ...(done ? {} : { completed: null }),
    });
  }
}

/** Google stores `due` as an RFC3339 timestamp but only honours the date part. */
function toDue(dateStr) {
  if (!dateStr) return null;
  return `${dateStr}T00:00:00.000Z`;
}
function fromDue(due) {
  return due ? String(due).slice(0, 10) : null;
}

module.exports = { TasksClient, toDue, fromDue, API };
