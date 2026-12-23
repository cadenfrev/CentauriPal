import http from 'node:http';
import fs from 'node:fs';
import { pipeline } from 'node:stream';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Busboy from 'busboy';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { discover } from './sdcp.js';
import { DEFAULT_SETTINGS, ProjectStore } from './store.js';
import { stlBounds, writeTrianglesStl, readTriangles } from './stl.js';
import { projectParts, suggestSchedule, meshVolume, localDay } from './schedule.js';
import { readThreeMf, gcodePrinter, sameMachine } from './threemfRead.js';
import { License } from './license.js';
import { PrinterRegistry, publicPrinter, discoverAll, BRANDS } from './printers.js';
import { fetchPreview } from './links.js';
import { FilamentStore } from './filament.js';
import { checkFilament } from './filamentCheck.js';
import { PrintQueue } from './queue.js';
import { ShareLinks, publicStatus } from './share.js';
import { Updater, busyReason } from './updater.js';
import { PROBLEMS, suggestFixes, problemFromAlert, mergePatches } from './fixes.js';
import { orcaHome, Slicer, thinPreview } from './slicer.js';
import { ADVANCED } from './advanced.js';
import { Watcher } from './watch.js';
import QRCode from 'qrcode';
import { OrcaInstaller } from './orcaInstall.js';
import { Pairing, isLocalRequest, lanUrls, tailscaleState, enableFunnel, startTailscaleLogin } from './pairing.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '../public');
const threeDir = path.resolve(here, '../node_modules/three');
const log = {
  info: (...a) => console.log(new Date().toISOString(), ...a),
  warn: (...a) => console.warn(new Date().toISOString(), ...a),
};

// ---------------------------------------------------------------- printers
const registry = new PrinterRegistry({ dataDir: config.dataDir, log });
const store = new ProjectStore(config.dataDir);
const filament = new FilamentStore(config.dataDir);
const queue = new PrintQueue(config.dataDir);
const shares = new ShareLinks(config.dataDir);
const VERSION = '2.7.0';
// An installed copy lives in %LOCALAPPDATA%\CentauriAnywhere with its own node.
const installDir = /[\\/]CentauriAnywhere[\\/]node[\\/]node\.exe$/i.test(process.execPath) ? path.dirname(path.dirname(process.execPath)) : null;
const updater = new Updater({ dataDir: config.dataDir, version: VERSION, log, installDir, isBusy: () => busyReason({ registry, slicer, queue }) });
if (!process.env.NO_AUTO_UPDATE) updater.start();
const slicer = new Slicer({ dataDir: config.dataDir });
const license = new License({ dataDir: config.dataDir, store, stlBounds });
const orcaInstaller = new OrcaInstaller({ home: orcaHome(config.dataDir), log, onDone: () => slicer.refresh() });
const pairing = new Pairing({ token: config.token, port: config.port, log });
const watcher = new Watcher({ dataDir: config.dataDir, registry, log });
watcher.sliceFor = (printerId) => sliceFor(printerId);
watcher.queueNext = (printerId) => queue.next(printerId);
// The next scheduled part for a printer, within the next day and a half.
// Telling the person about it here counts as its reminder.
const timeOf = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
watcher.scheduleNext = (printerId) => {
  const soon = Date.now() + 36 * 3_600_000;
  const plan = filament.book.plans
    .filter((x) => x.printerId === printerId && x.status === 'planned' && x.start && Date.parse(x.start) < soon && Date.parse(x.start) > Date.now() - 12 * 3_600_000)
    .sort((a, b) => a.start.localeCompare(b.start))[0];
  if (!plan) return null;
  plan.notifiedAt = new Date().toISOString();
  filament.save();
  return { title: plan.title, when: Date.parse(plan.start) > Date.now() + 10 * 60_000 ? timeOf(plan.start) : null };
};
// When a scheduled part's start time comes and its printer is free, tell the
// phones it's ready to start. A printer still busy gets its reminder in the
// "finished" alert instead.
function remindScheduled() {
  const now = Date.now();
  let changed = false;
  for (const plan of filament.book.plans) {
    if (plan.status !== 'planned' || !plan.start || plan.notifiedAt || !plan.printerId) continue;
    const at = Date.parse(plan.start);
    if (at > now + 2 * 60_000 || at < now - 12 * 3_600_000) continue;
    const printer = registry.get(plan.printerId);
    if (!printer) continue;
    const state = registry.status(printer.id)?.state;
    if (!['idle', 'complete', 'stopped'].includes(state)) continue;
    plan.notifiedAt = new Date().toISOString();
    changed = true;
    const queued = queue.next(printer.id);
    const first = queued && plan.sliceId && queued.sliceId === plan.sliceId;
    watcher.raise(printer, {
      kind: 'next',
      title: `Next part ready for ${printer.name}`,
      message: `${plan.title} is up next on your schedule. ${first ? 'It\'s first in the print queue: clear the plate, then tap Start next in Spoolink.' : 'Clear the plate, then start it in Spoolink.'}`,
      priority: 3, tags: 'calendar',
    }).catch(() => {});
  }
  if (changed) filament.save();
}
setInterval(remindScheduled, 60_000).unref?.();
if (slicer.orca) log.info?.(`[slicer] using OrcaSlicer at ${slicer.orca.bin}`); else log.info?.('[slicer] OrcaSlicer not found; slicing is off');

