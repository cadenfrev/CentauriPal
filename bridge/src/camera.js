// Shares one MJPEG connection to the printer camera among every viewer.
// The printer only allows a few camera clients, so we open a single upstream
// stream and fan frames out to all phones, and close it when nobody watches.
import http from 'node:http';

const BOUNDARY = 'centauriframe';
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

export class CameraRelay {
  constructor({ resolveUrl, log = console }) {
    this.resolveUrl = resolveUrl; // async () => url
    this.log = log;
    this.clients = new Set();
    this.waiters = new Set();
    this.lastFrame = null;
    this.lastFrameAt = 0;
    this.req = null;
    this.idleTimer = null;
  }

  get active() { return !!this.req; }

  async ensureUpstream() {
    clearTimeout(this.idleTimer);
    if (this.req) return;
    const url = await this.resolveUrl();
    if (!url) throw new Error('camera URL unknown');
    if (this.req) return;
    this.log.info?.(`[camera] opening ${url}`);
    let buf = Buffer.alloc(0);
    const req = http.get(url, { timeout: 10_000 }, (res) => {
      if (res.statusCode !== 200) {
        this.log.warn?.(`[camera] upstream HTTP ${res.statusCode}`);
        res.resume();
        this.teardown();
        return;
      }
      res.on('data', (chunk) => {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        // Pull every complete JPEG out of the byte stream; this works no
        // matter which multipart boundary the printer uses.
        for (;;) {
          const start = buf.indexOf(SOI);
          if (start < 0) { buf = Buffer.alloc(0); break; }
          const end = buf.indexOf(EOI, start + 2);
          if (end < 0) { if (start > 0) buf = buf.subarray(start); break; }
          this.pushFrame(Buffer.from(buf.subarray(start, end + 2)));
          buf = buf.subarray(end + 2);
        }
        if (buf.length > 8 * 1024 * 1024) buf = Buffer.alloc(0);
      });
      res.on('end', () => this.teardown());
      res.on('error', () => this.teardown());
    });
    req.on('timeout', () => req.destroy(new Error('camera timeout')));
    req.on('error', (e) => { this.log.warn?.(`[camera] ${e.message}`); this.teardown(); });
    this.req = req;
  }

  teardown() {
    const req = this.req;
    this.req = null;
    try { req?.destroy(); } catch {}
    for (const w of this.waiters) w.reject(new Error('camera stream ended'));
    this.waiters.clear();
    for (const res of this.clients) { try { res.end(); } catch {} }
    this.clients.clear();
  }

  pushFrame(frame) {
    this.lastFrame = frame;
    this.lastFrameAt = Date.now();
    for (const w of this.waiters) w.resolve(frame);
    this.waiters.clear();
    const head = `--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`;
    for (const res of this.clients) {
      // Skip a frame for slow (cellular) clients instead of buffering.
      if (res.writableLength > 512 * 1024) continue;
      res.write(head);
      res.write(frame);
      res.write('\r\n');
    }
  }

  scheduleIdle() {
    clearTimeout(this.idleTimer);
    if (this.clients.size === 0 && this.waiters.size === 0) {
      this.idleTimer = setTimeout(() => { if (this.clients.size === 0) this.teardown(); }, 15_000);
    }
  }

  async stream(req, res) {
    await this.ensureUpstream();
    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Connection: 'close',
    });
    this.clients.add(res);
    if (this.lastFrame && Date.now() - this.lastFrameAt < 5000) this.pushFrameTo(res, this.lastFrame);
    req.on('close', () => { this.clients.delete(res); this.scheduleIdle(); });
  }

  pushFrameTo(res, frame) {
    res.write(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
    res.write(frame);
    res.write('\r\n');
  }

  async snapshot() {
    if (this.lastFrame && Date.now() - this.lastFrameAt < 2000) return this.lastFrame;
    await this.ensureUpstream();
    const frame = await new Promise((resolve, reject) => {
      const w = { resolve, reject };
      this.waiters.add(w);
      setTimeout(() => { if (this.waiters.delete(w)) reject(new Error('no camera frame within 8s')); }, 8000);
    });
    this.scheduleIdle();
    return frame;
  }
}
