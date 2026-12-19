// Direct connection to the Centauri Carbon over home Wi-Fi (SDCP v3 on
// port 3030), used by local mode. Mirrors bridge/src/sdcp.js.
export const CMD = {
  STATUS: 0, ATTRIBUTES: 1, START_PRINT: 128, PAUSE: 129, STOP: 130, RESUME: 131,
  LIST_FILES: 258, HISTORY: 320, HISTORY_DETAIL: 321, VIDEO: 386, CONTROL: 403,
};

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

const rid = () => Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');

function mergeDeep(target: any, src: any): any {
  const out = { ...target };
  for (const [k, v] of Object.entries(src)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' ? mergeDeep(target[k], v) : v;
  }
  return out;
}

// Start-print request for the Centauri Carbon. The firmware needs all six
// fields: a partial request (just Filename and StartLayer) crashes its main
// program and kills the printer until it is restarted. Filename is the bare
// name ("part.gcode"), not the "/local/part.gcode" path the file list returns.
export function startPrintData(filename: string, { storage = 'local', autoLeveling = true, timelapse = false }: { storage?: 'local' | 'usb'; autoLeveling?: boolean; timelapse?: boolean } = {}) {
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

const ACK_TEXT: Record<number, string> = {
  1: 'The printer is busy',
  2: 'The file was not found on the printer',
  3: 'The file failed its checksum',
  4: 'The printer could not read the file',
  5: 'The file format is not supported',
  6: 'The file was sliced for a different printer',
};

export class DirectPrinter {
  ip: string;
  ws: WebSocket | null = null;
  connected = false;
  mainboardId = '';
  status: any = null;
  attributes: any = null;
  lastSeen: number | null = null;
  videoUrl: string | null = null;
  private pending = new Map<string, Pending>();
  private listeners = new Set<() => void>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retryMs = 2000;
  private closed = true;
  private users = 0;

  constructor(ip: string) { this.ip = ip; }

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit() { this.listeners.forEach((f) => f()); }

  // Reference counted so several screens can share one socket.
  acquire() { this.users++; if (this.closed) { this.closed = false; this.connect(); } }
  release() {
    this.users = Math.max(0, this.users - 1);
    if (this.users === 0) this.close();
  }

  reconnectNow() {
    if (this.closed || (this.ws && this.ws.readyState <= 1)) return;
    clearTimeout(this.retry);
    this.retryMs = 2000;
    this.connect();
  }

  private close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.timers.forEach(clearInterval);
    this.timers = [];
    try { this.ws?.close(); } catch {}
    this.ws = null;
    this.connected = false;
  }

  private connect() {
    if (this.closed) return;
    const ws = new WebSocket(`ws://${this.ip}:3030/websocket`);
    this.ws = ws;
    const openTimer = setTimeout(() => { if (ws.readyState !== 1) try { ws.close(); } catch {} }, 6000);

    ws.onopen = () => {
      clearTimeout(openTimer);
      this.connected = true;
      this.retryMs = 2000;
      this.emit();
      this.request(CMD.ATTRIBUTES).catch(() => {});
      this.request(CMD.STATUS).catch(() => {});
      this.timers.forEach(clearInterval);
      this.timers = [
        setInterval(() => ws.readyState === 1 && ws.send('ping'), 10_000),
        setInterval(() => this.request(CMD.STATUS).catch(() => {}), 15_000),
      ];
    };
    ws.onmessage = (ev) => {
      const text = String(ev.data);
      if (text === 'pong') return;
      this.lastSeen = Date.now();
      try { this.handle(JSON.parse(text)); } catch {}
    };
    ws.onclose = () => {
      clearTimeout(openTimer);
      if (this.ws !== ws) return;
      this.timers.forEach(clearInterval);
      this.timers = [];
      const was = this.connected;
      this.connected = false;
      this.pending.forEach((p) => { clearTimeout(p.timer); p.reject(new Error('Printer disconnected')); });
      this.pending.clear();
      if (was) this.emit();
      if (!this.closed) {
        this.retry = setTimeout(() => this.connect(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 30_000);
      }
    };
    ws.onerror = () => {};
  }

  private handle(msg: any) {
    const topic: string = msg.Topic || '';
    if (msg.MainboardID) this.mainboardId = msg.MainboardID;
    const status = msg.Status || (topic.includes('/status/') ? msg.Data?.Status || msg.Data : null);
    if (status && typeof status === 'object') { this.status = mergeDeep(this.status || {}, status); this.emit(); }
    const attrs = msg.Attributes || (topic.includes('/attributes/') ? msg.Data?.Attributes || msg.Data : null);
    if (attrs && typeof attrs === 'object') {
      this.attributes = { ...(this.attributes || {}), ...attrs };
      if (attrs.MainboardID) this.mainboardId = attrs.MainboardID;
      this.emit();
    }
    const reqId = msg.Data?.RequestID;
    if (reqId) {
      const inner = msg.Data?.Data || {};
      if (inner.VideoUrl) this.videoUrl = this.fullVideoUrl(inner.VideoUrl);
      const p = this.pending.get(reqId);
      if (p) { clearTimeout(p.timer); this.pending.delete(reqId); p.resolve(inner); }
    }
  }

  private fullVideoUrl(u: string) {
    if (/^https?:\/\//.test(u)) return u;
    return `http://${u.startsWith(this.ip) ? u : `${this.ip}${u.startsWith('/') || u.startsWith(':') ? '' : '/'}${u}`}`;
  }

  request(cmd: number, data: object = {}, timeoutMs = 8000): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== 1) return reject(new Error('Printer is offline'));
      const requestId = rid();
      const timer = setTimeout(() => { this.pending.delete(requestId); reject(new Error('The printer did not answer')); }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      this.ws.send(JSON.stringify({
        Id: rid(),
        Data: { Cmd: cmd, Data: data, RequestID: requestId, MainboardID: this.mainboardId, TimeStamp: Math.floor(Date.now() / 1000), From: 3 },
        Topic: `sdcp/request/${this.mainboardId}`,
      }));
    });
  }

  async command(cmd: number, data: object = {}) {
    const r = await this.request(cmd, data);
    if (r && r.Ack != null && r.Ack !== 0) throw new Error(ACK_TEXT[r.Ack] ? `${ACK_TEXT[r.Ack]} (code ${r.Ack})` : `The printer refused (code ${r.Ack})`);
    return r;
  }

  async cameraUrl(): Promise<string> {
    if (!this.videoUrl && this.connected) {
      try { await this.request(CMD.VIDEO, { Enable: 1 }); } catch {}
    }
    return this.videoUrl || `http://${this.ip}:3031/video`;
  }
}