// First start: use PRINTER_IP, or look for an Elegoo printer on the network.
// More printers (including Bambu Lab) are added from the app.
async function firstRun() {
  registry.startAll();
  if (registry.list.length) return;
  if (config.printerIp) {
    registry.add({ brand: 'elegoo', ip: config.printerIp, cameraUrl: config.cameraUrl, name: 'Centauri Carbon' });
    return;
  }
  log.info('[printer] no printers saved yet, searching the network (or add one in the app)...');
  while (!registry.list.length) {
    const found = await discover().catch(() => []);
    if (registry.list.length) return;
    if (found.length) {
      log.info(`[printer] found ${found[0].name || 'printer'} at ${found[0].ip}`);
      registry.add({ brand: 'elegoo', ip: found[0].ip, name: found[0].name || 'Centauri Carbon' });
      return;
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

function printerOr404(id) {
  const p = registry.get(id);
  const d = registry.driver(id);
  if (!p || !d) throw Object.assign(new Error('printer not found'), { status: 404 });
  return { p, d };
}

function printerSummary(p) {
  return { ...publicPrinter(p), status: registry.status(p.id) };
}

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

async function readBody(req, max) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error('body too large'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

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
    // pipeline closes the file even if the phone stops the download midway,
    // so it never stays open (Windows won't replace an open file).
    pipeline(fs.createReadStream(file), res, () => {});
  });
}

function safeJoin(root, rel) {
  const p = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  return p.startsWith(root + path.sep) || p === root ? p : null;
}

// ---------------------------------------------------------------- routes
async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const [a, b, c, d] = parts;
  const m = req.method;

  // Addresses of this computer, so a web app opened on the home address can
  // offer its away-from-home (Tailscale Funnel) address.
  if (a === 'connection' && m === 'GET') {
    const ts = await tailscaleState(config.port).catch(() => ({}));
    return send(res, 200, { lan: lanUrls(config.port), public: ts.url || null, tailscale: { installed: !!ts.installed, funnel: !!ts.url } });
  }

  // Older apps talk to a single printer: map those routes to the first one.
  if (['status', 'print', 'light', 'files', 'history', 'camera'].includes(a)) {
    const first = registry.first();
    if (!first) return send(res, 503, { error: 'No printer added yet' });
    return printerRoute(req, res, url, first.id, parts);
  }

  if (a === 'printers') {
    if (!b && m === 'GET') return send(res, 200, { printers: registry.list.map(printerSummary), brands: BRANDS });
    if (!b && m === 'POST') return send(res, 201, printerSummary(registry.add(await readJson(req))));
    if (b === 'discover' && m === 'GET') {
      const known = new Set(registry.list.map((p) => p.ip));
      return send(res, 200, { found: (await discoverAll()).map((f) => ({ ...f, added: known.has(f.ip) })) });
    }
    if (b === 'order' && m === 'POST') {
      const { ids } = await readJson(req);
      if (Array.isArray(ids)) ids.forEach((id, i) => registry.move(id, i));
      return send(res, 200, { printers: registry.list.map(printerSummary) });
    }
    const p = b && registry.get(b);
    if (!p) return send(res, 404, { error: 'printer not found' });
    if (!c && m === 'GET') return send(res, 200, printerSummary(p));
    if (!c && m === 'PATCH') return send(res, 200, printerSummary(registry.update(b, await readJson(req))));
    if (!c && m === 'DELETE') { registry.remove(b); return send(res, 200, { ok: true }); }
    return printerRoute(req, res, url, b, parts.slice(2));
  }

  // Spools, filament use and the print calendar. Every change answers with
  // the whole picture so the app can redraw in one go.
  const snap = () => send(res, 200, filament.book.snapshot());
  if (a === 'filament' && !b && m === 'GET') return snap();

  // Moving what a phone kept in Home Wi-Fi mode onto the bridge.
  if (a === 'import' && b === 'project' && m === 'POST') return send(res, 200, store.importProject(await readJson(req, 2_000_000)));
  if (a === 'import' && b === 'filament' && m === 'POST') {
    const body = await readJson(req, 4_000_000);
    const added = filament.change((f) => f.importFrom(body.filament || {}, body.printerMap || {}));
    return send(res, 200, { added, ...filament.book.snapshot() });
  }
  if (a === 'spools') {
    if (!b && m === 'POST') { const body = await readJson(req); filament.change((f) => f.addSpool(body)); return snap(); }
    if (b && !c && m === 'PATCH') { const body = await readJson(req); filament.change((f) => f.updateSpool(b, body)); return snap(); }
    if (b && !c && m === 'DELETE') { filament.change((f) => f.removeSpool(b)); return snap(); }
    if (b && c === 'use' && m === 'POST') { const body = await readJson(req); filament.change((f) => f.use(b, body)); return snap(); }
    if (b && c === 'restock' && m === 'POST') { filament.change((f) => f.restock(b)); return snap(); }
  }
  if (a === 'usage' && b && m === 'DELETE') { filament.change((f) => f.undoUse(b)); return snap(); }
  if (a === 'plans') {
    if (!b && m === 'POST') { const body = await readJson(req); filament.change((f) => f.addPlan(body)); return snap(); }
    if (b && m === 'PATCH') { const body = await readJson(req); filament.change((f) => f.updatePlan(b, body)); return snap(); }
    if (b && m === 'DELETE') { filament.change((f) => f.removePlan(b)); return snap(); }
  }

  if (a === 'links' && b === 'preview' && m === 'GET') return send(res, 200, await fetchPreview(url.searchParams.get('url')));

  if (a === 'projects') {
    if (!b && m === 'GET') return send(res, 200, { projects: store.list() });
    if (!b && m === 'POST') return send(res, 201, store.create(await readJson(req)));
    const p = b && store.get(b);
    if (!p) return send(res, 404, { error: 'project not found' });
    if (!c && m === 'GET') return send(res, 200, p);
    if (!c && m === 'PATCH') return send(res, 200, store.update(b, await readJson(req)));
    if (!c && m === 'DELETE') { store.remove(b); return send(res, 200, { ok: true }); }
    if (c === 'schedule') return projectSchedule(req, res, p, d, m);
    if (c === 'models' && !d && m === 'POST') return uploadModel(req, res, p, url.searchParams.get('from'));
    if (c === 'models' && d && m === 'PATCH') {
      const model = store.updateModel(b, d, await readJson(req));
      return model ? send(res, 200, { model, project: store.get(b) }) : send(res, 404, { error: 'model not found' });
    }
    if (c === 'models' && d && m === 'DELETE') return send(res, store.removeModel(b, d) ? 200 : 404, { ok: true });
    if (c === 'links' && !d && m === 'POST') {
      const body = await readJson(req);
      const preview = await fetchPreview(body.url);
      const link = store.addLink(b, { ...preview, title: body.title || preview.title });
      return send(res, 201, { link, project: store.get(b) });
    }
    if (c === 'links' && d && m === 'PATCH') {
      const link = store.updateLink(b, d, await readJson(req));
      return link ? send(res, 200, { link, project: store.get(b) }) : send(res, 404, { error: 'link not found' });
    }
    if (c === 'links' && d && m === 'DELETE') return send(res, store.removeLink(b, d) ? 200 : 404, { ok: true, project: store.get(b) });
    if (c === 'prints' && m === 'POST') {
      const body = await readJson(req);
      const printer = registry.get(body.printerId) || registry.first();
      const s = printer ? registry.status(printer.id) : null;
      return send(res, 200, store.logPrint(b, {
        filename: body.filename || s?.job.filename || 'Unknown file',
        state: s?.stateLabel || 'Unknown',
        progress: s?.job.progress ?? null,
        printerId: printer?.id || null,
        printerName: printer?.name || null,
      }));
    }
  }

  if (a === 'models' && b && !c && m === 'GET') {
    const found = store.findModel(b);
    return found ? send(res, 200, { model: found.model, projectId: found.project.id }) : send(res, 404, { error: 'model not found' });
  }

  if (a === 'slicer' && !b && m === 'GET') return send(res, 200, slicer.available());
  // The extra settings the app can change, with this printer's own values.
  if (a === 'slicer' && b === 'options' && m === 'GET') {
    const found = url.searchParams.get('modelId') ? store.findModel(url.searchParams.get('modelId')) : null;
    const printer = registry.get(url.searchParams.get('printerId')) || registry.first();
    let defaults = {};
    try { if (printer) defaults = slicer.defaults(printer.brand, { ...(found?.model.settings || DEFAULT_SETTINGS), advanced: {} }); } catch { /* no slicer */ }
    return send(res, 200, { options: ADVANCED, defaults, values: found?.model.settings.advanced || {}, printer: printer ? { id: printer.id, name: printer.name, brand: printer.brand } : null });
  }

  // Edited mesh from the 3D editor (binary STL body), and support painting.
  if (a === 'models' && b && c === 'mesh') {
    if (!store.findModel(b)) return send(res, 404, { error: 'model not found' });
    if (m === 'PUT') {
      const body = await readBody(req, config.maxUploadMb * 1024 * 1024);
      const count = body.length >= 84 ? body.readUInt32LE(80) : -1;
      if (count <= 0 || 84 + count * 50 !== body.length) return send(res, 400, { error: 'Expected a binary STL' });
      const model = store.replaceMesh(b, body, null);
      return send(res, 200, { model, projectId: store.findModel(b).project.id });
    }
    if (m === 'DELETE') return send(res, 200, { model: store.restoreMesh(b) });
  }
  if (a === 'models' && b && c === 'paint') {
    if (!store.findModel(b)) return send(res, 404, { error: 'model not found' });
    const file = store.paintPath(b);
    if (m === 'GET') {
      if (!fs.existsSync(file)) { res.writeHead(204); return res.end(); }
      return serveFile(res, file, 'no-store');
    }
    if (m === 'PUT') {
      const body = await readBody(req, 50 * 1024 * 1024);
      return send(res, 200, { model: store.savePaint(b, new Uint8Array(body)) });
    }
  }

  if (a === 'alerts') {
    if (!b && m === 'GET') return send(res, 200, watcher.snapshot());
    if (!b && m === 'DELETE') { watcher.clear(); return send(res, 200, watcher.snapshot()); }
    if (b === 'settings' && m === 'PATCH') return send(res, 200, watcher.update(await readJson(req)));
    // Notifications straight to Spoolink on this phone (Web Push).
    if (b === 'push') {
      if (m === 'GET') return send(res, 200, { publicKey: watcher.phones.publicKey, phones: watcher.phones.subs.length, subscribed: watcher.phones.has(url.searchParams.get('endpoint') || '') });
      if (m === 'POST' && c === 'test') {
        const r = await watcher.phones.send({ title: 'Spoolink', body: 'Notifications are on. You\'ll hear from Spoolink when a printer needs you.', tag: 'test', url: '/alerts' });
        return send(res, r.sent ? 200 : 400, r.sent ? r : { error: 'No phone has notifications turned on yet' });
      }
      if (m === 'POST') { const j = await readJson(req); return send(res, 200, watcher.phones.add(j.subscription, j.label)); }
      if (m === 'DELETE') { const j = await readJson(req); return send(res, 200, watcher.phones.remove(String(j.endpoint || ''))); }
    }
    if (b === 'test' && m === 'POST') {
      const first = registry.first();
      let frame = null;
      try { frame = first ? await registry.driver(first.id)?.camera.snapshot() : null; } catch { /* no camera */ }
      const phones = await watcher.phones.send({ title: 'Spoolink test', body: 'Alerts are working. You\'ll get a message like this when something needs you.', tag: 'test', url: '/alerts' }).catch(() => ({ sent: 0 }));
      const r = await watcher.push({ title: 'Spoolink test', message: 'Alerts are working. You\'ll get a message like this when something needs you.', priority: 3, tags: 'bell', frame });
      if (!r.sent && !phones.sent) return send(res, 400, { error: 'Turn on notifications on this phone first' });
      return send(res, 200, { ...r, phones: phones.sent });
    }
    if (b && c === 'snapshot' && m === 'GET') {
      if (!/^[a-f0-9]{12}$/.test(b)) return send(res, 404, 'not found');
      return serveFile(res, watcher.snapshotPath(b), 'private, max-age=86400');
    }
  }

  // Spoolink Pro (slicing) and the free 3DBenchy try.
  if (a === 'license') {
    if (!b && m === 'GET') return send(res, 200, license.info());
    if (b === 'unlock' && m === 'POST') { const j = await readJson(req); if (j.productId !== 'spoolink_pro' || !j.purchaseToken) return send(res, 400, { error: 'Not a Spoolink Pro purchase' }); return send(res, 200, license.unlock({ source: 'play', orderId: j.orderId })); }
    if (b === 'dev' && m === 'POST') { const j = await readJson(req); return send(res, 200, license.setDev(j.code, j.on !== false)); }
    if (b === 'benchy' && m === 'POST') return send(res, 200, { ...license.benchy(), license: license.info() });
  }

  if (a === 'models' && b && c === 'slice' && m === 'POST') {
    const found = store.findModel(b);
    if (!found) return send(res, 404, { error: 'model not found' });
    const body = await readJson(req);
    const printer = registry.get(body.printerId) || registry.first();
    if (!printer) return send(res, 400, { error: 'Add a printer first' });
    const allowed = license.canSlice(b);
    if (!allowed.ok) return send(res, 402, { error: allowed.reason, locked: true, license: license.info() });
    const job = slicer.start({ stlPath: store.modelPath(b), paintPath: store.paintPath(b), model: found.model, projectId: found.project.id, printer });
    if (allowed.freeTry) Object.defineProperty(job, 'onDone', { value: () => license.markFreeTry(), enumerable: false, configurable: true, writable: true });
    return send(res, 202, job);
  }

  // Automatic updates for the computer helper.
  if (a === 'update') {
    if (!b && m === 'GET') return send(res, 200, updater.info());
    if (b === 'check' && m === 'POST') return send(res, 200, await updater.check());
    if (b === 'install' && m === 'POST') return send(res, 202, await updater.install({ manual: true }));
    if (!b && m === 'PATCH') { const body = await readJson(req); return send(res, 200, updater.setAuto(body.auto)); }
  }

  // Shareable live links (view-only). The app builds the full address
  // from the bridge's public (Funnel) address.
  if (a === 'share') {
    const view = async () => {
      const ts = await tailscaleState(config.port).catch(() => ({}));
      const base = ts.url ? String(ts.url).replace(/\/+$/, '') : null;
      return { base, links: shares.active().map((l) => ({ ...l, url: base ? `${base}/s/${l.token}` : null, printerName: registry.get(l.printerId)?.name || 'Printer' })) };
    };
    if (!b && m === 'GET') return send(res, 200, await view());
    if (!b && m === 'POST') {
      const body = await readJson(req);
      const printer = registry.get(String(body.printerId || ''));
      if (!printer) return send(res, 400, { error: 'Pick a printer' });
      const link = shares.create(printer.id, body.hours);
      const v = await view();
      return send(res, 201, { ...v, link: v.links.find((l) => l.id === link.id) });
    }
    if (b === 'all' && m === 'DELETE') { shares.revokeAll(url.searchParams.get('printerId') || null); return send(res, 200, await view()); }
    if (b && m === 'DELETE') { shares.revoke(b); return send(res, 200, await view()); }
  }

  // Fix it from your phone: suggestions after a failed print.
  if (a === 'fixes') {
    const ctx = (q) => {
      let modelId = q.modelId || null, printerId = q.printerId || null, problem = q.problem || null;
      if (q.alertId) {
        const e = watcher.events.find((x) => x.id === q.alertId);
        if (!e) throw Object.assign(new Error('That alert was cleared'), { status: 404 });
        const job = e.sliceId ? slicer.get(e.sliceId) : null;
        modelId ||= job?.modelId || null;
        printerId ||= e.printerId || job?.printerId || null;
        problem ||= problemFromAlert(e);
      }
      const found = modelId ? store.findModel(modelId) : null;
      if (!printerId && modelId) printerId = slicer.list({ modelId })[0]?.printerId || null;
      const printer = registry.get(printerId) || registry.first();
      if (problem && !PROBLEMS.some((p) => p.id === problem)) problem = null;
      const settings = found?.model.settings || {};
      const defaults = printer ? slicer.defaults(printer.brand, settings) : {};
      return { found, printer, problem, suggestions: problem ? suggestFixes(problem, settings, defaults) : [] };
    };
    if (!b && m === 'GET') {
      const q = Object.fromEntries(url.searchParams);
      const { found, printer, problem, suggestions } = ctx(q);
      return send(res, 200, { problems: PROBLEMS, problem, suggestions, modelId: found?.model.id || null, modelName: found?.model.name || null, projectId: found?.project.id || null, printerId: printer?.id || null });
    }
    if (b === 'apply' && m === 'POST') {
      const body = await readJson(req);
      const { found, printer, problem, suggestions } = ctx({ modelId: body.modelId, printerId: body.printerId, problem: body.problem });
      if (!found) return send(res, 404, { error: 'Pick the model that failed' });
      const picked = suggestions.filter((f) => (body.fixIds || []).includes(f.id) && f.patch);
      if (!picked.length) return send(res, 400, { error: 'Pick at least one change' });
      const model = store.updateModel(found.project.id, found.model.id, { settings: mergePatches(picked) });
      let job = null, locked = null;
      if (body.slice !== false && printer) {
        const allowed = license.canSlice(found.model.id);
        if (!allowed.ok) locked = allowed.reason;
        else job = slicer.start({ stlPath: store.modelPath(found.model.id), paintPath: store.paintPath(found.model.id), model, projectId: found.project.id, printer });
      }
      return send(res, 200, { model, job, locked, applied: picked.map((f) => f.title) });
    }
  }

  // Print queue. A job starts only with plateClear: true, which the app
  // sends after asking "Is the plate clear?".
  if (a === 'queue') {
    const view = () => ({
      items: queue.list().map((it) => {
        const job = slicer.get(it.sliceId);
        return { ...it, slice: job ? { state: job.state, summary: job.summary, modelId: job.modelId, modelName: job.modelName, brand: job.brand, presliced: !!job.presliced, print: job.print || null } : null };
      }),
    });
    if (!b && m === 'GET') return send(res, 200, view());
    if (!b && m === 'POST') {
      const body = await readJson(req);
      const job = slicer.get(String(body.sliceId || ''));
      if (!job || job.state !== 'done') return send(res, 400, { error: 'Slice the model first' });
      const printer = registry.get(String(body.printerId || job.printerId || ''));
      if (!printer) return send(res, 400, { error: 'Pick a printer' });
      if (printer.brand !== job.brand) return send(res, 400, { error: `This file was sliced for a ${job.brand === 'bambu' ? 'Bambu Lab' : 'Elegoo'} printer. Slice it again for ${printer.name}.` });
      if (job.presliced && !sameMachine(publicPrinter(printer), job.printerModel)) return send(res, 400, { error: `This file was sliced for a ${job.printerModel}. Slice it again in Spoolink for ${printer.name}.` });
      if (!job.presliced && job.printerId !== printer.id) return send(res, 400, { error: `This slice is for ${job.printerName}. Slice it again for ${printer.name}.` });
      queue.add({ sliceId: job.id, printerId: printer.id, name: String(job.modelName || '').replace(/(\.gcode)?\.(stl|3mf)$/i, '') });
      return send(res, 201, view());
    }
    if (b && !c && m === 'DELETE') { queue.remove(b); return send(res, 200, view()); }
    if (b && c === 'move' && m === 'POST') { const body = await readJson(req); queue.move(b, body.dir === 'up' ? 'up' : 'down'); return send(res, 200, view()); }
    if (b && c === 'start' && m === 'POST') {
      const body = await readJson(req);
      if (body.plateClear !== true) return send(res, 400, { error: 'Confirm the plate is clear first' });
      const it = queue.get(b);
      if (it.state !== 'waiting') return send(res, 409, { error: 'That job was already sent' });
      const job = slicer.get(it.sliceId);
      if (!job) { queue.mark(it.id, 'failed', 'The slice was deleted'); return send(res, 410, { error: 'The slice for this job was deleted. Slice it again.' }); }
      await printSlice(job, { printerId: it.printerId });
      queue.mark(it.id, 'started');
      return send(res, 202, view());
    }
  }

  if (a === 'slices') {
    if (!b && m === 'GET') return send(res, 200, { slicer: slicer.available(), slices: slicer.list({ modelId: url.searchParams.get('modelId') }) });
    const job = b && slicer.get(b);
    if (!job) return send(res, 404, { error: 'slice not found' });
    if (!c && m === 'GET') return send(res, 200, job);
    if (!c && m === 'DELETE') { slicer.remove(b); return send(res, 200, { ok: true }); }
    if (c === 'filament' && m === 'GET') {
      if (job.state !== 'done') return send(res, 409, { error: 'Not sliced yet' });
      return send(res, 200, filamentFor(job, url.searchParams.get('printerId') || job.printerId, url.searchParams.get('useAms') === '1'));
    }
    if (c === 'preview' && m === 'GET') {
      if (job.state !== 'done') return send(res, 409, { error: 'Not sliced yet' });
      const want = Math.min(200000, Math.max(2000, Number(url.searchParams.get('points')) || 40000));
      const full = JSON.parse(fs.readFileSync(slicer.previewPath(job), 'utf8'));
      return send(res, 200, thinPreview(full, want));
    }
    if (c === 'file' && m === 'GET') {
      if (job.state !== 'done') return send(res, 409, { error: 'Not sliced yet' });
      return serveFile(res, slicer.outputPath(job), 'private, max-age=86400');
    }
    if (c === 'print' && m === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      return send(res, 202, await printSlice(job, body));
    }
  }

  if (a === 'models' && b && c === 'file' && m === 'GET') {
    const found = store.findModel(b);
    if (!found) return send(res, 404, 'not found');
    return serveFile(res, store.modelPath(b), 'private, max-age=86400');
  }

  return send(res, 404, { error: 'not found' });
}

