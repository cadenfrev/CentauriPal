// Client for the Elegoo SDCP v3 protocol used by the Centauri Carbon.
// The printer speaks JSON over a WebSocket on port 3030 and answers UDP
// discovery ("M99999") on port 3000.
import dgram from 'node:dgram';
import os from 'node:os';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

export const CMD = {
  STATUS: 0,
  ATTRIBUTES: 1,
  START_PRINT: 128,
  PAUSE: 129,
  STOP: 130,
  RESUME: 131,
  LIST_FILES: 258,
  HISTORY: 320,
  HISTORY_DETAIL: 321,
  VIDEO: 386,
  // Centauri Carbon light control (LightStatus.SecondLight).
  CONTROL: 403,
};

// Start-print request for the Centauri Carbon. The firmware needs all six
// fields: a partial request (just Filename and StartLayer) crashes its main
// program and kills the printer until it is restarted. Filename is the bare
// name ("part.gcode"), not the "/local/part.gcode" path the file list returns.
export function startPrintData(filename, { storage = 'local', autoLeveling = true, timelapse = false } = {}) {
  const name = String(filename || '').replace(/^.*\//, '');
  if (!name) throw new Error('No file name to print');
  return {
    Filename: name,
    StartLayer: 0,
    Calibration_switch: autoLeveling ? 1 : 0,
    PrintPlatformType: 0,
    Tlp_Switch: timelapse ? 1 : 0,
    slot_map: [],
    path_prefix: storage === 'usb' ? '/usb' : '/local',
  };
}

// States in which the printer will accept a new job.
export const READY_STATES = ['idle', 'complete', 'stopped'];

// Broadcast on every IPv4 interface and return the first printer that answers.
export function discover({ timeoutMs = 3000 } = {}) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const found = [];
    const finish = () => {
      try { sock.close(); } catch {}
      resolve(found);
    };
    sock.on('message', (msg, rinfo) => {
      try {
        const j = JSON.parse(msg.toString());
        const d = j.Data || {};
        found.push({ ip: d.MainboardIP || rinfo.address, id: d.MainboardID, name: d.Name || d.MachineName, model: d.MachineName, firmware: d.FirmwareVersion });
      } catch {}
    });
    sock.on('error', finish);
    sock.bind(() => {
      sock.setBroadcast(true);
      const targets = new Set(['255.255.255.255']);
      for (const list of Object.values(os.networkInterfaces())) {
        for (const ni of list || []) {
          if (ni.family !== 'IPv4' || ni.internal) continue;
          const ip = ni.address.split('.').map(Number);
          const mask = ni.netmask.split('.').map(Number);
          targets.add(ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.'));
        }
      }
      for (const t of targets) sock.send('M99999', 3000, t);
    });
    setTimeout(finish, timeoutMs);
  });
}

export class SdcpPrinter extends EventEmitter {
  constructor({ ip, log = console }) {
    super();
    this.ip = ip;
    this.log = log;
    this.ws = null;
    this.connected = false;
    this.mainboardId = '';
    this.status = null;
    this.attributes = null;
    this.lastSeen = null;
    this.videoUrl = null;
    this.pending = new Map();
    this.retryMs = 2000;
    this.closed = false;
  }

  start() {
    this.closed = false;
    this.connect();
  }

  stop() {
    this.closed = true;
    clearInterval(this.pingTimer);
    clearInterval(this.pollTimer);
    this.ws?.terminate();
  }