// One shared connection per printer address.
const printers = new Map<string, DirectPrinter>();
export function printerFor(ip: string) {
  let p = printers.get(ip);
  if (!p) { p = new DirectPrinter(ip); printers.set(ip, p); }
  return p;
}

export type FoundPrinter = { ip: string; name: string };

// Look for a printer on this phone's /24 Wi-Fi network by trying the SDCP
// port on every address. Phones can't send the UDP discovery broadcast
// without extra native code, and this finds it in a few seconds.
export async function scanSubnet(phoneIp: string, onProgress?: (done: number, total: number) => void): Promise<FoundPrinter[]> {
  const m = phoneIp.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error('Connect your phone to the same Wi-Fi as the printer first.');
  const prefix = `${m[1]}.${m[2]}.${m[3]}.`;
  const targets = Array.from({ length: 254 }, (_, i) => prefix + (i + 1)).filter((ip) => ip !== phoneIp);
  const found: FoundPrinter[] = [];
  let done = 0;

  const probe = async (ip: string) => {
    const hit = await probePrinter(ip, 1800);
    if (hit) found.push(hit);
    done++;
    onProgress?.(done, targets.length);
  };

  const queue = [...targets];
  const workers = Array.from({ length: 40 }, async () => {
    while (queue.length) await probe(queue.shift()!);
  });
  await Promise.all(workers);
  return found;
}

// Checks one address for a printer; resolves with its name, or null.
export function probePrinter(ip: string, timeoutMs = 3000): Promise<FoundPrinter | null> {
  return new Promise((resolve) => {
    let ws: WebSocket | undefined;
    let result: FoundPrinter | null = null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { ws?.close(); } catch {}
      resolve(result);
    };
    const timer = setTimeout(finish, timeoutMs);
    try { ws = new WebSocket(`ws://${ip}:3030/websocket`); } catch { return finish(); }
    ws.onopen = () => {
      // Count it as a printer even if it doesn't tell us its name.
      result = { ip, name: 'Elegoo printer' };
      ws!.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          const a = msg.Attributes || msg.Data?.Attributes;
          if (a?.Name || a?.MachineName) { result = { ip, name: a.Name || a.MachineName }; finish(); }
        } catch {}
      };
      ws!.send(JSON.stringify({ Id: rid(), Data: { Cmd: CMD.ATTRIBUTES, Data: {}, RequestID: rid(), MainboardID: '', TimeStamp: Math.floor(Date.now() / 1000), From: 3 }, Topic: 'sdcp/request/' }));
      setTimeout(finish, 1200);
    };
    ws.onerror = finish;
    ws.onclose = finish;
  });
}
