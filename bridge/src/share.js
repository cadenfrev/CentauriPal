// Shareable live links: a view-only page with a printer's camera and
// progress. Each link has its own random token (never the app's access
// token), runs out on its own, and can be turned off at any time. The page
// can't control the printer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { replaceFile } from './safeFile.js';

const MAX_HOURS = 72;

export class ShareLinks {
  constructor(dataDir) {
    this.file = dataDir ? path.join(dataDir, 'share.json') : null;
    this.links = [];
    try { if (this.file) this.links = JSON.parse(fs.readFileSync(this.file, 'utf8')).links || []; } catch { /* none yet */ }
    this.lastFrame = new Map(); // token -> { at, jpg }
  }

  save() {
    if (!this.file) return;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ links: this.links }, null, 2));
    replaceFile(tmp, this.file);
  }

  prune(now = Date.now()) {
    const before = this.links.length;
    this.links = this.links.filter((l) => Date.parse(l.expiresAt) > now - 24 * 3600e3);
    if (this.links.length !== before) this.save();
  }

  active(now = Date.now()) { this.prune(now); return this.links.filter((l) => Date.parse(l.expiresAt) > now); }

  create(printerId, hours = 8) {
    const h = Math.min(MAX_HOURS, Math.max(1, Math.round(Number(hours) || 8)));
    const link = { id: crypto.randomBytes(6).toString('hex'), token: crypto.randomBytes(18).toString('base64url'), printerId, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + h * 3600e3).toISOString() };
    this.links.push(link);
    this.save();
    return link;
  }

  revoke(id) {
    const before = this.links.length;
    this.links = this.links.filter((l) => l.id !== id);
    if (this.links.length === before) throw Object.assign(new Error('That link was already turned off'), { status: 404 });
    this.save();
  }

  revokeAll(printerId = null) {
    this.links = this.links.filter((l) => printerId && l.printerId !== printerId);
    this.save();
  }

  // The link for a token from the public page, if it is still on.
  find(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 40) return null;
    const want = Buffer.from(token);
    for (const l of this.active()) {
      const have = Buffer.from(l.token);
      if (have.length === want.length && crypto.timingSafeEqual(have, want)) return l;
    }
    return null;
  }
}

// Only what a viewer needs; nothing about the network, files or controls.
export function publicStatus(printer, s) {
  const j = s?.job || {};
  return {
    printer: printer.name,
    state: s?.state || 'offline',
    file: j.filename ? String(j.filename).replace(/\.(gcode(\.3mf)?|3mf)$/i, '') : null,
    progress: typeof j.progress === 'number' ? j.progress : null,
    layer: j.layer ?? null,
    totalLayers: j.totalLayers ?? null,
    stateLabel: s?.stateLabel || null,
    remainingSec: j.remainingSec ?? null,
    nozzle: s?.temps?.nozzle ?? null,
    bed: s?.temps?.bed ?? null,
  };
}