// Send a finished slice to its printer and start it. Answers once the
// checks pass; upload progress shows on the job as it goes.
function filamentFor(job, printerId, useAms = false) {
  const printer = registry.get(printerId);
  const driver = printer && registry.driver(printer.id);
  return checkFilament({ job, printer, spools: filament.book.spools, trays: driver?.trays?.() || [], useAms });
}

async function printSlice(job, { printerId, useAms } = {}) {
  if (job.state !== 'done') throw Object.assign(new Error('Slice the model first'), { status: 409 });
  if (job.print && ['uploading', 'starting'].includes(job.print.state)) throw Object.assign(new Error('Already sending this file'), { status: 409 });
  const printer = registry.get(printerId || job.printerId);
  if (!printer) throw Object.assign(new Error('That printer was removed'), { status: 404 });
  if (printer.brand !== job.brand) throw Object.assign(new Error(`This file was sliced for ${job.presliced && job.printerModel ? `a ${job.printerModel}` : `a ${job.brand === 'bambu' ? 'Bambu Lab' : 'Elegoo'} printer`}. Slice it again for ${printer.name}.`), { status: 400 });
  if (job.presliced && !sameMachine(publicPrinter(printer), job.printerModel)) {
    throw Object.assign(new Error(`This file was sliced for a ${job.printerModel}. Slice it again in Spoolink for ${printer.name}.`), { status: 400 });
  }
  const driver = registry.driver(printer.id);
  if (!driver?.connected) throw Object.assign(new Error(`${printer.name} is offline`), { status: 503 });
  const st = registry.status(printer.id).state;
  if (!['idle', 'complete', 'stopped', ...(printer.brand === 'bambu' ? ['error'] : [])].includes(st)) {
    throw Object.assign(new Error(`${printer.name} is busy. Wait until the current job is finished and the bed is clear.`), { status: 409 });
  }
  job.print = { state: 'uploading', progress: 0, printerId: printer.id, printerName: printer.name, at: new Date().toISOString(), error: null };
  slicer.save();
  const remote = job.output === '3mf' ? job.fileName.replace(/\.gcode$/, '.gcode.3mf') : job.fileName;
  driver.sendAndPrint(slicer.outputPath(job), remote, {
    useAms: useAms ?? (job.filaments?.length > 1 ? true : undefined),
    ...(job.presliced ? { plate: job.plate, filaments: Math.max(1, ...(job.filaments || []).map((f) => f.id)) } : {}),
    onProgress: (f) => { job.print.progress = Math.round(f * 100) / 100; },
    onStage: (s) => { job.print.state = s; },
  }).then(() => {
    job.print.state = 'started'; job.print.progress = 1;
    watching.set(printer.id, { sliceId: job.id, fileName: remote, since: Date.now() });
    try { store.logPrint(job.projectId, { filename: remote, state: 'Started from the app', progress: 0, printerId: printer.id, printerName: printer.name }); } catch { /* project gone */ }
  }).catch((e) => {
    job.print.state = 'failed'; job.print.error = e.message;
  }).finally(() => slicer.save());
  return job;
}

