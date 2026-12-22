// Talking to a Bambu Lab printer straight from the phone on home Wi-Fi:
// MQTT over TLS on port 8883 for status and commands, and the camera socket
// on port 6000. Ported from the bridge's driver; sockets are passed in so
// this file runs the same in the app and in tests.
// @ts-nocheck
import { Buffer } from 'buffer';
import { MiniMqtt, ByteSocket } from './mqtt';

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
export function merge(into, from) {
  for (const [k, v] of Object.entries(from || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) into[k] = merge(into[k] && typeof into[k] === 'object' ? into[k] : {}, v);
    else into[k] = v;
  }
  return into;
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
      problems: (() => {
        const out: { code: string | null; text: string; url: string | null }[] = [];
        const e = Number(p.print_error) || 0;
        if (e) { const h = (e >>> 0).toString(16).toUpperCase().padStart(8, '0'); out.push({ code: `${h.slice(0, 4)}_${h.slice(4)}`, text: `The printer reported error ${h.slice(0, 4)}_${h.slice(4)}. Check its screen.`, url: null }); }
        else if (p.gcode_state === 'PAUSE' && Number(p.stg_cur) === 6) out.push({ code: null, text: 'Paused: the filament ran out.', url: null });
        return out;
      })(),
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


export type SocketFactory = (host: string, port: number, onConnect: () => void) => ByteSocket;

const CODE_RE = /^[\w-]{4,40}$/;

// One printer: keeps the merged report, sends commands, and logs finished
// jobs (Bambu printers keep no history of their own).
export class BambuDirect {
  report: any = {};
  connected = false;
  lastSeen: number | null = null;
  error: string | null = null;
  private mqtt: MiniMqtt | null = null;
  private listeners = new Set<() => void>();
  private retry = 0;
  private retryTimer: any;
  private pushTimer: any;
  private stopped = true;
  private holders = 0;
  currentJob: any = null;
  jobLog: any[] = [];

  constructor(public cfg: { id: string; ip: string; serial: string; accessCode: string; name: string; model?: string }, private connect: SocketFactory, private saveLog?: (items: any[]) => void) {}

  get topicReport() { return `device/${this.cfg.serial}/report`; }
  get topicRequest() { return `device/${this.cfg.serial}/request`; }

  onChange(fn: () => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { this.listeners.forEach((f) => { try { f(); } catch {} }); }

  acquire() { this.holders++; if (this.stopped) this.start(); }
  release() { this.holders = Math.max(0, this.holders - 1); if (!this.holders) setTimeout(() => { if (!this.holders) this.stop(); }, 15_000); }

  start() {
    this.stopped = false;
    clearTimeout(this.retryTimer);
    if (!CODE_RE.test(this.cfg.accessCode || '')) { this.error = 'Add the access code in the printer settings'; this.emit(); return; }
    let mq: MiniMqtt;
    const sock = this.connect(this.cfg.ip, 8883, () => mq.start());
    mq = new MiniMqtt(sock, { clientId: `ca-phone-${Math.random().toString(16).slice(2, 10)}`, username: 'bblp', password: this.cfg.accessCode, keepalive: 30 }, {
      onConnect: () => {
        this.connected = true; this.retry = 0; this.error = null;
        mq.subscribe(this.topicReport);
        this.pushAll();
        this.emit();
      },
      onMessage: (_t, payload) => {
        let msg; try { msg = JSON.parse(payload.toString('utf8')); } catch { return; }
        this.lastSeen = Date.now();
        if (msg.print) { merge(this.report, msg.print); this.trackJob(); this.emit(); }
      },
      onClose: (reason) => {
        const was = this.connected;
        this.connected = false;
        if (/access code/i.test(reason)) this.error = reason;
        if (this.mqtt === mq) this.mqtt = null;
        if (was || this.error) this.emit();
        if (!this.stopped) this.retryTimer = setTimeout(() => this.start(), Math.min(30_000, 2000 * 2 ** this.retry++));
      },
    });
    this.mqtt = mq;
    clearInterval(this.pushTimer);
    this.pushTimer = setInterval(() => this.pushAll(), 5 * 60_000);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pushTimer);
    this.mqtt?.close('Stopped');
    this.mqtt = null;
    this.connected = false;
  }

  reconnectNow() { if (!this.connected) { this.retry = 0; this.mqtt?.close('Reconnect'); this.start(); } }

  publish(obj: any) {
    if (!this.mqtt || !this.connected) throw Object.assign(new Error('The printer is not connected'), { status: 503 });
    this.mqtt.publish(this.topicRequest, JSON.stringify(obj));
  }
  pushAll() { try { this.publish({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }); } catch {} }

  // Waits briefly for a connection so a tap right after opening still works.
  async ready() {
    for (let i = 0; i < 20 && !this.connected; i++) await new Promise((r) => setTimeout(r, 250));
  }
  async printCmd(command: string) { await this.ready(); this.publish({ print: { sequence_id: '0', command, param: '' } }); return { ok: true }; }
  // After a jam or runout the printer resumes only once the error is
  // cleared, the way Bambu Studio does it.
  async resume() {
    await this.ready();
    const err = Number(this.report.print_error) || 0;
    const hms = Array.isArray(this.report.hms) && this.report.hms.length > 0;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    if (err) {
      this.publish({ print: { sequence_id: '0', command: 'clean_print_error', subtask_id: String(this.report.subtask_id || ''), print_error: err } });
      const hex = (err >>> 0).toString(16).toUpperCase().padStart(8, '0');
      this.publish({ system: { sequence_id: '0', command: 'uiop', name: 'print_error', action: 'close', source: 1, type: 'dialog', err: hex } });
      await wait(600);
    }
    if (err || hms) { this.publish({ print: { sequence_id: '0', command: 'ams_control', param: 'resume' } }); await wait(600); }
    this.publish({ print: { sequence_id: '0', command: 'resume', param: '' } });
    setTimeout(() => this.pushAll(), 1500);
    return { ok: true };
  }
  async setLight(on: boolean) {
    await this.ready();
    this.publish({ system: { sequence_id: '0', command: 'ledctrl', led_node: 'chamber_light', led_mode: on ? 'on' : 'off', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 } });
    setTimeout(() => this.pushAll(), 800);
    return { ok: true };
  }

  status() {
    const s = normalizeBambu({ report: this.report, connected: this.connected, ip: this.cfg.ip, name: this.cfg.name, model: this.cfg.model || 'Bambu Lab A1', lastSeen: this.lastSeen, serial: this.cfg.serial });
    return s;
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
      this.jobLog.unshift({ ...this.currentJob, endedAt, durationSec: Math.round((endedAt - this.currentJob.startedAt) / 1000), status, errorReason: num(r.print_error) || 0, layers: status === 'completed' ? this.currentJob.totalLayers : this.currentJob.layers, thumbnail: null });
      this.jobLog = this.jobLog.slice(0, 100);
      this.currentJob = null;
      this.saveLog?.(this.jobLog);
    }
  }
}

// Camera: an 80-byte login, then each frame is a 16-byte header (first 4
// bytes: JPEG size, little-endian) followed by the JPEG.
export function cameraAuth(accessCode: string) {
  const auth = Buffer.alloc(80);
  auth.writeUInt32LE(0x40, 0);
  auth.writeUInt32LE(0x3000, 4);
  auth.write('bblp', 16, 'ascii');
  auth.write(accessCode, 48, 'ascii');
  return auth;
}

export class FrameReader {
  private buf = Buffer.alloc(0);
  push(chunk: Buffer, onFrame: (jpeg: Buffer) => void) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.buf.length >= 16) {
      const size = this.buf.readUInt32LE(0);
      if (size <= 0 || size > 8 * 1024 * 1024) { this.buf = Buffer.alloc(0); return; }
      if (this.buf.length < 16 + size) return;
      const frame = this.buf.subarray(16, 16 + size);
      this.buf = this.buf.subarray(16 + size);
      if (frame[0] === 0xff && frame[1] === 0xd8) onFrame(Buffer.from(frame));
    }
  }
}
