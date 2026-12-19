import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Busboy from 'busboy';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { SdcpPrinter, CMD, discover } from './sdcp.js';
import { normalize, normalizeHistory } from './status.js';
import { CameraRelay } from './camera.js';
import { ProjectStore } from './store.js';
import { stlBounds } from './stl.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '../public');
const threeDir = path.resolve(here, '../node_modules/three');
const log = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
};

// ---------------------------------------------------------------- printer
let printerIp = config.printerIp;
const printer = new SdcpPrinter({ ip: printerIp, log });
const store = new ProjectStore(config.dataDir);

async function findPrinter() {
  if (printerIp) return printer.start();
  log.info('[printer] PRINTER_IP not set, searching the network...');
  for (;;) {
    const found = await discover();
    if (found.length) {
      printerIp = found[0].ip;
      printer.ip = printerIp;
      log.info(`[printer] found ${found[0].name || 'printer'} at ${printerIp}`);
      return printer.start();
    }
    log.warn('[printer] no printer answered discovery; retrying in 15s (set PRINTER_IP to skip this)');
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

function currentStatus() {
  return normalize({
    status: printer.status,
    attributes: printer.attributes,
    connected: printer.connected,
    printerIp,
    lastSeen: printer.lastSeen,
  });
}

const camera = new CameraRelay({
  log,
  resolveUrl: async () => {
    if (config.cameraUrl) return config.cameraUrl;
    if (!printer.videoUrl && printer.connected) {
      try { await printer.enableVideo(); } catch (e) { log.warn(`[camera] enable video: ${e.message}`); }
    }
    // The Centauri Carbon serves MJPEG on port 3031 at /video.
    return printer.videoUrl || (printerIp ? `http://${printerIp}:3031/video` : null);
  },
});

// ---------------------------------------------------------------- auth
const failures = new Map(); // ip -> { count, until }

function clientIp(req) {
  return (req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '').toString();
}

function tokenFrom(req, url) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  return url.searchParams.get('token') || '';
}

function authorized(req, url) {
  const ip = clientIp(req);
  const f = failures.get(ip);
  if (f && f.until > Date.now()) return 'locked';
  const given = Buffer.from(tokenFrom(req, url));
  const want = Buffer.from(config.token);
  const ok = given.length === want.length && crypto.timingSafeEqual(given, want);
  if (ok) { failures.delete(ip); return 'ok'; }
  const n = (f?.count || 0) + 1;
  failures.set(ip, { count: n, until: n >= 10 ? Date.now() + 10 * 60_000 : 0 });
  return 'denied';
}

// ---------------------------------------------------------------- helpers
function send(res, code, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(code, {
    'Content-Type': isJson ? 'application/json' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...cors,
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
};

async function readJson(req, max = 1_000_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw Object.assign(new Error('invalid JSON'), { status: 400 }); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json', '.map': 'application/json' };

function serveFile(res, file, cache = 'no-cache') {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache, ...cors });
    fs.createReadStream(file).pipe(res);
  });
}

function safeJoin(root, rel) {
  const p = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  return p.startsWith(root + path.sep) || p === root ? p : null;
}

async function printerCmd(cmd, data) {
  if (!printer.connected) throw Object.assign(new Error('Printer is offline'), { status: 503 });
  const r = await printer.request(cmd, data);
  if (r && r.Ack != null && r.Ack !== 0) throw Object.assign(new Error(`Printer refused the command (code ${r.Ack})`), { status: 409 });
  return r;
}

