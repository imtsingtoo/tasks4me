'use strict';
// Small JSON store for state Google Tasks has no field for.
// Currently: "My Day" membership, which Microsoft To Do keeps locally too.

const fs = require('fs');
const path = require('path');

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local

class Store {
  constructor(file) {
    this.file = file;
    this.data = {
      myDay: {}, autoMyDay: {}, important: {}, starred: {},
      myDayOrder: [], listOrder: [], lastList: null, sortBy: 'manual',
    };
    this.load();
  }

  load() {
    try {
      Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch {
      /* first run */
    }
    return this.data;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }

  /** Task ids marked for today. Older entries fall off, as My Day does. */
  myDayIds() {
    const d = today();
    return Object.entries(this.data.myDay)
      .filter(([, when]) => when === d)
      .map(([id]) => id);
  }

  inMyDay(taskId) {
    return this.data.myDay[taskId] === today();
  }

  setMyDay(taskId, on) {
    if (on) this.data.myDay[taskId] = today();
    else delete this.data.myDay[taskId];
    this.prune();
    this.save();
  }

  /**
   * Put a task in My Day on the app's own initiative, at most once a day.
   *
   * The date is recorded separately from myDay itself so that taking a task
   * back out by hand sticks: the next refresh sees it was already handled
   * today and leaves it alone, instead of helpfully putting it back.
   */
  autoAddMyDay(taskId) {
    const d = today();
    if (this.data.autoMyDay[taskId] === d) return false;
    this.data.autoMyDay[taskId] = d;
    this.data.myDay[taskId] = d;
    this.prune();
    this.save();
    return true;
  }

  /** Drop anything older than yesterday so the file cannot grow forever. */
  prune() {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);
    const keep = cutoff.toLocaleDateString('en-CA');
    for (const map of [this.data.myDay, this.data.autoMyDay]) {
      for (const [id, when] of Object.entries(map)) {
        if (when < keep) delete map[id];
      }
    }
  }

  /**
   * The order the person dragged their lists into.
   *
   * Unlike tasks, the Tasks API has no position field on a tasklist, so this
   * cannot sync -- it is this Mac's running order and nothing else.
   */
  setListOrder(ids) {
    this.data.listOrder = Array.isArray(ids) ? ids.slice(0, 200) : [];
    this.save();
  }

  /** Sort lists by the stored order; anything unseen keeps its API order, last. */
  orderLists(lists) {
    const rank = new Map((this.data.listOrder || []).map((id, i) => [id, i]));
    return lists
      .map((l, i) => ({ l, i }))
      .sort((a, b) => {
        const ra = rank.has(a.l.id) ? rank.get(a.l.id) : Infinity;
        const rb = rank.has(b.l.id) ? rank.get(b.l.id) : Infinity;
        return ra === rb ? a.i - b.i : ra - rb;
      })
      .map(({ l }) => l);
  }

  /** The order the person dragged My Day into. Ids not listed sort last. */
  setMyDayOrder(ids) {
    this.data.myDayOrder = Array.isArray(ids) ? ids.slice(0, 500) : [];
    this.save();
  }

  /** "Important" (the star). Local only: Google's own star mirrors My Day. */
  importantIds() {
    return Object.keys(this.data.important).filter((id) => this.data.important[id]);
  }

  isImportant(taskId) {
    return Boolean(this.data.important[taskId]);
  }

  setImportant(taskId, on) {
    if (on) this.data.important[taskId] = true;
    else delete this.data.important[taskId];
    this.save();
  }

  /** Forget local metadata for tasks that no longer exist. */
  reconcile(liveIds) {
    const live = new Set(liveIds);
    let changed = false;
    for (const map of [this.data.myDay, this.data.important]) {
      for (const id of Object.keys(map)) {
        if (!live.has(id)) {
          delete map[id];
          changed = true;
        }
      }
    }
    if (changed) this.save();
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }
}

module.exports = { Store, today };
