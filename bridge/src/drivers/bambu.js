// Bambu Lab A1 / A1 mini / P1 series over the printer's LAN interface.
//
// Status comes from MQTT over TLS on port 8883 (user "bblp", password = the
// LAN access code shown on the printer). Reports are partial, so we merge
// each one into the last known state. The camera on A1/P1 printers is a TLS
// socket on port 6000 that sends one JPEG per frame after an 80-byte login.
//
// Reading status works in normal LAN mode. Pause/resume/stop/light need
// "LAN Only" + "Developer Mode" on newer firmware; otherwise the printer
// ignores them and we report that clearly.
import { EventEmitter } from 'node:events';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import mqtt from 'mqtt';
import { CameraRelay } from '../camera.js';
import { uploadBambu } from '../upload.js';
import { printErrorInfo, hmsInfo, stageText } from '../bambuErrors.js';

const STATES = {
  IDLE: { key: 'idle', label: 'Idle' },
  PREPARE: { key: 'preparing', label: 'Preparing' },
  SLICING: { key: 'preparing', label: 'Slicing' },
  RUNNING: { key: 'printing', label: 'Printing' },
  PAUSE: { key: 'paused', label: 'Paused' },
  FINISH: { key: 'complete', label: 'Complete' },
  FAILED: { key: 'error', label: 'Failed' },
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null);

// Deep-merge a partial report into the stored state (arrays are replaced).
function merge(into, from) {
  for (const [k, v] of Object.entries(from || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) into[k] = merge(into[k] && typeof into[k] === 'object' ? into[k] : {}, v);
    else into[k] = v;
  }
  return into;
}

