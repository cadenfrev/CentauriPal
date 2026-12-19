// Print watcher: phone alerts for printer errors, finished prints and
// failures spotted by the camera, with an optional auto-pause.
//
// Alerts go to the free ntfy app (https://ntfy.sh): pick a private topic
// name in the app, subscribe to the same topic in ntfy, done. No account.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Detector, newPrediction, updatePrediction, isFailing, riskLevel } from './detector.js';

export const DEFAULT_ALERTS = {
  ntfyServer: 'https://ntfy.sh',
  ntfyTopic: '',
  notifyErrors: true,
  notifyDone: true,
  notifyFailures: true,
  aiWatch: false,
  autoPause: false,
  sensitivity: 1, // 0.6 relaxed … 1 normal … 1.6 eager
  intervalSec: 10,
};

const ACTIVE = ['printing', 'preparing'];
const ERROR_STATES = ['error'];

export function cleanAlertSettings(prev, patch = {}) {
  const out = { ...DEFAULT_ALERTS, ...prev };
  if (typeof patch.ntfyServer === 'string') {
    const s = patch.ntfyServer.trim().replace(/\/+$/, '');
    if (!s) out.ntfyServer = DEFAULT_ALERTS.ntfyServer;
    else if (/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(s)) out.ntfyServer = s;
    else throw Object.assign(new Error('The ntfy server should look like https://ntfy.sh'), { status: 400 });
  }
  if (typeof patch.ntfyTopic === 'string') {
    const t = patch.ntfyTopic.trim();
    if (t && !/^[\w-]{1,64}$/.test(t)) throw Object.assign(new Error('Topic names can use letters, numbers, - and _ only'), { status: 400 });
    out.ntfyTopic = t;
  }
  for (const k of ['notifyErrors', 'notifyDone', 'notifyFailures', 'aiWatch', 'autoPause']) {
    if (typeof patch[k] === 'boolean') out[k] = patch[k];
  }
  if (typeof patch.sensitivity === 'number' && Number.isFinite(patch.sensitivity)) out.sensitivity = Math.min(2, Math.max(0.4, patch.sensitivity));
  if (typeof patch.intervalSec === 'number' && Number.isFinite(patch.intervalSec)) out.intervalSec = Math.round(Math.min(60, Math.max(5, patch.intervalSec)));
  return out;
}

export function suggestTopic() {
  return `printer-${crypto.randomBytes(6).toString('hex')}`;
}

function errorText(brand, code) {
  if (!code) return null;
  if (brand === 'bambu') {
    const hex = Number(code).toString(16).toUpperCase().padStart(8, '0');
    return `error ${hex.slice(0, 4)}_${hex.slice(4)}`;
  }
  return `error code ${code}`;
}

