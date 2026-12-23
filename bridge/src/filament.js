// Spools, filament use and the print calendar, kept in data/filament.json.
// The same rules live in app/lib/filament.ts for Home Wi-Fi mode, so keep
// the two in step.
import fs from 'node:fs';
import { replaceFile } from './safeFile.js';
import path from 'node:path';
import crypto from 'node:crypto';

export const MATERIALS = ['PLA', 'PLA+', 'PLA Silk', 'PLA-CF', 'PETG', 'PETG-CF', 'ABS', 'ASA', 'TPU', 'PA-CF', 'PC', 'Other'];
export const PLAN_STATUSES = ['planned', 'done', 'skipped'];

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const num = (v, lo, hi, dflt = null) => {
  const n = typeof v === 'number' ? v : v === '' || v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const round1 = (n) => Math.round(n * 10) / 10;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const url = (s) => { const u = clean(s, 2000); return /^https?:\/\//i.test(u) ? u : u ? `https://${u}` : ''; };

function cleanSpool(input, prev = {}) {
  const s = { ...prev };
  if (input.brand !== undefined) s.brand = clean(input.brand, 60);
  if (input.material !== undefined) s.material = clean(input.material, 30) || 'PLA';
  if (input.colorName !== undefined) s.colorName = clean(input.colorName, 40);
  if (input.color !== undefined && /^#[0-9a-f]{6}$/i.test(input.color)) s.color = input.color.toLowerCase();
  if (input.totalG !== undefined) s.totalG = num(input.totalG, 1, 100000, s.totalG ?? 1000);
  if (input.remainingG !== undefined) s.remainingG = num(input.remainingG, 0, 100000, s.remainingG ?? s.totalG ?? 1000);
  if (input.price !== undefined) s.price = num(input.price, 0, 100000, null);
  if (input.reorderUrl !== undefined) s.reorderUrl = url(input.reorderUrl);
  if (input.lowAtG !== undefined) s.lowAtG = num(input.lowAtG, 0, 100000, 150);
  if (input.printerId !== undefined) s.printerId = input.printerId ? clean(input.printerId, 40) : null;
  if (input.notes !== undefined) s.notes = clean(input.notes, 1000);
  s.material ||= 'PLA';
  s.color ||= '#4f8cff';
  s.totalG ??= 1000;
  s.remainingG ??= s.totalG;
  s.remainingG = Math.min(s.remainingG, s.totalG);
  s.lowAtG ??= 150;
  return s;
}

function cleanPlan(input, prev = {}) {
  const p = { ...prev };
  if (input.title !== undefined) p.title = clean(input.title, 120);
  if (input.date !== undefined) { if (!isDay(input.date)) throw Object.assign(new Error('Pick a day for this print'), { status: 400 }); p.date = input.date; }
  if (input.printerId !== undefined) p.printerId = input.printerId ? clean(input.printerId, 40) : null;
  if (input.spoolId !== undefined) p.spoolId = input.spoolId ? clean(input.spoolId, 40) : null;
  if (input.projectId !== undefined) p.projectId = input.projectId ? clean(input.projectId, 40) : null;
  if (input.grams !== undefined) p.grams = num(input.grams, 0, 100000, null);
  if (input.hours !== undefined) p.hours = num(input.hours, 0, 1000, null);
  if (input.notes !== undefined) p.notes = clean(input.notes, 1000);
  // Set by a project schedule: when it should start and end, and what prints.
  const iso = (v) => (v && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  if (input.start !== undefined) p.start = iso(input.start);
  if (input.end !== undefined) p.end = iso(input.end);
  if (input.modelId !== undefined) p.modelId = input.modelId ? clean(input.modelId, 60) : null;
  if (input.sliceId !== undefined) p.sliceId = input.sliceId ? clean(input.sliceId, 40) : null;
  if (input.scheduleId !== undefined) p.scheduleId = input.scheduleId ? clean(input.scheduleId, 40) : null;
  // Moved to another day by hand: keep its time of day, and remind again.
  if (input.start === undefined && input.date !== undefined && p.start && prev.date && prev.date !== p.date) {
    const shift = Date.parse(`${p.date}T00:00:00`) - Date.parse(`${prev.date}T00:00:00`);
    p.start = new Date(Date.parse(p.start) + shift).toISOString();
    if (p.end) p.end = new Date(Date.parse(p.end) + shift).toISOString();
  }
  if (p.start !== prev.start) p.notifiedAt = null;
  if (input.status !== undefined && PLAN_STATUSES.includes(input.status)) p.status = input.status;
  if (!p.title) throw Object.assign(new Error('Give the print a name'), { status: 400 });
  if (!p.date) throw Object.assign(new Error('Pick a day for this print'), { status: 400 });
  p.status ||= 'planned';
  return p;
}

export class FilamentBook {
  constructor(data = {}) {
    this.spools = data.spools || [];
    this.usage = data.usage || [];
    this.plans = data.plans || [];
  }

  toJSON() { return { spools: this.spools, usage: this.usage, plans: this.plans }; }

  spool(id) {
    const s = this.spools.find((x) => x.id === id);
    if (!s) throw Object.assign(new Error('spool not found'), { status: 404 });
    return s;
  }

  addSpool(input) {
    const s = { id: crypto.randomUUID(), ...cleanSpool(input), addedAt: new Date().toISOString(), emptiedAt: null };
    if (s.printerId) this.unload(s.printerId, s.id);
    this.spools.unshift(s);
    return s;
  }

  updateSpool(id, input) {
    const s = this.spool(id);
    Object.assign(s, cleanSpool(input, s));
    if (input.printerId) this.unload(s.printerId, s.id);
    if (s.remainingG > 0) s.emptiedAt = null;
    return s;
  }

  removeSpool(id) {
    this.spool(id);
    this.spools = this.spools.filter((x) => x.id !== id);
    this.usage = this.usage.filter((u) => u.spoolId !== id);
    for (const p of this.plans) if (p.spoolId === id) p.spoolId = null;
  }

  // A printer holds one spool at a time.
  unload(printerId, keepId) {
    for (const s of this.spools) if (s.printerId === printerId && s.id !== keepId) s.printerId = null;
  }

  // A new roll of the same filament (after reordering).
  restock(id) {
    const s = this.spool(id);
    const { brand, material, colorName, color, totalG, price, reorderUrl, lowAtG, printerId, notes } = s;
    const fresh = this.addSpool({ brand, material, colorName, color, totalG, remainingG: totalG, price, reorderUrl, lowAtG, printerId: s.remainingG <= 0 ? printerId : null, notes });
    if (s.remainingG <= 0) s.printerId = null;
    return fresh;
  }

  use(spoolId, { grams, label, printerId = null, planId = null, at, sourceId = null } = {}) {
    const s = this.spool(spoolId);
    const raw = Number(grams);
    const g = Number.isFinite(raw) && raw > 0 ? Math.min(raw, 100000) : null;
    if (g == null) throw Object.assign(new Error('Enter how many grams were used'), { status: 400 });
    // sourceId ties the use to a finished print from a printer's history.
    const u = { id: crypto.randomUUID(), spoolId, grams: round1(g), label: clean(label, 120) || 'Print', printerId, planId, sourceId: sourceId ? clean(sourceId, 160) : null, at: at && !isNaN(Date.parse(at)) ? new Date(at).toISOString() : new Date().toISOString() };
    this.usage.unshift(u);
    this.usage = this.usage.slice(0, 5000);
    s.remainingG = round1(Math.max(0, s.remainingG - g));
    if (s.remainingG <= 0 && !s.emptiedAt) s.emptiedAt = u.at;
    return u;
  }

  undoUse(usageId) {
    const u = this.usage.find((x) => x.id === usageId);
    if (!u) throw Object.assign(new Error('not found'), { status: 404 });
    const s = this.spools.find((x) => x.id === u.spoolId);
    if (s) { s.remainingG = round1(Math.min(s.totalG, s.remainingG + u.grams)); if (s.remainingG > 0) s.emptiedAt = null; }
    this.usage = this.usage.filter((x) => x.id !== usageId);
    if (u.planId) { const p = this.plans.find((x) => x.id === u.planId); if (p) p.usageId = null; }
  }

  plan(id) {
    const p = this.plans.find((x) => x.id === id);
    if (!p) throw Object.assign(new Error('plan not found'), { status: 404 });
    return p;
  }

  addPlan(input) {
    const p = { id: crypto.randomUUID(), ...cleanPlan(input), usageId: null, createdAt: new Date().toISOString() };
    this.plans.push(p);
    return p;
  }

  updatePlan(id, input) {
    const p = this.plan(id);
    const wasDone = p.status === 'done';
    Object.assign(p, cleanPlan(input, p));
    // Marking a plan done takes its filament off the spool, once.
    if (!wasDone && p.status === 'done' && p.spoolId && p.grams && !p.usageId) {
      p.usageId = this.use(p.spoolId, { grams: p.grams, label: p.title, printerId: p.printerId, planId: p.id }).id;
    }
    if (wasDone && p.status !== 'done' && p.usageId) this.undoUse(p.usageId);
    return p;
  }

  removePlan(id) {
    const p = this.plan(id);
    if (p.usageId) this.undoUse(p.usageId);
    this.plans = this.plans.filter((x) => x.id !== id);
  }

  // Totals for the Filament tab.
  stats(now = new Date()) {
    const dayMs = 86400000;
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const weekStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
    const thisWeek = weekStart(now.getTime());
    const weeks = Array.from({ length: 8 }, (_, i) => ({ start: thisWeek - (7 - i) * 7 * dayMs, grams: 0 }));
    const byMaterial = {};
    let monthG = 0, monthCost = 0, allG = 0;
    for (const u of this.usage) {
      const t = Date.parse(u.at);
      const s = this.spools.find((x) => x.id === u.spoolId);
      allG += u.grams;
      if (t >= startOfMonth) {
        monthG += u.grams;
        if (s?.price && s.totalG) monthCost += (s.price / s.totalG) * u.grams;
      }
      const w = weeks.find((x) => t >= x.start && t < x.start + 7 * dayMs);
      if (w) w.grams += u.grams;
      if (s && t >= thisWeek - 7 * 7 * dayMs) byMaterial[s.material] = (byMaterial[s.material] || 0) + u.grams;
    }
    const active = this.spools.filter((s) => s.remainingG > 0);
    return {
      monthG: round1(monthG),
      monthCost: Math.round(monthCost * 100) / 100,
      allG: round1(allG),
      onHandG: round1(active.reduce((a, s) => a + s.remainingG, 0)),
      spoolCount: active.length,
      low: active.filter((s) => s.remainingG <= s.lowAtG).map((s) => s.id),
      empty: this.spools.filter((s) => s.remainingG <= 0).map((s) => s.id),
      weeks: weeks.map((w) => ({ start: new Date(w.start).toISOString().slice(0, 10), grams: round1(w.grams) })),
      byMaterial: Object.entries(byMaterial).map(([material, grams]) => ({ material, grams: round1(grams) })).sort((a, b) => b.grams - a.grams),
    };
  }

  // Plans whose filament would run a spool past what's left.
  shortfalls() {
    const out = [];
    const left = Object.fromEntries(this.spools.map((s) => [s.id, s.remainingG]));
    for (const p of [...this.plans].sort((a, b) => a.date.localeCompare(b.date))) {
      if (p.status !== 'planned' || !p.spoolId || !p.grams || left[p.spoolId] == null) continue;
      left[p.spoolId] -= p.grams;
      if (left[p.spoolId] < 0) out.push({ planId: p.id, spoolId: p.spoolId, shortG: round1(-left[p.spoolId]) });
    }
    return out;
  }

  // Adds spools, usage and plans kept on a phone in Home Wi-Fi mode. Items
  // already here (same id) are skipped, so running it twice changes nothing.
  // printerMap turns the phone's printer ids into this bridge's.
  importFrom(data = {}, printerMap = {}) {
    const mapPrinter = (id) => (id && printerMap[id]) || null;
    const has = (list, id) => list.some((x) => x.id === id);
    let added = 0;
    for (const s of Array.isArray(data.spools) ? data.spools : []) {
      if (!s?.id || has(this.spools, s.id)) continue;
      this.spools.push({ ...cleanSpool(s), id: String(s.id).slice(0, 40), addedAt: s.addedAt || new Date().toISOString(), emptiedAt: s.emptiedAt || null, printerId: mapPrinter(s.printerId) });
      added++;
    }
    for (const u of Array.isArray(data.usage) ? data.usage : []) {
      if (!u?.id || has(this.usage, u.id) || !has(this.spools, u.spoolId)) continue;
      const g = Number(u.grams);
      if (!Number.isFinite(g) || g <= 0) continue;
      this.usage.push({ id: String(u.id).slice(0, 40), spoolId: u.spoolId, grams: g, label: String(u.label || '').slice(0, 200), printerId: mapPrinter(u.printerId), planId: u.planId || null, sourceId: u.sourceId || null, at: u.at || new Date().toISOString() });
      added++;
    }
    this.usage.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    for (const p of Array.isArray(data.plans) ? data.plans : []) {
      if (!p?.id || has(this.plans, p.id)) continue;
      this.plans.push({ ...p, id: String(p.id).slice(0, 40), printerId: mapPrinter(p.printerId) });
      added++;
    }
    return added;
  }

  snapshot() {
    return { spools: this.spools, usage: this.usage.slice(0, 300), plans: this.plans, stats: this.stats(), shortfalls: this.shortfalls() };
  }
}

export class FilamentStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'filament.json');
    let data = {};
    if (fs.existsSync(this.file)) {
      try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { fs.copyFileSync(this.file, this.file + '.broken-' + Date.now()); }
    }
    this.book = new FilamentBook(data);
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.book.toJSON(), null, 2));
    replaceFile(tmp, this.file);
  }

  // Run a change and save it.
  change(fn) {
    const r = fn(this.book);
    this.save();
    return r;
  }
}