// HMS alerts arrive as { attr, code } pairs; Bambu's wiki names them
// AAAA_AAAA_CCCC_CCCC.
export function hmsCodes(list) {
  if (!Array.isArray(list)) return [];
  const h = (n) => (Number(n) >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return list
    .filter((x) => x && x.attr != null && x.code != null)
    .map((x) => { const a = h(x.attr); const c = h(x.code); return `${a.slice(0, 4)}_${a.slice(4)}_${c.slice(0, 4)}_${c.slice(4)}`; });
}

function problems(p, model) {
  const out = [];
  const err = printErrorInfo(num(p.print_error) || 0, model);
  if (err) out.push({ code: err.code, text: err.text || `Error ${err.code}`, url: null });
  for (const c of hmsCodes(p.hms)) {
    const h = hmsInfo(c, model);
    if (h.text && out.some((o) => o.text === h.text)) continue;
    out.push({ code: c, text: h.text || `HMS ${c}`, url: h.url });
  }
  if (!out.length && p.gcode_state === 'PAUSE') {
    const t = stageText(p.stg_cur);
    if (t && Number(p.stg_cur) !== 16) out.push({ code: null, text: t, url: null });
  }
  return out;
}

// Fan speed on Bambu is reported as 0-15; turn it into a percentage.
const fanPct = (v) => { const n = num(v); return n == null ? null : Math.round((n / 15) * 100); };
const SPEED = { 1: 50, 2: 100, 3: 124, 4: 166 };

export function normalizeBambu({ report, connected, ip, name, model, lastSeen, serial }) {
  const p = report || {};
  let st = STATES[p.gcode_state] || (p.gcode_state ? { key: 'busy', label: String(p.gcode_state) } : null);
  // FAILED with no error code means someone stopped the print.
  if (p.gcode_state === 'FAILED' && !num(p.print_error)) st = { key: 'stopped', label: 'Stopped' };
  let progress = num(p.mc_percent);
  const remainingSec = num(p.mc_remaining_time) != null ? num(p.mc_remaining_time) * 60 : null;
  if (st?.key === 'complete') progress = 100;
  const light = Array.isArray(p.lights_report) ? p.lights_report.find((l) => l.node === 'chamber_light') : null;
  const filename = p.subtask_name || (p.gcode_file ? String(p.gcode_file).replace(/^.*\//, '') : null);
  const startedAt = num(p.gcode_start_time);
  let elapsedSec = startedAt && st && ['printing', 'paused'].includes(st.key) ? Math.max(0, Math.round(Date.now() / 1000 - startedAt)) : null;
  if (elapsedSec != null && elapsedSec > 30 * 24 * 3600) elapsedSec = null;
  return {
    connected: !!connected,
    lastSeen: lastSeen || null,
    printer: { ip, name, model, firmware: null, mainboardId: serial ? `…${serial.slice(-4)}` : null, cameraAvailable: true },
    state: st?.key || (connected ? 'idle' : 'offline'),
    stateLabel: st?.label || (connected ? 'Idle' : 'Offline'),
    machineState: p.gcode_state ? String(p.gcode_state).toLowerCase() : null,
    job: {
      filename: st?.key === 'idle' ? null : filename,
      taskId: p.task_id || p.subtask_id || null,
      progress: progress != null ? Math.max(0, Math.min(100, progress)) : null,
      layer: num(p.layer_num),
      totalLayers: num(p.total_layer_num),
      elapsedSec,
      totalSec: elapsedSec != null && remainingSec != null ? elapsedSec + remainingSec : null,
      remainingSec,
      errorCode: num(p.print_error) || 0,
      hms: hmsCodes(p.hms),
      // What went wrong, in the printer's own words.
      problems: problems(p, model),
    },
    temps: {
      nozzle: num(p.nozzle_temper),
      nozzleTarget: num(p.nozzle_target_temper),
      bed: num(p.bed_temper),
      bedTarget: num(p.bed_target_temper),
      // The A1 has no chamber sensor and reports 0 or nothing.
      chamber: num(p.chamber_temper) || null,
      chamberTarget: null,
    },
    fans: { model: fanPct(p.cooling_fan_speed), auxiliary: fanPct(p.big_fan1_speed), box: fanPct(p.big_fan2_speed) },
    lightOn: light ? light.mode === 'on' : null,
    printSpeedPct: SPEED[num(p.spd_lvl)] ?? null,
    zOffset: null,
    coords: null,
  };
}

// Frame source for the A1/P1 camera socket (TLS, port 6000).
export function bambuCameraSource({ ip, accessCode, port = 6000, log = console }) {
  return ({ onFrame, onEnd }) => new Promise((resolve) => {
    const auth = Buffer.alloc(80);
    auth.writeUInt32LE(0x40, 0);
    auth.writeUInt32LE(0x3000, 4);
    auth.write('bblp', 16, 'ascii');
    auth.write(accessCode, 48, 'ascii');
    let buf = Buffer.alloc(0);
    let ended = false;
    const end = () => { if (!ended) { ended = true; onEnd(); } };
    const sock = tls.connect({ host: ip, port, rejectUnauthorized: false, maxVersion: 'TLSv1.2', timeout: 10_000 }, () => sock.write(auth));
    sock.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length >= 16) {
        const size = buf.readUInt32LE(0);
        if (size <= 0 || size > 8 * 1024 * 1024) { buf = Buffer.alloc(0); break; }
        if (buf.length < 16 + size) break;
        const frame = buf.subarray(16, 16 + size);
        buf = buf.subarray(16 + size);
        if (frame[0] === 0xff && frame[1] === 0xd8) onFrame(Buffer.from(frame));
      }
    });
    sock.on('timeout', () => sock.destroy(new Error('camera timeout')));
    sock.on('error', (e) => { log.warn?.(`[camera] bambu ${ip}: ${e.message}`); end(); });
    sock.on('close', end);
    resolve(() => { ended = true; sock.destroy(); });
  });
}