function sharePage(link) {
  const tpl = fs.readFileSync(path.join(publicDir, 'share.html'), 'utf8');
  return tpl.replace('__SHARE__', JSON.stringify(link ? { on: true } : { on: false }));
}

async function setupInfo() {
  const { code, expiresAt } = pairing.current();
  const ts = await tailscaleState(config.port).catch(() => ({ installed: false }));
  const lan = lanUrls(config.port);
  const q = new URLSearchParams({ c: code });
  if (lan[0]) q.set('l', lan[0]);
  if (ts.url) q.set('u', ts.url);
  // An ordinary web link, so any phone camera opens it: the app's own
  // scanner reads the code from it, and in a browser it opens the web app's
  // pairing screen (which can hand over to the Android app).
  const link = `${ts.url || lan[0] || `http://localhost:${config.port}`}/pair?${q}`;
  const qr = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  return {
    code, expiresAt, link, qr, lan, tailscale: { ...ts, approve: ts.funnel ? null : funnelAuto.link },
    lastPaired: pairing.lastPaired,
    printers: registry.list.map((p) => ({ name: p.name, brand: p.brand, connected: !!registry.driver(p.id)?.connected })),
    slicer: slicer.available().ok,
    slicerInstall: { ...orcaInstaller.state, supported: orcaInstaller.supported() },
    version: VERSION,
  };
}