  connect() {
    if (this.closed || !this.ip) return;
    const url = `ws://${this.ip}:3030/websocket`;
    const ws = new WebSocket(url, { handshakeTimeout: 5000 });
    this.ws = ws;

    ws.on('open', () => {
      this.connected = true;
      this.retryMs = 2000;
      this.log.info?.(`[printer] connected to ${url}`);
      this.emit('connection', true);
      this.request(CMD.ATTRIBUTES).catch(() => {});
      this.request(CMD.STATUS).catch(() => {});
      clearInterval(this.pingTimer);
      clearInterval(this.pollTimer);
      // The printer drops idle sockets, so keep it busy with pings and a
      // periodic status refresh in case pushes stop.
      this.pingTimer = setInterval(() => ws.readyState === 1 && ws.send('ping'), 10_000);
      this.pollTimer = setInterval(() => this.request(CMD.STATUS).catch(() => {}), 15_000);
    });

    ws.on('message', (buf) => {
      const text = buf.toString();
      if (text === 'pong') return;
      this.lastSeen = Date.now();
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      this.handle(msg);
    });

    const onDown = (why) => {
      if (this.ws !== ws) return;
      clearInterval(this.pingTimer);
      clearInterval(this.pollTimer);
      if (this.connected) this.log.warn?.(`[printer] disconnected (${why})`);
      this.connected = false;
      this.emit('connection', false);
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error('printer disconnected')); }
      this.pending.clear();
      if (!this.closed) {
        setTimeout(() => this.connect(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 30_000);
      }
    };
    ws.on('close', () => onDown('closed'));
    ws.on('error', (e) => { onDown(e.code || e.message); try { ws.terminate(); } catch {} });
  }

  handle(msg) {
    const topic = msg.Topic || '';
    if (msg.MainboardID) this.mainboardId = msg.MainboardID;

    // Status can be nested in a few places depending on firmware.
    const status = msg.Status || (topic.includes('/status/') ? msg.Data?.Status || msg.Data : null);
    if (status && typeof status === 'object') {
      this.status = mergeDeep(this.status || {}, status);
      this.emit('status');
    }
    const attrs = msg.Attributes || (topic.includes('/attributes/') ? msg.Data?.Attributes || msg.Data : null);
    if (attrs && typeof attrs === 'object') {
      this.attributes = { ...(this.attributes || {}), ...attrs };
      if (attrs.MainboardID) this.mainboardId = attrs.MainboardID;
      this.emit('status');
    }

    if (topic.includes('/response/') || msg.Data?.RequestID) {
      const reqId = msg.Data?.RequestID;
      const inner = msg.Data?.Data || {};
      if (inner.VideoUrl) this.videoUrl = normalizeVideoUrl(inner.VideoUrl, this.ip);
      const p = reqId && this.pending.get(reqId);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(reqId);
        p.resolve(inner);
      }
    }
    if (topic.includes('/error/') || topic.includes('/notice/')) this.emit('notice', msg);
  }

  request(cmd, data = {}, { timeoutMs = 8000 } = {}) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) return reject(new Error('printer not connected'));
      const requestId = crypto.randomBytes(16).toString('hex');
      const msg = {
        Id: crypto.randomUUID(),
        Data: {
          Cmd: cmd,
          Data: data,
          RequestID: requestId,
          MainboardID: this.mainboardId,
          TimeStamp: Math.floor(Date.now() / 1000),
          From: 1,
        },
        Topic: `sdcp/request/${this.mainboardId}`,
      };
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`printer did not answer command ${cmd}`));
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      this.ws.send(JSON.stringify(msg));
    });
  }

  async enableVideo() {
    const res = await this.request(CMD.VIDEO, { Enable: 1 });
    if (res.VideoUrl) this.videoUrl = normalizeVideoUrl(res.VideoUrl, this.ip);
    return res;
  }

  setLight(on) {
    return this.request(CMD.CONTROL, { LightStatus: { SecondLight: on ? 1 : 0, RgbLight: [0, 0, 0] } });
  }
}

function normalizeVideoUrl(u, ip) {
  if (!u) return null;
  if (/^https?:\/\//.test(u)) return u;
  return `http://${u.startsWith(ip) ? u : `${ip}${u.startsWith('/') || u.startsWith(':') ? '' : '/'}${u}`}`;
}

function mergeDeep(target, src) {
  const out = { ...target };
  for (const [k, v] of Object.entries(src)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' ? mergeDeep(target[k], v) : v;
  }
  return out;
}