export class BambuDriver extends EventEmitter {
  constructor(cfg, { log, dataDir }) {
    super();
    this.cfg = cfg;
    this.log = log;
    this.brand = 'bambu';
    this.report = {};
    this.seq = 1000 + Math.floor(Math.random() * 1000);
    this.waiting = new Map(); // sequence_id -> answer callback
    this.userPausedAt = 0;
    this.connected = false;
    this.lastSeen = null;
    this.client = null;
    this.historyFile = dataDir ? path.join(dataDir, `history-${cfg.id}.json`) : null;
    this.jobLog = this.loadHistory();
    this.currentJob = null;
    this.camera = new CameraRelay({ log, open: bambuCameraSource({ ip: cfg.ip, accessCode: cfg.accessCode, port: cfg.cameraPort || 6000, log }) });
  }

  get topicReport() { return `device/${this.cfg.serial}/report`; }
  get topicRequest() { return `device/${this.cfg.serial}/request`; }

  start() {
    const { ip, accessCode, mqttPort = 8883 } = this.cfg;
    const client = mqtt.connect(`mqtts://${ip}:${mqttPort}`, {
      username: 'bblp',
      password: accessCode,
      rejectUnauthorized: false, // printers use a self-signed certificate
      maxVersion: 'TLSv1.2',
      reconnectPeriod: 5000,
      connectTimeout: 10_000,
      keepalive: 30,
      clientId: `centauri-anywhere-${Math.random().toString(16).slice(2, 10)}`,
    });
    this.client = client;
    client.on('connect', () => {
      this.connected = true;
      this.log.info?.(`[bambu] connected to ${this.cfg.name} at ${ip}`);
      client.subscribe(this.topicReport, (err) => {
        if (err) this.log.warn?.(`[bambu] subscribe failed: ${err.message}`);
        this.pushAll();
      });
      this.emit('status');
    });
    client.on('message', (_topic, payload) => {
      let msg;
      try { msg = JSON.parse(payload.toString()); } catch { return; }
      this.lastSeen = Date.now();
      for (const part of [msg.print, msg.system]) {
        const seq = part?.sequence_id != null ? String(part.sequence_id) : null;
        if (seq && part.result != null && this.waiting.has(seq)) { const f = this.waiting.get(seq); this.waiting.delete(seq); f(part); }
      }
      if (msg.print) {
        merge(this.report, msg.print);
        this.trackJob();
        this.emit('status');
      }
    });
    const down = () => { if (this.connected) { this.connected = false; this.emit('status'); } };
    client.on('close', down);
    client.on('offline', down);
    client.on('error', (e) => this.log.warn?.(`[bambu] ${this.cfg.name}: ${e.message}`));
    // A full report every few minutes keeps fields the printer only sends on change fresh.
    this.pushTimer = setInterval(() => this.pushAll(), 5 * 60_000);
  }

  stop() {
    clearInterval(this.pushTimer);
    this.client?.end(true);
    this.client = null;
    this.connected = false;
    this.camera.teardown();
  }

  pushAll() { this.publish({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }).catch(() => {}); }

  publish(obj) {
    return new Promise((resolve, reject) => {
      if (!this.client || !this.connected) return reject(Object.assign(new Error('Printer is offline'), { status: 503 }));
      this.client.publish(this.topicRequest, JSON.stringify(obj), { qos: 0 }, (err) => (err ? reject(err) : resolve({ ok: true })));
    });
  }

  status() {
    return normalizeBambu({ report: this.report, connected: this.connected, ip: this.cfg.ip, name: this.cfg.name, model: this.cfg.model || 'Bambu Lab A1', lastSeen: this.lastSeen, serial: this.cfg.serial });
  }

