'use strict';
// Mirrors My Day onto Google's star, so the Starred tab in the phone app is
// today's list.
//
// The REST API has no starred field. Google's Tasks MCP server does, and it
// takes the same OAuth scope, so stars -- and only stars -- go through there.
// https://developers.google.com/workspace/tasks/reference/mcp

const MCP_URL = 'https://tasksmcp.googleapis.com/mcp/v1';

class StarClient {
  /**
   * @param {() => Promise<string>} getToken
   * @param {typeof fetch} [fetchImpl] injectable for tests
   */
  constructor(getToken, fetchImpl) {
    this.getToken = getToken;
    this.fetch = fetchImpl || globalThis.fetch;
    this.seq = 0;
  }

  async _tool(name, args) {
    const token = await this.getToken();
    const res = await this.fetch(MCP_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: ++this.seq, method: 'tools/call', params: { name, arguments: args },
      }),
    });

    let body = null;
    try {
      body = JSON.parse(await res.text());
    } catch {
      /* reported below */
    }
    const result = body?.result;
    const text = result?.content?.[0]?.text;
    if (!res.ok || !result || result.isError) {
      const err = new Error(text || body?.error?.message || `${name} failed with ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return result.structuredContent || JSON.parse(text || '{}');
  }

  /** Every open task, as the MCP server sees it. */
  async openTasks() {
    const out = [];
    let pageToken;
    do {
      const page = await this._tool('list_tasks', {
        pageSize: 100, ...(pageToken ? { pageToken } : {}),
      });
      out.push(...(page.tasks || []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return out;
  }

  setStar(mcpId, starred) {
    return this._tool('update_task', { taskId: mcpId, starred });
  }
}

const linkKey = (link) => {
  try {
    return new URL(link).pathname;
  } catch {
    return null;
  }
};

/**
 * Pair REST tasks with MCP ones. The two servers use different ids for the
 * same task, so they are joined on the web link both of them return. Failing
 * that, on title and date, but only when exactly one task on each side fits:
 * no star is better than a star on the wrong task.
 *
 * @returns {(task: object) => object|undefined}
 */
function matcher(restTasks, mcpTasks) {
  const byLink = new Map();
  for (const m of mcpTasks) if (linkKey(m.link)) byLink.set(linkKey(m.link), m);

  const group = (items, key) => {
    const map = new Map();
    for (const x of items) map.set(key(x), [...(map.get(key(x)) || []), x]);
    return map;
  };
  const restKey = (t) => JSON.stringify([t.title || '', (t.due || '').slice(0, 10)]);
  const mcpKey = (m) => JSON.stringify([m.title || '', m.scheduledDate || '']);
  const rest = group(restTasks.filter((t) => t.status !== 'completed'), restKey);
  const mcp = group(mcpTasks, mcpKey);

  return (t) => {
    const hit = byLink.get(linkKey(t.webViewLink));
    if (hit) return hit;
    const key = restKey(t);
    return rest.get(key)?.length === 1 && mcp.get(key)?.length === 1 ? mcp.get(key)[0] : undefined;
  };
}

/** Errors about the connection as a whole, where trying the next task is futile. */
const isFatal = (err) => !err.status || [401, 403, 429].includes(err.status) || err.status >= 500;
const isGone = (err) => err.status === 404 || /not found/i.test(err.message);

/**
 * Make Google's stars agree with My Day.
 *
 * It compares rather than reacts, so every way in or out is covered by the one
 * path: added by hand, added by the rollover, pushed to tomorrow, completed,
 * or expired overnight.
 *
 * store.data.starred maps a task id to the MCP id this app starred, or to null
 * when the task already had a star. Only our own stars are ever taken off.
 */
async function syncStars(api, store, tasks) {
  const starred = store.data.starred;
  const live = new Set(tasks.map((t) => t.id));
  const want = new Set(
    tasks.filter((t) => t.status !== 'completed' && store.inMyDay(t.id)).map((t) => t.id)
  );
  let failure = null;
  const attempt = async (fn) => {
    try {
      await fn();
    } catch (err) {
      if (isFatal(err)) throw err;
      failure = failure || err;
    }
  };

  for (const [id, mcpId] of Object.entries(starred)) {
    if (want.has(id)) continue;
    await attempt(async () => {
      if (mcpId && live.has(id)) {
        await api.setStar(mcpId, false).catch((err) => {
          if (!isGone(err)) throw err;
        });
      }
      delete starred[id];
      store.save();
    });
  }

  const missing = tasks.filter((t) => want.has(t.id) && !(t.id in starred));
  if (missing.length) {
    const find = matcher(tasks, await api.openTasks());
    for (const t of missing) {
      const m = find(t);
      if (!m) continue; // not visible there yet, or ambiguous; tried again next refresh
      await attempt(async () => {
        if (!m.starred) await api.setStar(m.id, true);
        starred[t.id] = m.starred ? null : m.id;
        store.save();
      });
    }
  }
  if (failure) throw failure;
}

module.exports = { StarClient, matcher, syncStars, MCP_URL };