// Which slice each printer is running, for the print watcher's preview.
const watching = new Map();
function sliceFor(printerId) {
  const st = registry.status(printerId);
  const name = st?.job?.filename ? String(st.job.filename).replace(/^.*\//, '') : null;
  const w = watching.get(printerId);
  const base = (n) => String(n || '').replace(/\.gcode(\.3mf)?$/i, '');
  if (w && (!name || base(name) === base(w.fileName))) return w;
  if (!name) return null;
  const job = slicer.list().find((j) => j.state === 'done' && j.printerId === printerId && base(j.fileName) === base(name));
  return job ? { sliceId: job.id, fileName: job.fileName } : null;
}

// Routes for one printer: /api/printers/:id/<rest>
async function printerRoute(req, res, url, id, rest) {
  const { p, d } = printerOr404(id);
  const [a, b] = rest;
  const m = req.method;

  if (a === 'status' && m === 'GET') return send(res, 200, registry.status(id));
  if (a === 'watch' && m === 'GET') {
    const snap = watcher.snapshot();
    const sl = sliceFor(id);
    const job = sl ? slicer.get(sl.sliceId) : null;
    return send(res, 200, { live: snap.live[id] || null, settings: snap.settings, model: snap.model, slice: job && job.state === 'done' ? { id: job.id, fileName: job.fileName, summary: job.summary, settings: job.settings } : null, events: snap.events.filter((e) => e.printerId === id).slice(0, 10) });
  }

  if (a === 'print' && m === 'POST') {
    if (b === 'pause') return send(res, 200, (await d.pause()) || { ok: true });
    if (b === 'resume') return send(res, 200, (await d.resume()) || { ok: true });
    if (b === 'stop') return send(res, 200, (await d.stopPrint()) || { ok: true });
    if (b === 'start') {
      const { filename } = await readJson(req);
      if (!filename) return send(res, 400, { error: 'filename is required' });
      return send(res, 200, (await d.startPrint(filename)) || { ok: true });
    }
  }

  if (a === 'light' && m === 'POST') {
    const { on } = await readJson(req);
    await d.setLight(!!on);
    return send(res, 200, { ok: true });
  }

  if (a === 'files' && m === 'GET') return send(res, 200, { files: await d.files(url.searchParams.get('path') || '/local') });

  if (a === 'history' && !b && m === 'GET') {
    const thumbBase = `/api/printers/${p.id}/history/thumb`;
    const items = (await d.history((u) => `${thumbBase}?url=${encodeURIComponent(u)}`))
      .sort((x, y) => (y.endedAt || y.startedAt || 0) - (x.endedAt || x.startedAt || 0));
    return send(res, 200, { items });
  }

  // Thumbnails live on the printer; only ever fetch from the printer itself.
  if (a === 'history' && b === 'thumb' && m === 'GET') {
    let target;
    try { target = new URL(url.searchParams.get('url') || ''); } catch { return send(res, 400, 'bad url'); }
    if (!d.allowsImage(target)) return send(res, 400, 'not a printer image');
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
    if (b === 'snapshot') return send(res, 200, await d.camera.snapshot(), { 'Content-Type': 'image/jpeg' });
    if (b === 'stream') return d.camera.stream(req, res);
  }

  return send(res, 404, { error: 'not found' });
}

// ---------- Project schedule ----------
const volumes = new Map();
function modelVolume(m) {
  const key = `${m.id}:${m.size}`;
  if (!volumes.has(key)) {
    let v = null;
    try { v = meshVolume(readTriangles(store.modelPath(m.id))); } catch { /* no mesh */ }
    volumes.set(key, v);
  }
  return volumes.get(key);
}
function schedulePrinters() {
  return registry.list.map((p) => {
    const s = registry.status(p.id);
    const busy = ['printing', 'paused', 'pausing', 'preparing', 'busy'].includes(s?.state);
    return { id: p.id, name: p.name, brand: p.brand, model: p.model || null, state: s?.state || 'offline', busyUntil: busy && s?.job?.remainingSec != null ? Date.now() + s.job.remainingSec * 1000 : null };
  });
}
function scheduledPlans(projectId) {
  return filament.book.plans.filter((x) => x.projectId === projectId && x.scheduleId && x.status === 'planned');
}
async function projectSchedule(req, res, project, d, m) {
  const printers = schedulePrinters();
  const parts = () => projectParts(project, slicer.list(), printers, modelVolume);
  if (!d && m === 'GET') return send(res, 200, { parts: parts(), printers, planned: scheduledPlans(project.id) });
  if (d === 'suggest' && m === 'POST') {
    const body = await readJson(req);
    const want = new Map((Array.isArray(body.parts) ? body.parts : []).map((x) => [String(x.modelId), x]));
    const chosen = parts().filter((x) => want.has(x.modelId)).map((x) => ({ ...x, copies: Number(want.get(x.modelId).copies ?? x.copies) }));
    const use = Array.isArray(body.printerIds) && body.printerIds.length ? printers.filter((x) => body.printerIds.includes(x.id)) : printers;
    if (!use.length) return send(res, 400, { error: 'Add a printer first' });
    if (!chosen.length) return send(res, 400, { error: 'Pick at least one part to print' });
    const num = (v, lo, hi, dflt) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : dflt);
    return send(res, 200, suggestSchedule({
      parts: chosen,
      printers: use,
      pace: { days: body.days ? num(body.days, 1, 365, null) : null },
      startHour: num(body.startHour, 0, 23.5, 8),
      endHour: num(body.endHour, 0.5, 24, 22),
      gapMin: num(body.gapMin, 0, 240, 15),
    }));
  }
  if (!d && m === 'POST') {
    // Save a suggestion on the calendar, replacing this project's earlier one.
    const body = await readJson(req);
    const items = (Array.isArray(body.items) ? body.items : []).slice(0, 300);
    if (!items.length) return send(res, 400, { error: 'Nothing to put on the calendar' });
    const scheduleId = crypto.randomBytes(6).toString('hex');
    let queued = 0;
    filament.change((f) => {
      for (const old of scheduledPlans(project.id)) f.removePlan(old.id);
      for (const it of items) {
        if (!it?.start || isNaN(Date.parse(it.start))) continue;
        f.addPlan({
          title: String(it.name || 'Print'), date: localDay(Date.parse(it.start)), start: it.start, end: it.end,
          printerId: registry.get(String(it.printerId)) ? String(it.printerId) : null,
          projectId: project.id, modelId: it.modelId || null, sliceId: it.sliceId || null, scheduleId,
          hours: Number.isFinite(Number(it.seconds)) ? Math.round((Number(it.seconds) / 3600) * 10) / 10 : null,
          grams: it.grams != null && Number.isFinite(Number(it.grams)) ? Number(it.grams) : null,
          notes: `Part of ${project.name}`,
        });
      }
    });
    if (body.queue) {
      // Line up the parts that already have a slice for their printer, in order.
      for (const it of [...items].sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
        const job = it.sliceId && slicer.get(String(it.sliceId));
        if (!job || job.state !== 'done' || !registry.get(String(it.printerId))) continue;
        try { queue.add({ sliceId: job.id, printerId: String(it.printerId), name: String(it.name || job.modelName), repeat: true }); queued++; } catch { /* queue full */ }
      }
    }
    return send(res, 201, { planned: scheduledPlans(project.id), queued, ...filament.book.snapshot() });
  }
  if (!d && m === 'DELETE') {
    filament.change((f) => { for (const old of scheduledPlans(project.id)) f.removePlan(old.id); });
    return send(res, 200, { planned: [] });
  }
  return send(res, 404, { error: 'not found' });
}