  // Sends a command and waits briefly for the printer's answer. The printer
  // answers { command, sequence_id, result: 'success' | 'fail', reason }.
  // No answer usually means LAN-only/Developer Mode is off and it was ignored.
  async send(section, body, { wait = 4000 } = {}) {
    const seq = String(++this.seq);
    const answer = new Promise((resolve) => {
      const timer = setTimeout(() => { this.waiting.delete(seq); resolve(null); }, wait);
      this.waiting.set(seq, (m) => { clearTimeout(timer); resolve(m); });
    });
    await this.publish({ [section]: { sequence_id: seq, ...body } });
    const m = await answer;
    if (m && String(m.result || '').toLowerCase() === 'fail') {
      throw Object.assign(new Error(`The printer refused "${body.command}"${m.reason ? `: ${m.reason}` : ''}${m.err_code ? ` (code ${m.err_code})` : ''}`), { status: 409 });
    }
    return { ok: true, answered: !!m };
  }

  printCmd(command) { return this.send('print', { command, param: '' }); }
  async pause() { this.userPausedAt = Date.now(); return this.printCmd('pause'); }
  // After a jam, runout or other error the printer only resumes once the
  // error is cleared, the same way Bambu Studio does it: clear the error,
  // close its dialog on the screen, tell the filament system to carry on,
  // then resume.
  async resume() {
    const err = num(this.report.print_error) || 0;
    const hms = hmsCodes(this.report.hms);
    if (err) {
      await this.send('print', { command: 'clean_print_error', subtask_id: String(this.report.subtask_id || ''), print_error: err }, { wait: 2500 }).catch(() => {});
      const hex = (err >>> 0).toString(16).toUpperCase().padStart(8, '0');
      await this.send('system', { command: 'uiop', name: 'print_error', action: 'close', source: 1, type: 'dialog', err: hex }, { wait: 1500 }).catch(() => {});
    }
    if (err || hms.length) {
      await this.send('print', { command: 'ams_control', param: 'resume' }, { wait: 2500 }).catch(() => {});
    }
    const r = await this.printCmd('resume');
    setTimeout(() => this.pushAll(), 1500);
    setTimeout(() => this.pushAll(), 6000);
    if (!r.answered) {
      return { ok: true, note: 'Sent. If nothing happens, check the printer screen: some problems must be confirmed there first, and remote control needs LAN Only mode with Developer Mode on.' };
    }
    return r;
  }
  stopPrint() { return this.printCmd('stop'); }
  async setLight(on) {
    await this.publish({ system: { sequence_id: '0', command: 'ledctrl', led_node: 'chamber_light', led_mode: on ? 'on' : 'off', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 } });
    setTimeout(() => this.pushAll(), 800);
  }

  // What's left in the AMS slots (and the external spool), as far as the
  // printer knows: Bambu spools with RFID report a percentage; others -1.
  trays() {
    const out = [];
    const ams = this.report?.ams;
    for (const unit of ams?.ams || []) {
      for (const t of unit.tray || []) {
        if (!t || t.tray_type == null || t.tray_type === '') continue;
        const slot = Number(unit.id) * 4 + Number(t.id);
        const pct = Number(t.remain);
        const weight = Number(t.tray_weight) || 1000;
        out.push({ slot, type: t.tray_type, color: t.tray_color ? `#${String(t.tray_color).slice(0, 6).toLowerCase()}` : null, remainPct: pct >= 0 ? pct : null, grams: pct >= 0 ? Math.round(weight * pct / 100) : null, active: String(ams.tray_now) === String(slot) });
      }
    }
    const vt = this.report?.vt_tray;
    if (vt && vt.tray_type) {
      const pct = Number(vt.remain);
      out.push({ slot: 254, external: true, type: vt.tray_type, color: vt.tray_color ? `#${String(vt.tray_color).slice(0, 6).toLowerCase()}` : null, remainPct: pct >= 0 ? pct : null, grams: pct >= 0 ? Math.round((Number(vt.tray_weight) || 1000) * pct / 100) : null, active: String(ams?.tray_now) === '254' });
    }
    return out;
  }

  // Bambu printers keep files on their SD card behind FTPS; not exposed here.
  async files() { return []; }
  async startPrint() {
    throw Object.assign(new Error('Reprinting old jobs on Bambu printers is done from Bambu Studio or Handy for now'), { status: 501 });
  }

