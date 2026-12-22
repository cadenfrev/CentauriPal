// Spoolink Pro: slicing in the app is a one-time unlock ($4.99 on Google
// Play). Before buying, anyone can slice the built-in 3DBenchy once. The
// unlock is kept on this computer, so every phone paired with it gets it.
// Developer mode (a private code) unlocks everything for testing.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const PRODUCT_ID = 'spoolink_pro';
// sha256("spoolink-dev:" + code). The code itself is not in the source.
const DEV_HASH = 'bdddeda395ced3d3401bf7706bc44c6e949e41505eeeebf7c1632249744be67b';

export function devCodeOk(code) {
  const h = crypto.createHash('sha256').update(`spoolink-dev:${String(code || '').trim().toUpperCase()}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(DEV_HASH));
}

const BENCHY = fileURLToPath(new URL('../assets/3DBenchy.stl.gz', import.meta.url));

export class License {
  constructor({ dataDir, store, stlBounds }) {
    this.file = path.join(dataDir, 'license.json');
    this.store = store;
    this.stlBounds = stlBounds;
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* first run */ }
    this.state = { unlocked: false, source: null, at: null, orderId: null, dev: false, freeTryUsed: false, freeTryModel: null, freeTryProject: null, ...saved };
  }

  save() { fs.writeFileSync(this.file, JSON.stringify(this.state, null, 1)); }

  get pro() { return !!(this.state.unlocked || this.state.dev); }

  info() {
    const s = this.state;
    const model = s.freeTryModel && this.store.findModel(s.freeTryModel);
    return {
      pro: this.pro, unlocked: !!s.unlocked, dev: !!s.dev, productId: PRODUCT_ID,
      freeTry: { used: !!s.freeTryUsed, modelId: model ? s.freeTryModel : null, projectId: model ? model.project.id : null },
    };
  }

  // A Google Play purchase reported by the Android app.
  unlock({ source = 'play', orderId = null } = {}) {
    Object.assign(this.state, { unlocked: true, source: String(source).slice(0, 20), orderId: orderId ? String(orderId).slice(0, 80) : null, at: new Date().toISOString() });
    this.save();
    return this.info();
  }

  setDev(code, on) {
    if (on && !devCodeOk(code)) throw Object.assign(new Error('That developer code is not right'), { status: 403 });
    this.state.dev = !!on;
    this.save();
    return this.info();
  }

  // The built-in 3DBenchy for the free try: made once, in its own project.
  benchy() {
    const s = this.state;
    const existing = s.freeTryModel && this.store.findModel(s.freeTryModel);
    if (existing) return { projectId: existing.project.id, modelId: s.freeTryModel };
    let project = s.freeTryProject && this.store.get(s.freeTryProject);
    if (!project) project = this.store.create({ name: 'Try Spoolink: 3DBenchy', notes: 'The classic test print, built into Spoolink. Slice it once for free to see how the slicer works. 3DBenchy by Creative Tools (3DBenchy.com), CC0.' });
    const id = crypto.randomUUID();
    const dest = this.store.modelPath(id);
    const stl = zlib.gunzipSync(fs.readFileSync(BENCHY));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, stl);
    let dims = null;
    try { dims = this.stlBounds(dest); } catch { /* fine without */ }
    this.store.addModel(project.id, { id, name: '3DBenchy.stl', size: stl.length, dims });
    Object.assign(s, { freeTryModel: id, freeTryProject: project.id });
    this.save();
    return { projectId: project.id, modelId: id };
  }

  // Whether this model may be sliced now. The free try is used up when its
  // slice finishes (see markFreeTry), so a failed slice can be tried again.
  canSlice(modelId) {
    if (this.pro) return { ok: true };
    if (!this.state.freeTryUsed && modelId === this.state.freeTryModel) return { ok: true, freeTry: true };
    return {
      ok: false,
      reason: this.state.freeTryUsed
        ? 'Slicing is part of Spoolink Pro. Unlock it once for $4.99 in the Spoolink app.'
        : 'Slicing is part of Spoolink Pro. Try it free on the built-in 3DBenchy, or unlock it once for $4.99 in the Spoolink app.',
    };
  }

  markFreeTry() { if (!this.state.freeTryUsed) { this.state.freeTryUsed = true; this.save(); } }
}