function uploadModel(req, res, project, importedFrom = null) {
  let bb;
  try { bb = Busboy({ headers: req.headers, limits: { files: 10, fileSize: config.maxUploadMb * 1024 * 1024 } }); } catch {
    return send(res, 400, { error: 'expected multipart/form-data' });
  }
  const jobs = [];
  let tooBig = false;
  bb.on('file', (_field, stream, info) => {
    const name = path.basename(info.filename || 'model.stl');
    if (!/\.(stl|3mf)$/i.test(name)) { stream.resume(); return; }
    const id = crypto.randomUUID();
    const is3mf = /\.3mf$/i.test(name);
    const dest = is3mf ? store.sourcePath(id) : store.modelPath(id);
    let size = 0;
    jobs.push(new Promise((resolve, reject) => {
      const out = fs.createWriteStream(dest);
      stream.on('data', (c) => { size += c.length; });
      stream.on('limit', () => { tooBig = true; });
      stream.pipe(out);
      out.on('finish', () => {
        if (tooBig) { fs.rmSync(dest, { force: true }); return resolve(null); }
        if (is3mf) {
          try { return resolve(addThreeMf(project, { id, name, size, importedFrom })); } catch (e) {
            fs.rmSync(dest, { force: true });
            return reject(Object.assign(new Error(`${name}: ${e.message}`), { status: e.status || 400 }));
          }
        }
        let dims = null;
        try { dims = stlBounds(dest); } catch {}
        resolve(store.addModel(project.id, { id, name, size, dims, importedFrom }));
      });
      out.on('error', reject);
    }));
  });
  bb.on('close', async () => {
    try {
      const models = (await Promise.all(jobs)).filter(Boolean);
      if (tooBig) return send(res, 413, { error: `Model files must be under ${config.maxUploadMb} MB` });
      if (!models.length) return send(res, 400, { error: 'No .stl or .3mf file found in the upload' });
      send(res, 201, { models, project: store.get(project.id) });
    } catch (e) { send(res, e.status || 500, { error: e.message }); }
  });
  bb.on('error', (e) => send(res, 400, { error: e.message }));
  req.pipe(bb);
}