// ---------------------------------------------------------------- routes
async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const [a, b, c, d] = parts;
  const m = req.method;

  if (a === 'status' && m === 'GET') return send(res, 200, currentStatus());

  if (a === 'print' && m === 'POST') {
    if (b === 'pause') return send(res, 200, await printerCmd(CMD.PAUSE, {}));
    if (b === 'resume') return send(res, 200, await printerCmd(CMD.RESUME, {}));
    if (b === 'stop') return send(res, 200, await printerCmd(CMD.STOP, {}));
    if (b === 'start') {
      const { filename } = await readJson(req);
      if (!filename) return send(res, 400, { error: 'filename is required' });
      return send(res, 200, await printerCmd(CMD.START_PRINT, { Filename: filename, StartLayer: 0 }));
    }
  }

  if (a === 'light' && m === 'POST') {
    const { on } = await readJson(req);
    if (!printer.connected) return send(res, 503, { error: 'Printer is offline' });
    await printer.setLight(!!on);
    printer.request(CMD.STATUS).catch(() => {});
    return send(res, 200, { ok: true });
  }

  if (a === 'files' && m === 'GET') {
    const r = await printerCmd(CMD.LIST_FILES, { Url: url.searchParams.get('path') || '/local/' });
    return send(res, 200, { files: r.FileList || [] });
  }

  if (a === 'history' && !b && m === 'GET') {
    const ids = (await printerCmd(CMD.HISTORY, {})).HistoryData || [];
    if (!ids.length) return send(res, 200, { items: [] });
    const detail = await printerCmd(CMD.HISTORY_DETAIL, { Id: ids.slice(-30) });
    const items = (detail.HistoryDetailList || [])
      .map((t) => normalizeHistory(t, (u) => `/api/history/thumb?url=${encodeURIComponent(u)}`))
      .sort((x, y) => (y.endedAt || y.startedAt || 0) - (x.endedAt || x.startedAt || 0));
    return send(res, 200, { items });
  }

  // Thumbnails live on the printer; only ever fetch from the printer itself.
  if (a === 'history' && b === 'thumb' && m === 'GET') {
    let target;
    try { target = new URL(url.searchParams.get('url') || ''); } catch { return send(res, 400, 'bad url'); }
    if (target.protocol !== 'http:' || target.hostname !== printerIp) return send(res, 400, 'not a printer image');
    return new Promise((resolve) => {
      const up = http.get(target, { timeout: 8000 }, (r) => {
        if (r.statusCode !== 200) { r.resume(); send(res, 404, 'not found'); return resolve(); }
        res.writeHead(200, { 'Content-Type': r.headers['content-type'] || 'image/png', 'Cache-Control': 'private, max-age=86400', ...cors });
        r.pipe(res);
        r.on('end', resolve);
      });
      up.on('timeout', () => up.destroy(new Error('timeout')));
      up.on('error', () => { if (!res.headersSent) send(res, 502, 'printer image unavailable'); resolve(); });
    });
  }

  if (a === 'camera') {
    if (b === 'snapshot') {
      const frame = await camera.snapshot();
      return send(res, 200, frame, { 'Content-Type': 'image/jpeg' });
    }
    if (b === 'stream') return camera.stream(req, res);
  }

  if (a === 'projects') {
    if (!b && m === 'GET') return send(res, 200, { projects: store.list() });
    if (!b && m === 'POST') return send(res, 201, store.create(await readJson(req)));
    const p = b && store.get(b);
    if (!p) return send(res, 404, { error: 'project not found' });
    if (!c && m === 'GET') return send(res, 200, p);
    if (!c && m === 'PATCH') return send(res, 200, store.update(b, await readJson(req)));
    if (!c && m === 'DELETE') { store.remove(b); return send(res, 200, { ok: true }); }
    if (c === 'models' && !d && m === 'POST') return uploadModel(req, res, p);
    if (c === 'models' && d && m === 'PATCH') {
      const model = store.updateModel(b, d, await readJson(req));
      return model ? send(res, 200, { model, project: store.get(b) }) : send(res, 404, { error: 'model not found' });
    }
    if (c === 'models' && d && m === 'DELETE') return send(res, store.removeModel(b, d) ? 200 : 404, { ok: true });
    if (c === 'prints' && m === 'POST') {
      const s = currentStatus();
      const body = await readJson(req);
      return send(res, 200, store.logPrint(b, { filename: body.filename || s.job.filename || 'Unknown file', state: s.stateLabel, progress: s.job.progress }));
    }
  }

  if (a === 'models' && b && !c && m === 'GET') {
    const found = store.findModel(b);
    return found ? send(res, 200, { model: found.model, projectId: found.project.id }) : send(res, 404, { error: 'model not found' });
  }

  if (a === 'models' && b && c === 'file' && m === 'GET') {
    const found = store.findModel(b);
    if (!found) return send(res, 404, 'not found');
    return serveFile(res, store.modelPath(b), 'private, max-age=86400');
  }

  return send(res, 404, { error: 'not found' });
}

