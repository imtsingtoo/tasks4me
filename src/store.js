'use strict';
// Small JSON store for state Google Tasks has no field for.
// Currently: "My Day" membership, which Microsoft To Do keeps locally too.

const fs = require('fs');
const path = require('path');

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local

class Store {
  constructor(file) {
    this.file = file;
    this.data = { myDay: {}, important: {}, myDayOrder: [], lastList: null, sortBy: 'manual' };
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

  /** Drop anything older than yesterday so the file cannot grow forever. */
  prune() {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 1);
    const keep = cutoff.toLocaleDateString('en-CA');
    for (const [id, when] of Object.entries(this.data.myDay)) {
      if (when < keep) delete this.data.myDay[id];
    }
  }

  /** The order the person dragged My Day into. Ids not listed sort last. */
  setMyDayOrder(ids) {
    this.data.myDayOrder = Array.isArray(ids) ? ids.slice(0, 500) : [];
    this.save();
  }

  /** "Important" (the star). Local only: the Tasks API exposes no starred field. */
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
