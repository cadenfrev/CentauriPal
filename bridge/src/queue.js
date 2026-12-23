// Print queue: sliced jobs lined up per printer. Nothing starts by itself:
// each job starts only when someone confirms the plate is clear.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { replaceFile } from './safeFile.js';

export class PrintQueue {
  constructor(dataDir) {
    this.file = dataDir ? path.join(dataDir, 'queue.json') : null;
    this.items = [];
    try { if (this.file) this.items = JSON.parse(fs.readFileSync(this.file, 'utf8')).items || []; } catch { /* none yet */ }
  }

  save() {
    if (!this.file) return;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ items: this.items }, null, 2));
    replaceFile(tmp, this.file);
  }

  list() { return this.items; }
  get(id) {
    const it = this.items.find((x) => x.id === id);
    if (!it) throw Object.assign(new Error('That job is no longer in the queue'), { status: 404 });
    return it;
  }
  waiting(printerId) { return this.items.filter((x) => x.printerId === printerId && x.state === 'waiting'); }
  next(printerId) { return this.waiting(printerId)[0] || null; }

  add({ sliceId, printerId, name, repeat = false }) {
    if (!sliceId || !printerId) throw Object.assign(new Error('Pick a sliced model and a printer'), { status: 400 });
    if (!repeat && this.items.some((x) => x.sliceId === sliceId && x.printerId === printerId && x.state === 'waiting')) {
      throw Object.assign(new Error('That one is already in the queue'), { status: 409 });
    }
    if (this.items.filter((x) => x.state === 'waiting').length >= 50) throw Object.assign(new Error('The queue is full (50 jobs)'), { status: 400 });
    const it = { id: crypto.randomBytes(6).toString('hex'), sliceId, printerId, name: String(name || 'Print').slice(0, 120), state: 'waiting', addedAt: new Date().toISOString(), startedAt: null, error: null };
    this.items.push(it);
    this.trim();
    this.save();
    return it;
  }

  remove(id) {
    this.get(id);
    this.items = this.items.filter((x) => x.id !== id);
    this.save();
  }

  // Up or down among the same printer's waiting jobs.
  move(id, dir) {
    const it = this.get(id);
    const same = this.waiting(it.printerId);
    const i = same.indexOf(it);
    const j = i + (dir === 'up' ? -1 : 1);
    if (i < 0 || j < 0 || j >= same.length) return it;
    const a = this.items.indexOf(same[i]), b = this.items.indexOf(same[j]);
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    this.save();
    return it;
  }

  mark(id, state, error = null) {
    const it = this.get(id);
    it.state = state;
    it.error = error;
    if (state === 'started') it.startedAt = new Date().toISOString();
    this.trim();
    this.save();
    return it;
  }

  // Keep the last 20 finished entries for the history.
  trim() {
    const done = this.items.filter((x) => x.state !== 'waiting');
    if (done.length > 20) {
      const drop = new Set(done.slice(0, done.length - 20));
      this.items = this.items.filter((x) => !drop.has(x));
    }
  }
}
