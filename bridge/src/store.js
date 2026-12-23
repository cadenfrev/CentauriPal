// Projects and their STL models, kept as a JSON file plus model files on disk
// so every phone that connects to the bridge sees the same projects.
import fs from 'node:fs';
import { replaceFile } from './safeFile.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { stlBounds, triangleCount } from './stl.js';
import { cleanAdvanced } from './advanced.js';

export const PROJECT_STATUSES = ['active', 'later', 'done'];

// Print settings saved with each STL.
export const DEFAULT_SETTINGS = {
  scalePct: 100,
  material: 'PLA',
  color: '#4f8cff',
  layerHeight: 0.2,
  infillPct: 15,
  supports: 'none',
  copies: 1,
  notes: '',
};
const SUPPORTS = ['none', 'bed', 'everywhere'];

function cleanSettings(prev, patch = {}) {
  const out = { ...DEFAULT_SETTINGS, ...prev };
  const n = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  if (patch.scalePct !== undefined) out.scalePct = Math.round((n(patch.scalePct, 1, 1000) ?? out.scalePct) * 10) / 10;
  if (patch.material !== undefined) out.material = clean(patch.material, 30) || out.material;
  if (patch.color !== undefined && /^#[0-9a-f]{6}$/i.test(patch.color)) out.color = patch.color.toLowerCase();
  if (patch.layerHeight !== undefined) out.layerHeight = n(patch.layerHeight, 0.04, 0.6) ?? out.layerHeight;
  if (patch.infillPct !== undefined) out.infillPct = Math.round(n(patch.infillPct, 0, 100) ?? out.infillPct);
  if (patch.supports !== undefined && SUPPORTS.includes(patch.supports)) out.supports = patch.supports;
  if (patch.copies !== undefined) out.copies = Math.round(n(patch.copies, 1, 99) ?? out.copies);
  if (patch.notes !== undefined) out.notes = clean(patch.notes, 5000);
  // Where the model sits on the plate (its centre, in mm from the
  // front-left corner). null lets the slicer place it.
  if (patch.position !== undefined) {
    const x = n(patch.position?.x, 0, 1000), y = n(patch.position?.y, 0, 1000);
    out.position = x !== undefined && y !== undefined ? { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } : null;
  }
  if (patch.advanced !== undefined) out.advanced = cleanAdvanced(out.advanced, patch.advanced);
  else if (out.advanced) out.advanced = cleanAdvanced({}, out.advanced);
  return out;
}

export class ProjectStore {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'projects.json');
    this.modelsDir = path.join(dataDir, 'models');
    this.projects = [];
    if (fs.existsSync(this.file)) {
      try { this.projects = JSON.parse(fs.readFileSync(this.file, 'utf8')).projects || []; } catch (e) {
        fs.copyFileSync(this.file, this.file + '.broken-' + Date.now());
      }
    }
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ projects: this.projects }, null, 2));
    replaceFile(tmp, this.file);
  }

  // Fill in settings for models saved before settings existed.
  withDefaults(p) {
    if (!Array.isArray(p.links)) p.links = [];
    for (const m of p.models) {
      m.settings = cleanSettings(m.settings);
      if (m.dims === undefined) { try { m.dims = stlBounds(this.modelPath(m.id)); } catch { m.dims = null; } }
    }
    return p;
  }

  list() {
    this.projects.forEach((p) => this.withDefaults(p));
    return [...this.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id) {
    const p = this.projects.find((x) => x.id === id);
    return p ? this.withDefaults(p) : null;
  }

  create({ name, notes = '', status = 'active' }) {
    const now = new Date().toISOString();
    const p = {
      id: crypto.randomUUID(),
      name: clean(name, 120) || 'Untitled project',
      notes: clean(notes, 20000),
      status: PROJECT_STATUSES.includes(status) ? status : 'active',
      models: [],
      links: [],
      prints: [],
      createdAt: now,
      updatedAt: now,
    };
    this.projects.push(p);
    this.save();
    return p;
  }

  update(id, patch) {
    const p = this.get(id);
    if (!p) return null;
    if (patch.name != null) p.name = clean(patch.name, 120) || p.name;
    if (patch.notes != null) p.notes = clean(patch.notes, 20000);
    if (patch.status != null && PROJECT_STATUSES.includes(patch.status)) p.status = patch.status;
    p.updatedAt = new Date().toISOString();
    this.save();
    return p;
  }

  remove(id) {
    const p = this.get(id);
    if (!p) return false;
    for (const m of p.models) for (const f of [this.modelPath(m.id), this.originalPath(m.id), this.paintPath(m.id), this.sourcePath(m.id)]) fs.rmSync(f, { force: true });
    this.projects = this.projects.filter((x) => x.id !== id);
    this.save();
    return true;
  }

  // Brings in a project kept on a phone in Home Wi-Fi mode. Running it again
  // finds the copy made last time instead of making another, so a copy that
  // was cut off part way can simply be run again. The STL files are sent
  // afterwards; the answer says which ones are still missing.
  importProject(src = {}) {
    const sourceId = clean(src.sourceId, 80);
    if (!sourceId) throw Object.assign(new Error('sourceId is required'), { status: 400 });
    let p = this.projects.find((x) => x.importedFrom === sourceId);
    if (!p) {
      const now = new Date().toISOString();
      const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : now);
      p = {
        id: crypto.randomUUID(),
        name: clean(src.name, 120) || 'Untitled project',
        notes: clean(src.notes, 20000),
        status: PROJECT_STATUSES.includes(src.status) ? src.status : 'active',
        models: [],
        links: (Array.isArray(src.links) ? src.links : []).slice(0, 100).filter((l) => l && /^https?:\/\//i.test(String(l.url || ''))).map((l) => ({
          id: crypto.randomUUID(), url: clean(l.url, 2000), title: clean(l.title, 300), site: clean(l.site, 120),
          image: /^https?:\/\//i.test(String(l.image || '')) ? clean(l.image, 2000) : '', description: clean(l.description, 1000), addedAt: iso(l.addedAt),
        })),
        prints: (Array.isArray(src.prints) ? src.prints : []).slice(0, 200).map((e) => ({
          at: iso(e?.at), filename: clean(e?.filename, 300), state: clean(e?.state, 60),
          progress: Number.isFinite(e?.progress) ? e.progress : null, printerName: e?.printerName ? clean(e.printerName, 60) : null,
        })),
        createdAt: iso(src.createdAt),
        updatedAt: iso(src.updatedAt),
        importedFrom: sourceId,
      };
      this.projects.push(p);
      this.save();
    }
    const models = (Array.isArray(src.models) ? src.models : []).map((m) => {
      const have = p.models.find((x) => x.importedFrom && x.importedFrom === String(m?.sourceId || ''));
      return { sourceId: String(m?.sourceId || ''), id: have?.id || null, needsFile: !have };
    });
    return { project: this.withDefaults(p), models };
  }

  modelPath(modelId) {
    if (!/^[a-f0-9-]{36}$/.test(modelId)) throw new Error('bad model id');
    return path.join(this.modelsDir, modelId + '.stl');
  }

  // The file as first uploaded, kept when the model is edited (rotated,
  // cut, stretched) so it can be put back.
  originalPath(modelId) { return this.modelPath(modelId).replace(/\.stl$/, '.orig.stl'); }
  // A 3MF as uploaded, kept when it carries a sliced plate.
  sourcePath(modelId) { return this.modelPath(modelId).replace(/\.stl$/, '.src.3mf'); }
  setModelSource(modelId, source) {
    const found = this.findModel(modelId);
    if (!found) return null;
    found.model.source = source;
    this.save();
    return found.model;
  }
  // Support painting: one byte per triangle (0 none, 1 enforce, 2 block).
  paintPath(modelId) { return this.modelPath(modelId).replace(/\.stl$/, '.paint'); }

  // Saves an edited mesh (binary STL) from the app. Painting is replaced
  // with the one sent along, or cleared, since triangles have changed.
  replaceMesh(modelId, stl, paint = null) {
    const found = this.findModel(modelId);
    if (!found) return null;
    const file = this.modelPath(modelId);
    if (!fs.existsSync(this.originalPath(modelId))) fs.copyFileSync(file, this.originalPath(modelId));
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, stl);
    replaceFile(tmp, file);
    this.savePaint(modelId, paint);
    const m = found.model;
    m.size = stl.length;
    try { m.dims = stlBounds(file); } catch { m.dims = null; }
    m.edited = true;
    found.project.updatedAt = new Date().toISOString();
    this.save();
    return m;
  }

  restoreMesh(modelId) {
    const found = this.findModel(modelId);
    if (!found) return null;
    const orig = this.originalPath(modelId);
    if (fs.existsSync(orig)) {
      fs.copyFileSync(orig, this.modelPath(modelId));
      fs.rmSync(orig, { force: true });
    }
    this.savePaint(modelId, null);
    const m = found.model;
    m.size = fs.statSync(this.modelPath(modelId)).size;
    try { m.dims = stlBounds(this.modelPath(modelId)); } catch { m.dims = null; }
    delete m.edited;
    delete m.painted;
    this.save();
    return m;
  }

  savePaint(modelId, paint) {
    const found = this.findModel(modelId);
    if (!found) return null;
    const p = this.paintPath(modelId);
    if (!paint || !paint.some((v) => v)) {
      fs.rmSync(p, { force: true });
      delete found.model.painted;
    } else {
      if (paint.length !== triangleCount(this.modelPath(modelId))) throw Object.assign(new Error('Painting does not match the model'), { status: 400 });
      fs.writeFileSync(p, Buffer.from(paint.map((v) => (v === 1 || v === 2 ? v : 0))));
      found.model.painted = true;
    }
    this.save();
    return found.model;
  }

  addModel(projectId, { id, name, size, dims, importedFrom = null }) {
    const p = this.get(projectId);
    if (!p) return null;
    const m = { id, name: clean(name, 200) || 'model.stl', size, dims: dims || null, settings: { ...DEFAULT_SETTINGS }, uploadedAt: new Date().toISOString() };
    if (importedFrom) m.importedFrom = clean(importedFrom, 80);
    p.models.push(m);
    p.updatedAt = m.uploadedAt;
    this.save();
    return m;
  }

  updateModel(projectId, modelId, patch) {
    const p = this.get(projectId);
    const m = p?.models.find((x) => x.id === modelId);
    if (!m) return null;
    if (patch.name != null) m.name = clean(patch.name, 200) || m.name;
    if (patch.settings && typeof patch.settings === 'object') m.settings = cleanSettings(m.settings, patch.settings);
    p.updatedAt = new Date().toISOString();
    this.save();
    return m;
  }

  removeModel(projectId, modelId) {
    const p = this.get(projectId);
    if (!p) return false;
    const before = p.models.length;
    p.models = p.models.filter((m) => m.id !== modelId);
    if (p.models.length === before) return false;
    for (const f of [this.modelPath(modelId), this.originalPath(modelId), this.paintPath(modelId), this.sourcePath(modelId)]) fs.rmSync(f, { force: true });
    p.updatedAt = new Date().toISOString();
    this.save();
    return true;
  }

  findModel(modelId) {
    for (const p of this.projects) {
      const m = p.models.find((x) => x.id === modelId);
      if (m) return { project: p, model: m };
    }
    return null;
  }

  // Links to model pages on Printables, MakerWorld, Thingiverse, ...
  addLink(projectId, { url, title, site, image, description }) {
    const p = this.get(projectId);
    if (!p) return null;
    const existing = p.links.find((l) => l.url === url);
    if (existing) return existing;
    const l = {
      id: crypto.randomUUID(),
      url: clean(url, 2000),
      title: clean(title, 200) || clean(site, 60) || 'Model link',
      site: clean(site, 60),
      image: image && /^https?:\/\//.test(image) ? clean(image, 2000) : null,
      description: clean(description, 300) || null,
      addedAt: new Date().toISOString(),
    };
    p.links.unshift(l);
    p.updatedAt = l.addedAt;
    this.save();
    return l;
  }

  updateLink(projectId, linkId, patch) {
    const p = this.get(projectId);
    const l = p?.links.find((x) => x.id === linkId);
    if (!l) return null;
    if (patch.title != null) l.title = clean(patch.title, 200) || l.title;
    p.updatedAt = new Date().toISOString();
    this.save();
    return l;
  }

  removeLink(projectId, linkId) {
    const p = this.get(projectId);
    if (!p) return false;
    const before = p.links.length;
    p.links = p.links.filter((l) => l.id !== linkId);
    if (p.links.length === before) return false;
    p.updatedAt = new Date().toISOString();
    this.save();
    return true;
  }

  // Remember which print jobs belonged to a project.
  logPrint(projectId, entry) {
    const p = this.get(projectId);
    if (!p) return null;
    p.prints = p.prints || [];
    p.prints.unshift({ ...entry, at: new Date().toISOString() });
    p.prints = p.prints.slice(0, 50);
    p.updatedAt = new Date().toISOString();
    this.save();
    return p;
  }
}

function clean(s, max) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}