  // Upload a sliced .gcode.3mf to the SD card over FTPS and start it.
  // Needs LAN Only mode with Developer mode on (or Bambu Studio's LAN printing).
  async sendAndPrint(file, remoteName, { onProgress, onStage, useAms = false, plate = 'Metadata/plate_1.gcode', filaments = 1 } = {}) {
    if (!this.connected) throw Object.assign(new Error('Printer is offline'), { status: 503 });
    if (!['idle', 'complete', 'stopped', 'error'].includes(this.status().state) || this.report.gcode_state === 'PREPARE') {
      throw Object.assign(new Error('The printer is busy. Wait until the current job is finished and the bed is clear.'), { status: 409 });
    }
    const name = remoteName.endsWith('.gcode.3mf') ? remoteName : remoteName.replace(/\.gcode$/i, '') + '.gcode.3mf';
    onStage?.('uploading');
    await (this.uploadFile || uploadBambu)({ ip: this.cfg.ip, accessCode: this.cfg.accessCode, port: this.cfg.ftpPort || 990, file, remoteName: name, onProgress });
    onStage?.('starting');
    await this.publish({
      print: {
        sequence_id: '0', command: 'project_file', param: plate,
        url: `file:///sdcard/${name}`, file: name, md5: '',
        subtask_name: name.replace(/\.gcode\.3mf$/, ''),
        project_id: '0', profile_id: '0', task_id: '0', subtask_id: '0',
        bed_type: 'auto', bed_leveling: true, flow_cali: false, vibration_cali: false, layer_inspect: false, timelapse: false,
        // Filament 1 from AMS slot 1, filament 2 from slot 2, and so on.
        use_ams: !!useAms, ams_mapping: useAms ? Array.from({ length: Math.max(1, Math.min(16, filaments)) }, (_, i) => i) : [],
      },
    });
    setTimeout(() => this.pushAll(), 1500);
    return { ok: true };
  }

  // Bambu printers have no local print history, so the bridge keeps its own.
  loadHistory() {
    if (!this.historyFile || !fs.existsSync(this.historyFile)) return [];
    try { return JSON.parse(fs.readFileSync(this.historyFile, 'utf8')).items || []; } catch { return []; }
  }

  saveHistory() {
    if (!this.historyFile) return;
    fs.writeFileSync(this.historyFile, JSON.stringify({ items: this.jobLog.slice(0, 100) }, null, 2));
  }

  trackJob() {
    const r = this.report;
    const state = r.gcode_state;
    const name = r.subtask_name || (r.gcode_file ? String(r.gcode_file).replace(/^.*\//, '') : null);
    if (['PREPARE', 'RUNNING', 'PAUSE'].includes(state) && name) {
      if (!this.currentJob || this.currentJob.name !== name) {
        const startedAt = num(r.gcode_start_time) ? num(r.gcode_start_time) * 1000 : Date.now();
        this.currentJob = { id: `${this.cfg.id}-${startedAt}`, name, startedAt };
      }
      this.currentJob.layers = num(r.layer_num);
      this.currentJob.totalLayers = num(r.total_layer_num);
      return;
    }
    if (this.currentJob && ['FINISH', 'FAILED', 'IDLE'].includes(state)) {
      const endedAt = Date.now();
      const status = state === 'FINISH' ? 'completed' : state === 'FAILED' ? (num(r.print_error) ? 'failed' : 'stopped') : 'stopped';
      this.jobLog.unshift({
        ...this.currentJob,
        endedAt,
        durationSec: Math.round((endedAt - this.currentJob.startedAt) / 1000),
        status,
        errorReason: num(r.print_error) || 0,
        layers: status === 'completed' ? this.currentJob.totalLayers : this.currentJob.layers,
        thumbnail: null,
      });
      this.currentJob = null;
      this.saveHistory();
    }
  }

  async history() { return this.jobLog.slice(0, 30); }
  allowsImage() { return false; }
}
