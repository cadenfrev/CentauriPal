// Shares one camera connection per printer among every viewer.
// Printers allow only a few camera clients, so the bridge opens a single
// upstream feed, fans JPEG frames out to all phones as MJPEG, and closes the
// feed when nobody is watching. Where frames come from is up to the
// printer's driver (an MJPEG URL for Elegoo, a TLS frame socket for Bambu).
import http from 'node:http';

const BOUNDARY = 'centauriframe';
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

// Pulls complete JPEGs out of any byte stream (multipart MJPEG, etc).
export function jpegSplitter(onFrame) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      const start = buf.indexOf(SOI);
      if (start < 0) { buf = Buffer.alloc(0); break; }
      const end = buf.indexOf(EOI, start + 2);
      if (end < 0) { if (start > 0) buf = buf.subarray(start); break; }
      onFrame(Buffer.from(buf.subarray(start, end + 2)));
      buf = buf.subarray(end + 2);
    }
    if (buf.length > 8 * 1024 * 1024) buf = Buffer.alloc(0);
  };
}

// Frame source for a plain MJPEG URL. Returns a function that closes it.
export function mjpegSource(url, { onFrame, onEnd, log = console }) {
  const split = jpegSplitter(onFrame);
  const req = http.get(url, { timeout: 10_000 }, (res) => {
    if (res.statusCode !== 200) {
      log.warn?.(`[camera] upstream HTTP ${res.statusCode}`);
      res.resume();
      return onEnd();
    }
    res.on('data', split);
    res.on('end', onEnd);
    res.on('error', onEnd);
  });
  req.on('timeout', () => req.destroy(new Error('camera timeout')));
  req.on('error', (e) => { log.warn?.(`[camera] ${e.message}`); onEnd(); });
  return () => { try { req.destroy(); } catch {} };
}

export class CameraRelay {
  // open({ onFrame, onEnd }) => Promise<close function>
  constructor({ open, log = console }) {
    this.open = open;
    this.log = log;
    this.clients = new Set();
    this.waiters = new Set();
    this.lastFrame = null;
    this.lastFrameAt = 0;
    this.close = null;
    this.opening = null;
    this.idleTimer = null;
  }

  get active() { return !!this.close; }

  async ensureUpstream() {
    clearTimeout(this.idleTimer);
    if (this.close) return;
    if (!this.opening) {
      this.opening = (async () => {
        const close = await this.open({ onFrame: (f) => this.pushFrame(f), onEnd: () => this.teardown() });
        this.close = close;
      })().finally(() => { this.opening = null; });
    }
    await this.opening;
  }

  teardown() {
    const close = this.close;
    this.close = null;
    try { close?.(); } catch {}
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
    for (const res of this.clients) {
      // Skip a frame for slow (cellular) clients instead of buffering.
      if (res.writableLength > 512 * 1024) continue;
      this.writeFrame(res, frame);
    }
  }

  writeFrame(res, frame) {
    res.write(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
    res.write(frame);
    res.write('\r\n');
  }

  scheduleIdle() {
    clearTimeout(this.idleTimer);
    if (this.clients.size === 0 && this.waiters.size === 0) {
      this.idleTimer = setTimeout(() => { if (this.clients.size === 0) this.teardown(); }, 15_000);
    }
  }

  async stream(req, res, headers = {}) {
    await this.ensureUpstream();
    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Connection: 'close',
      ...headers,
    });
    this.clients.add(res);
    if (this.lastFrame && Date.now() - this.lastFrameAt < 5000) this.writeFrame(res, this.lastFrame);
    req.on('close', () => { this.clients.delete(res); this.scheduleIdle(); });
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