// A 3MF project: the objects on its first plate become the model (as an
// STL, for the preview, tools and slicer). If it was already sliced, its
// print file is kept too, ready to print as it is.
function addThreeMf(project, { id, name, size, importedFrom }) {
  const info = readThreeMf(fs.readFileSync(store.sourcePath(id)));
  writeTrianglesStl(store.modelPath(id), info.triangles);
  let dims = null;
  try { dims = stlBounds(store.modelPath(id)); } catch {}
  let ready = null;
  if (info.gcode) {
    const text = info.gcode.toString('utf8');
    const { model: printerModel, brand } = gcodePrinter(text);
    ready = { printerModel: printerModel || null, brand, plates: info.slicedPlates, filaments: info.filaments };
    try {
      const job = slicer.addReady({ text, sourceFile: store.sourcePath(id), platePath: info.platePath, filaments: info.filaments, modelId: id, modelName: name, projectId: project.id, brand, printer: registry.list.find((p) => p.brand === brand && sameMachine(publicPrinter(p), printerModel)) || null, printerModel });
      ready.sliceId = job.id;
    } catch (e) { log.warn?.(`[3mf] could not keep the sliced plate: ${e.message}`); ready = null; }
  }
  if (!ready) fs.rmSync(store.sourcePath(id), { force: true });
  const m = store.addModel(project.id, { id, name, size, dims, importedFrom });
  store.setModelSource(id, { format: '3mf', objects: info.objects, plates: info.plates, ready });
  // Start Spoolink's own settings from the project's first filament.
  const f = info.filaments[0];
  if (f) {
    const patch = {};
    if (/^#[0-9a-f]{6}/i.test(f.color)) patch.color = f.color.slice(0, 7);
    if (['PLA', 'PETG', 'ABS', 'ASA', 'TPU'].includes(String(f.type).toUpperCase())) patch.material = String(f.type).toUpperCase();
    try { store.updateModel(project.id, id, { settings: patch }); } catch { /* keep defaults */ }
  }
  return store.findModel(id)?.model || m;
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://bridge');
  if (req.method === 'OPTIONS') return send(res, 204, '');

  try {
    if (url.pathname === '/api/health') {
      return send(res, 200, { ok: true, app: 'centauri-anywhere-bridge', version: VERSION, multiPrinter: true, printers: registry.list.length, printerConnected: registry.list.some((p) => registry.driver(p.id)?.connected) });
    }

    // Pair a phone with the 6-digit code from the setup page.
    if (url.pathname === '/api/pair' && req.method === 'POST') {
      const body = await readJson(req, 10_000);
      if (!pairing.check(body.code)) return send(res, 403, { error: 'That code is wrong or expired. Check the code on your computer.' });
      const ts = await tailscaleState(config.port).catch(() => ({}));
      log.info?.('[pair] a phone was paired');
      return send(res, 200, { token: config.token, lan: lanUrls(config.port), public: ts.url || null });
    }

    // Setup page, only on the computer itself.
    if (url.pathname === '/setup' || url.pathname.startsWith('/setup/')) {
      if (!isLocalRequest(req)) return send(res, 403, 'Open this page on the computer running the bridge.');
      if (url.pathname === '/setup') return serveFile(res, path.join(publicDir, 'setup.html'));
      if (url.pathname === '/setup/info') return send(res, 200, await setupInfo());
      if (url.pathname === '/setup/quit' && req.method === 'POST') { send(res, 200, { ok: true }); setTimeout(() => { registry.stopAll(); process.exit(0); }, 200); return; }
      if (url.pathname === '/setup/install-slicer' && req.method === 'POST') { orcaInstaller.start(); return send(res, 200, await setupInfo()); }
      if (url.pathname === '/setup/new-code' && req.method === 'POST') { pairing.rotate(); return send(res, 200, await setupInfo()); }
      if (url.pathname === '/setup/ts') return send(res, 200, await tailscaleStep(url.searchParams.get('do') || 'check'));
      if (url.pathname === '/setup/funnel' && req.method === 'POST') { const r = await enableFunnel(config.port); return send(res, 200, { ...r, info: await setupInfo() }); }
      return send(res, 404, 'not found');
    }

    // Pages loaded inside the app (camera, 3D viewer) and three.js itself.
    if (url.pathname === '/viewer' || url.pathname === '/camera') {
      const auth = authorized(req, url);
      if (auth !== 'ok') return send(res, auth === 'locked' ? 429 : 401, 'Unauthorized');
      return serveFile(res, path.join(publicDir, url.pathname.slice(1) + '.html'));
    }
    if (url.pathname.startsWith('/brand/')) {
      const f = safeJoin(path.join(publicDir, 'brand'), url.pathname.slice('/brand/'.length));
      return f ? serveFile(res, f, 'public, max-age=86400') : send(res, 404, 'not found');
    }
    if (url.pathname.startsWith('/vendor/three/')) {
      const f = safeJoin(threeDir, url.pathname.slice('/vendor/three/'.length));
      return f ? serveFile(res, f, 'public, max-age=604800') : send(res, 404, 'not found');
    }

    // A shared live link: view-only, no access token needed or given out.
    if (url.pathname.startsWith('/s/')) {
      const [, , token, what] = url.pathname.split('/');
      const link = shares.find(token);
      const printer = link && registry.get(link.printerId);
      if (!link || !printer) return send(res, 410, what ? { error: 'This link was turned off or has run out.' } : sharePage(null), what ? {} : { 'Content-Type': 'text/html; charset=utf-8' });
      if (!what) return send(res, 200, sharePage(link), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' });
      if (what === 'status') return send(res, 200, { ...publicStatus(printer, registry.status(printer.id)), expiresAt: link.expiresAt }, { 'Cache-Control': 'no-store' });
      if (what === 'frame') {
        // At most one camera grab a second per link, however many watch.
        const cached = shares.lastFrame.get(link.token);
        if (cached && Date.now() - cached.at < 1000) return send(res, 200, cached.jpg, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        const jpg = await registry.driver(printer.id)?.camera.snapshot().catch(() => null);
        if (!jpg) return send(res, 503, { error: 'Camera not available' });
        shares.lastFrame.set(link.token, { at: Date.now(), jpg });
        return send(res, 200, jpg, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      }
      return send(res, 404, { error: 'not found' });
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
    return send(res, 200, 'Spoolink bridge is running. Open the app and connect to this address.');
  } catch (e) {
    // File system errors carry paths on this computer; say it plainly instead.
    if (e.code && /^E[A-Z]+$/.test(e.code) && !e.status) {
      log.warn(`[http] ${req.method} ${url.pathname}: ${e.message}`);
      e = Object.assign(new Error(e.code === 'ENOSPC' ? 'The computer running Spoolink is out of disk space.' : ['EPERM', 'EBUSY', 'EACCES'].includes(e.code) ? 'Another program on the computer has this file open (often antivirus). Wait a moment and try again.' : `Spoolink could not read or save a file on the computer (${e.code}). Try again.`), { status: 500 });
    }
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
    const first = registry.first();
    if (first) ws.send(JSON.stringify({ type: 'status', data: registry.status(first.id) }));
    ws.send(JSON.stringify({ type: 'printers', data: registry.statuses() }));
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
    const first = registry.first();
    const msgs = [JSON.stringify({ type: 'printers', data: registry.statuses() })];
    if (first) msgs.unshift(JSON.stringify({ type: 'status', data: registry.status(first.id) }));
    for (const ws of wss.clients) if (ws.readyState === 1) for (const msg of msgs) ws.send(msg);
  }, 500);
}
registry.on('status', broadcast);
watcher.on('event', (ev) => {
  const msg = JSON.stringify({ type: 'alert', data: ev });
  for (const ws of wss.clients) if (ws.readyState === 1) ws.send(msg);
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25_000);

// Keep "Away from home" (Tailscale Funnel) on by itself: once Tailscale is
// installed and signed in, turn Funnel on for the bridge port, and check
// again every 10 minutes. `--bg` makes Tailscale remember it across
// restarts. If the tailnet still has to allow Funnel, Tailscale gives an
// approval link, which the setup page shows.
let funnelAuto = { link: null, at: 0, busy: null, message: null };
async function keepFunnelOn() {
  if (process.env.NO_AUTO_FUNNEL) return;
  await turnOnFunnel();
}

// One Funnel attempt at a time; callers that arrive meanwhile share it.
function turnOnFunnel() {
  if (funnelAuto.busy) return funnelAuto.busy;
  funnelAuto.busy = (async () => {
    const ts = await tailscaleState(config.port).catch(() => ({}));
    if (!ts.installed || !ts.loggedIn || ts.funnel || ts.manual) { if (ts.funnel) funnelAuto = { ...funnelAuto, link: null, message: null }; return; }
    // An approval is waiting: don't start another CLI run for a while.
    if (funnelAuto.link && Date.now() - funnelAuto.at < 9 * 60_000) return;
    log.info?.('[funnel] turning on Away from home');
    const r = await enableFunnel(config.port);
    funnelAuto = { ...funnelAuto, link: r.link || null, at: Date.now(), message: r.ok ? null : r.message };
    if (r.ok) log.info?.('[funnel] on');
    else if (r.link) log.info?.(`[funnel] waiting for approval in Tailscale: ${r.link}`);
    else log.warn?.(`[funnel] not on yet: ${r.message}`);
  })().finally(() => { funnelAuto.busy = null; });
  return funnelAuto.busy;
}

// For the Windows installer's "away from home" page. Plain text:
//   STATE|link-or-address|message
// STATE is NOTAILSCALE, SIGNIN, FUNNEL or READY. do=login starts the sign-in
// and do=funnel turns Funnel on; both hand back the link to open, if any.
// The Tailscale CLI runs here in the long-running bridge, so it can keep
// waiting for an approval after the installer has moved on.
async function tailscaleStep(action) {
  const line = (state, detail = '', msg = '') => `${state}|${detail || ''}|${String(msg || '').replace(/[|\r\n]+/g, ' ').trim().slice(0, 300)}\n`;
  let ts = await tailscaleState(config.port).catch(() => ({ installed: false }));
  if (!ts.installed) return line('NOTAILSCALE');
  if (!ts.loggedIn) {
    if (action !== 'login') return line('SIGNIN');
    const link = await startTailscaleLogin();
    return line('SIGNIN', link, link ? '' : 'Tailscale did not give a sign-in link.');
  }
  if (ts.funnel) return line('READY', ts.url);
  if (action !== 'funnel' && !funnelAuto.link && !funnelAuto.busy && Date.now() - funnelAuto.at > 60_000) {
    // Just signed in: start on Funnel straight away so the approval link is
    // ready by the next check.
    turnOnFunnel();
  } else if (action === 'funnel') {
    // A fresh try when asked, unless an approval link is still waiting.
    if (!funnelAuto.link || Date.now() - funnelAuto.at > 9 * 60_000) funnelAuto.link = null;
    await turnOnFunnel();
    ts = await tailscaleState(config.port).catch(() => ts);
    if (ts.funnel) return line('READY', ts.url);
  }
  // Old tailnets whose access rules don't allow Funnel: Tailscale only
  // points at a help page, so open the rules editor with the line to add.
  if (/no-funnel/.test(funnelAuto.link || '')) {
    return line('FUNNEL', 'https://login.tailscale.com/admin/acls/file',
      'Your Tailscale access rules do not allow Funnel yet. In the page that opened, add this inside the outer braces and press Save:  "nodeAttrs": [{"target": ["autogroup:member"], "attr": ["funnel"]}],');
  }
  return line('FUNNEL', funnelAuto.link, funnelAuto.link ? '' : funnelAuto.message);
}

server.listen(config.port, config.host, () => {
  log.info(`Spoolink bridge listening on http://${config.host}:${config.port}`);
  log.info(`Connect your phone: open http://localhost:${config.port}/setup on this computer`);
  log.info(`Data folder: ${config.dataDir}`);
  firstRun();
  watcher.start();
  setTimeout(keepFunnelOn, 3000);
  setInterval(keepFunnelOn, 10 * 60_000).unref?.();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { registry.stopAll(); server.close(); process.exit(0); });