function uploadModel(req, res, project) {
  let bb;
  try { bb = Busboy({ headers: req.headers, limits: { files: 10, fileSize: config.maxUploadMb * 1024 * 1024 } }); } catch {
    return send(res, 400, { error: 'expected multipart/form-data' });
  }
  const jobs = [];
  let tooBig = false;
  bb.on('file', (_field, stream, info) => {
    const name = path.basename(info.filename || 'model.stl');
    if (!/\.stl$/i.test(name)) { stream.resume(); return; }
    const id = crypto.randomUUID();
    const dest = store.modelPath(id);
    let size = 0;
    jobs.push(new Promise((resolve, reject) => {
      const out = fs.createWriteStream(dest);
      stream.on('data', (c) => { size += c.length; });
      stream.on('limit', () => { tooBig = true; });
      stream.pipe(out);
      out.on('finish', () => {
        if (tooBig) { fs.rmSync(dest, { force: true }); return resolve(null); }
        let dims = null;
        try { dims = stlBounds(dest); } catch {}
        resolve(store.addModel(project.id, { id, name, size, dims }));
      });
      out.on('error', reject);
    }));
  });
  bb.on('close', async () => {
    try {
      const models = (await Promise.all(jobs)).filter(Boolean);
      if (tooBig) return send(res, 413, { error: `STL files must be under ${config.maxUploadMb} MB` });
      if (!models.length) return send(res, 400, { error: 'No .stl file found in the upload' });
      send(res, 201, { models, project: store.get(project.id) });
    } catch (e) { send(res, 500, { error: e.message }); }
  });
  bb.on('error', (e) => send(res, 400, { error: e.message }));
  req.pipe(bb);
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://bridge');
  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    if (url.pathname === '/api/health') {
      return send(res, 200, { ok: true, app: 'centauri-anywhere-bridge', version: '1.0.0', printerConnected: printer.connected });
    }

    // Pages loaded inside the app (camera, 3D viewer) and three.js itself.
    if (url.pathname === '/viewer' || url.pathname === '/camera') {
      const auth = authorized(req, url);
      if (auth !== 'ok') return send(res, auth === 'locked' ? 429 : 401, 'Unauthorized');
      return serveFile(res, path.join(publicDir, url.pathname.slice(1) + '.html'));
    }
    if (url.pathname.startsWith('/vendor/three/')) {
      const f = safeJoin(threeDir, url.pathname.slice('/vendor/three/'.length));
      return f ? serveFile(res, f, 'public, max-age=604800') : send(res, 404, 'not found');
    }

    if (url.pathname.startsWith('/api/')) {
      const auth = authorized(req, url);
      if (auth !== 'ok') return send(res, auth === 'locked' ? 429 : 401, { error: auth === 'locked' ? 'Too many wrong tokens, try again in 10 minutes' : 'Unauthorized' });
      return await handleApi(req, res, url);
    }

    // Web version of the app (built with `npm run build:web` in /app).
    if (fs.existsSync(config.appDir)) {
      const f = safeJoin(config.appDir, decodeURIComponent(url.pathname));
      if (f && fs.existsSync(f) && fs.statSync(f).isFile()) return serveFile(res, f, url.pathname.includes('/_expo/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      return serveFile(res, path.join(config.appDir, 'index.html'));
    }
    return send(res, 200, 'Centauri Anywhere bridge is running. Open the app and connect to this address.');
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.message });
    else res.end();
  }
});

// Live status over WebSocket: /api/live?token=...
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://bridge');
  if (url.pathname !== '/api/live' || authorized(req, url) !== 'ok') {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    return socket.destroy();
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.send(JSON.stringify({ type: 'status', data: currentStatus() }));
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
  });
});

let pushTimer = null;
function broadcast() {
  // Coalesce bursts of printer messages into at most two pushes a second.
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const msg = JSON.stringify({ type: 'status', data: currentStatus() });
    for (const ws of wss.clients) if (ws.readyState === 1) ws.send(msg);
  }, 500);
}
printer.on('status', broadcast);
printer.on('connection', broadcast);
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25_000);

server.listen(config.port, config.host, () => {
  log.info(`Centauri Anywhere bridge listening on http://${config.host}:${config.port}`);
  log.info(`Access token: ${config.token}`);
  log.info(`Data folder: ${config.dataDir}`);
  findPrinter();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { printer.stop(); camera.teardown(); server.close(); process.exit(0); });
