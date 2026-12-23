// Print watcher: phone alerts for printer errors, finished prints and
// failures spotted by the camera, with an optional auto-pause.
//
// Alerts go straight to Spoolink on the phone (Web Push: the iPhone
// home-screen app and browsers, no account or other app needed), and, if
// set up, to the free ntfy app (https://ntfy.sh).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import * as webpush from 'web-push';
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

// Bambu's wiki page for an HMS code, per printer family.
function hmsLink(model, code) {
  const m = String(model || '').toLowerCase();
  const fam = /a1\s*mini/.test(m) ? 'a1-mini' : /a1/.test(m) ? 'A1' : /p1/.test(m) ? 'p1' : /x1/.test(m) ? 'x1' : /h2/.test(m) ? 'h2' : 'A1';
  return `https://wiki.bambulab.com/en/${fam}/troubleshooting/hmscode/${code}`;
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
    this.phones = new PhonePush({ dataDir, log });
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
      const now = { state: s.state, errorCode: s.job?.errorCode || 0, hms: s.job?.hms || [], filename: s.job?.filename || prev?.filename || null };
      this.prev.set(p.id, now);
      if (!prev) continue;
      const name = now.filename ? ` (${now.filename})` : '';
      const newHms = now.hms.filter((c) => !(prev.hms || []).includes(c));
      const paused = ['paused', 'pausing'].includes(now.state);
      const wasRunning = ACTIVE.includes(prev.state);
      const errored = (ERROR_STATES.includes(now.state) && !ERROR_STATES.includes(prev.state)) || (now.errorCode && now.errorCode !== prev.errorCode) || newHms.length;
      const said = (s.job?.problems || []).map((x) => x.text).filter(Boolean);
      const next = paused ? ' Fix it, then tap Resume in Spoolink.' : '';
      if (this.settings.notifyErrors && errored) {
        let text = said.join(' ');
        if (!text) {
          const parts = [];
          if (now.errorCode) parts.push(errorText(p.brand, now.errorCode));
          for (const c of newHms) parts.push(`HMS ${c}`);
          text = `The printer ${paused ? 'paused with' : 'reported'} ${parts.join(', ') || 'an error'}.`;
        }
        const url = (s.job?.problems || []).find((x) => x.url)?.url || (newHms.length ? hmsLink(p.model || s.printer?.model, newHms[0]) : null);
        this.raise(p, { kind: 'error', title: paused ? `${p.name} paused${now.filename ? `: ${now.filename}` : ''}` : `${p.name} needs attention`, message: `${text}${next}`, priority: 5, tags: 'warning', snapshot: true, url });
      } else if (this.settings.notifyErrors && paused && wasRunning) {
        // A pause nobody asked for from Spoolink: a filament runout or jam,
        // a pause in the G-code, or someone at the printer.
        const asked = Date.now() - (this.registry.driver(p.id)?.userPausedAt || 0) < 120_000;
        if (!asked) this.raise(p, { kind: 'error', title: `${p.name} paused${now.filename ? `: ${now.filename}` : ''}`, message: `${said.join(' ') || 'The print paused by itself. It may be out of filament or jammed.'} Check it, then tap Resume in Spoolink.`, priority: 5, tags: 'pause_button', snapshot: true });
      }
      if (this.settings.notifyDone && now.state === 'complete' && prev.state !== 'complete' && ACTIVE.concat('paused').includes(prev.state)) {
        const up = this.queueNext?.(p.id);
        const plan = up ? null : this.scheduleNext?.(p.id);
        const after = up ? `Next in the queue: ${up.name}. Clear the plate, then tap Start next in Spoolink.`
          : plan ? `Next in your schedule: ${plan.title}${plan.when ? `, planned for ${plan.when}` : ''}. Clear the plate, then start it in Spoolink.`
          : 'The bed is ready to clear.';
        this.raise(p, { kind: 'done', title: `${p.name} finished`, message: `Your print is done${name}. ${after}`, priority: 3, tags: 'white_check_mark', snapshot: true });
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

  async raise(printer, { kind, title, message, priority = 3, tags = '', snapshot = false, frame = null, detections = null, layer = null, url = null }) {
    const id = crypto.randomBytes(6).toString('hex');
    if (!frame && snapshot) {
      try { frame = await this.registry.driver(printer.id)?.camera.snapshot(); } catch { /* no camera */ }
    }
    if (frame) fs.writeFileSync(path.join(this.dir, `${id}.jpg`), frame);
    const slice = this.sliceFor(printer.id);
    const ev = {
      id, kind, title, message, printerId: printer.id, printerName: printer.name,
      at: new Date().toISOString(), hasSnapshot: !!frame, detections, layer,
      sliceId: slice?.sliceId || null, url,
    };
    this.events.unshift(ev);
    this.save();
    this.emit('event', ev);
    this.log.info?.(`[watch] ${title}: ${message}`);
    this.push({ title, message, priority, tags, frame }).catch((e) => this.log.warn?.(`[watch] ntfy: ${e.message}`));
    this.phones.send({ title, body: message, tag: `${printer.id}-${kind}`, url: '/alerts', urgent: priority >= 5, event: id }).catch((e) => this.log.warn?.(`[watch] push: ${e.message}`));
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

// Web Push to the phones that turned on notifications in Spoolink. The keys
// are made once on this computer; no account or outside service to set up.
// Each phone's browser vendor (Apple, Google, Mozilla) delivers the message.
export class PhonePush {
  constructor({ dataDir, log = console, sender = webpush }) {
    this.log = log;
    this.sender = sender;
    this.file = path.join(dataDir, 'push.json');
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* first run */ }
    if (!saved.publicKey || !saved.privateKey) Object.assign(saved, webpush.generateVAPIDKeys());
    this.keys = { publicKey: saved.publicKey, privateKey: saved.privateKey };
    this.subs = Array.isArray(saved.subs) ? saved.subs : [];
    this.save();
  }

  save() { fs.writeFileSync(this.file, JSON.stringify({ ...this.keys, subs: this.subs }, null, 1)); }

  get publicKey() { return this.keys.publicKey; }

  add(sub, label = '') {
    if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
      throw Object.assign(new Error('That is not a push subscription'), { status: 400 });
    }
    this.subs = this.subs.filter((s) => s.endpoint !== sub.endpoint);
    this.subs.push({ endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) }, label: String(label).slice(0, 60), at: new Date().toISOString() });
    this.subs = this.subs.slice(-20);
    this.save();
    return { ok: true, phones: this.subs.length };
  }

  remove(endpoint) {
    this.subs = this.subs.filter((s) => s.endpoint !== endpoint);
    this.save();
    return { ok: true, phones: this.subs.length };
  }

  has(endpoint) { return this.subs.some((s) => s.endpoint === endpoint); }

  async send(payload) {
    if (!this.subs.length) return { sent: 0 };
    const body = JSON.stringify(payload);
    let sent = 0;
    const gone = [];
    await Promise.all(this.subs.map(async (s) => {
      try {
        await this.sender.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, {
          vapidDetails: { subject: 'mailto:alerts@spoolink.invalid', ...this.keys },
          TTL: 6 * 3600,
          urgency: payload.urgent ? 'high' : 'normal',
          topic: String(payload.tag || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined,
        });
        sent++;
      } catch (e) {
        if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
        else this.log.warn?.(`[push] ${e?.statusCode || ''} ${e?.message || e}`);
      }
    }));
    if (gone.length) { this.subs = this.subs.filter((s) => !gone.includes(s.endpoint)); this.save(); }
    return { sent };
  }
}