export class Watcher extends EventEmitter {
  constructor({ dataDir, registry, log = console, fetchImpl = fetch, detector }) {
    super();
    this.registry = registry;
    this.log = log;
    this.fetch = fetchImpl;
    this.dir = path.join(dataDir, 'alerts');
    fs.mkdirSync(this.dir, { recursive: true });
    this.file = path.join(dataDir, 'alerts.json');
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* first run */ }
    this.settings = cleanAlertSettings(saved.settings || {});
    this.events = Array.isArray(saved.events) ? saved.events : [];
    this.detector = detector || new Detector({ dataDir, log });
    this.prev = new Map(); // printerId -> { state, errorCode, filename }
    this.watch = new Map(); // printerId -> { pred, warned, paused, lastRun, busy, lastDetections, risk }
    this.sliceFor = () => null; // set by the server: printerId -> slice info
    if (this.settings.aiWatch) this.detector.ensure();
  }

  save() {
    this.events = this.events.slice(0, 60);
    const keep = new Set(this.events.map((e) => e.id));
    for (const f of fs.readdirSync(this.dir)) if (!keep.has(f.split('.')[0])) fs.rmSync(path.join(this.dir, f), { force: true });
    fs.writeFileSync(this.file, JSON.stringify({ settings: this.settings, events: this.events }, null, 1));
  }

  update(patch) {
    this.settings = cleanAlertSettings(this.settings, patch);
    if (this.settings.aiWatch) this.detector.ensure();
    this.save();
    return this.snapshot();
  }

  snapshot() {
    const live = {};
    for (const [id, w] of this.watch) live[id] = { risk: w.risk ?? 0, frames: w.pred.frames, warned: !!w.warned, paused: !!w.paused, detections: w.lastDetections || [], checkedAt: w.lastRun || null };
    return { settings: this.settings, model: this.detector.state(), events: this.events.slice(0, 40), live };
  }

  start() {
    this.registry.on('status', () => this.onStatus());
    this.timer = setInterval(() => this.tick().catch((e) => this.log.warn?.(`[watch] ${e.message}`)), 2000);
    this.onStatus();
  }

  stop() { clearInterval(this.timer); }

  // ---- state changes ----

  onStatus() {
    for (const p of this.registry.list) {
      const s = this.registry.status(p.id);
      if (!s) continue;
      const prev = this.prev.get(p.id);
      const now = { state: s.state, errorCode: s.job?.errorCode || 0, filename: s.job?.filename || prev?.filename || null };
      this.prev.set(p.id, now);
      if (!prev) continue;
      const name = now.filename ? ` (${now.filename})` : '';
      if (this.settings.notifyErrors && ((ERROR_STATES.includes(now.state) && !ERROR_STATES.includes(prev.state)) || (now.errorCode && now.errorCode !== prev.errorCode))) {
        const code = errorText(p.brand, now.errorCode);
        this.raise(p, { kind: 'error', title: `${p.name} needs attention`, message: `The printer reported ${code || 'an error'}${name}.`, priority: 5, tags: 'warning', snapshot: true });
      }
      if (this.settings.notifyDone && now.state === 'complete' && prev.state !== 'complete' && ACTIVE.concat('paused').includes(prev.state)) {
        this.raise(p, { kind: 'done', title: `${p.name} finished`, message: `Your print is done${name}. The bed is ready to clear.`, priority: 3, tags: 'white_check_mark', snapshot: true });
      }
      // A new print resets the camera check.
      if (ACTIVE.includes(now.state) && !ACTIVE.includes(prev.state) && prev.state !== 'paused') this.watch.delete(p.id);
      if (!ACTIVE.includes(now.state) && now.state !== 'paused') this.watch.delete(p.id);
    }
  }

  // ---- camera check ----

  async tick() {
    if (!this.settings.aiWatch || !this.detector.state().ready) return;
    for (const p of this.registry.list) {
      const s = this.registry.status(p.id);
      if (!s || s.state !== 'printing') continue;
      let w = this.watch.get(p.id);
      if (!w) { w = { pred: newPrediction(), warned: false, paused: false, lastRun: 0, busy: false }; this.watch.set(p.id, w); }
      if (w.busy || Date.now() - w.lastRun < this.settings.intervalSec * 1000) continue;
      w.busy = true;
      w.lastRun = Date.now();
      try {
        const driver = this.registry.driver(p.id);
        const frame = await driver.camera.snapshot();
        const dets = await this.detector.detect(frame);
        updatePrediction(w.pred, dets);
        w.lastDetections = dets.map((d) => ({ c: Math.round(d.confidence * 100) / 100, box: d.box.map((v) => Math.round(v * 1000) / 1000) }));
        w.risk = riskLevel(w.pred, this.settings.sensitivity);
        const failing = isFailing(w.pred, this.settings.sensitivity, false);
        const severe = isFailing(w.pred, this.settings.sensitivity, true);
        if (failing && !w.warned && this.settings.notifyFailures) {
          w.warned = true;
          this.raise(p, { kind: 'failure', title: `${p.name}: print may be failing`, message: `The camera check spotted what looks like spaghetti or a loose part at layer ${s.job.layer ?? '?'}${s.job.totalLayers ? ` of ${s.job.totalLayers}` : ''}. Take a look.`, priority: 5, tags: 'rotating_light', frame, detections: w.lastDetections, layer: s.job.layer });
        }
        if (severe && this.settings.autoPause && !w.paused) {
          w.paused = true;
          let ok = true;
          try { await driver.pause(); } catch (e) { ok = false; this.log.warn?.(`[watch] pause failed: ${e.message}`); }
          this.raise(p, { kind: 'paused', title: ok ? `${p.name} paused` : `${p.name}: couldn't pause`, message: ok ? 'The print looked like it failed, so it was paused. Check the camera, then resume or stop it in the app.' : 'The print looks like it failed but the pause command didn\'t go through. Check it now.', priority: 5, tags: 'pause_button', frame, detections: w.lastDetections, layer: s.job.layer });
        }
        // Once things look normal again, allow another warning later.
        if (w.warned && w.risk < 0.15) w.warned = false;
      } catch (e) {
        this.log.warn?.(`[watch] ${p.name}: ${e.message}`);
      } finally {
        w.busy = false;
      }
    }
  }

  // ---- raising alerts ----

  async raise(printer, { kind, title, message, priority = 3, tags = '', snapshot = false, frame = null, detections = null, layer = null }) {
    const id = crypto.randomBytes(6).toString('hex');
    if (!frame && snapshot) {
      try { frame = await this.registry.driver(printer.id)?.camera.snapshot(); } catch { /* no camera */ }
    }
    if (frame) fs.writeFileSync(path.join(this.dir, `${id}.jpg`), frame);
    const slice = this.sliceFor(printer.id);
    const ev = {
      id, kind, title, message, printerId: printer.id, printerName: printer.name,
      at: new Date().toISOString(), hasSnapshot: !!frame, detections, layer,
      sliceId: slice?.sliceId || null,
    };
    this.events.unshift(ev);
    this.save();
    this.emit('event', ev);
    this.log.info?.(`[watch] ${title}: ${message}`);
    this.push({ title, message, priority, tags, frame }).catch((e) => this.log.warn?.(`[watch] ntfy: ${e.message}`));
    return ev;
  }

  async push({ title, message, priority = 3, tags = '', frame = null }) {
    const { ntfyServer, ntfyTopic } = this.settings;
    if (!ntfyTopic) return { sent: false, reason: 'No ntfy topic set' };
    const q = new URLSearchParams({ title, message, priority: String(priority) });
    if (tags) q.set('tags', tags);
    q.set('click', 'centaurianywhere://alerts');
    const url = `${ntfyServer}/${encodeURIComponent(ntfyTopic)}?${q}`;
    const res = frame
      ? await this.fetch(url, { method: 'PUT', body: frame, headers: { Filename: 'camera.jpg' } })
      : await this.fetch(url, { method: 'POST', body: '' });
    if (!res.ok) throw new Error(`ntfy answered HTTP ${res.status}`);
    return { sent: true };
  }

  snapshotPath(id) { return path.join(this.dir, `${id}.jpg`); }

  clear() { this.events = []; this.save(); }
}
