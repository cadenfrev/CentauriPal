// Local mode: the app talks straight to the printer on home Wi-Fi and keeps
// projects and STL files on the phone. No bridge or Tailscale needed, but it
// only works while the phone is on the same network as the printer.
import { Directory, File, Paths } from 'expo-file-system';

import * as Network from 'expo-network';

import type { Client, Model, ModelSettings, PrinterClient, PrinterEntry, PrinterInfo, PrinterInput, Project, ProjectLink, ProjectStatus, WebSource } from './api';
import { ApiError } from './api';
import { FilamentBook } from './filament';
import { fetchPreview } from './links';
import { CMD, printerFor, probePrinter, READY_STATES, scanSubnet, startPrintData } from './sdcp';
import { normalize, normalizeHistory } from './status';
import { localViewerHtml } from './viewerHtml';

const STATUSES: ProjectStatus[] = ['active', 'later', 'done'];
export const DEFAULT_SETTINGS: ModelSettings = {
  scalePct: 100, material: 'PLA', color: '#4f8cff', layerHeight: 0.2, infillPct: 15, supports: 'none', copies: 1, notes: '',
};

const uuid = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);

function cleanSettings(prev: Partial<ModelSettings> | undefined, patch: Partial<ModelSettings> = {}): ModelSettings {
  const out: ModelSettings = { ...DEFAULT_SETTINGS, ...prev };
  const n = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  if (patch.scalePct !== undefined) out.scalePct = Math.round((n(patch.scalePct, 1, 1000) ?? out.scalePct) * 10) / 10;
  if (patch.material !== undefined) out.material = clean(patch.material, 30) || out.material;
  if (patch.color !== undefined && /^#[0-9a-f]{6}$/i.test(patch.color)) out.color = patch.color.toLowerCase();
  if (patch.layerHeight !== undefined) out.layerHeight = n(patch.layerHeight, 0.04, 0.6) ?? out.layerHeight;
  if (patch.infillPct !== undefined) out.infillPct = Math.round(n(patch.infillPct, 0, 100) ?? out.infillPct);
  if (patch.supports !== undefined && ['none', 'bed', 'everywhere'].includes(patch.supports)) out.supports = patch.supports;
  if (patch.copies !== undefined) out.copies = Math.round(n(patch.copies, 1, 99) ?? out.copies);
  if (patch.notes !== undefined) out.notes = clean(patch.notes, 5000);
  return out;
}

// Size of an STL in mm, from its bytes (binary or ASCII).
export function stlBounds(bytes: Uint8Array): { x: number; y: number; z: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number, z: number) => {
    min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
  };
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0;
  if (bytes.length >= 84 && 84 + count * 50 === bytes.length) {
    for (let i = 0; i < count; i++) {
      const o = 84 + i * 50 + 12;
      for (let v = 0; v < 3; v++) add(view.getFloat32(o + v * 12, true), view.getFloat32(o + v * 12 + 4, true), view.getFloat32(o + v * 12 + 8, true));
    }
  } else {
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) add(+m[1], +m[2], +m[3]);
  }
  if (!Number.isFinite(min[0])) return null;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { x: r(max[0] - min[0]), y: r(max[1] - min[1]), z: r(max[2] - min[2]) };
}

class LocalProjects {
  private root = new Directory(Paths.document, 'centauri');
  private models = new Directory(this.root, 'models');
  private file = new File(this.root, 'projects.json');
  private cache: Project[] | null = null;

  private async load(): Promise<Project[]> {
    if (this.cache) return this.cache;
    if (!this.root.exists) this.root.create({ intermediates: true, idempotent: true });
    if (!this.models.exists) this.models.create({ intermediates: true, idempotent: true });
    try {
      this.cache = this.file.exists ? (JSON.parse(await this.file.text()).projects as Project[]) : [];
    } catch {
      this.cache = [];
    }
    for (const p of this.cache) for (const m of p.models) m.settings = cleanSettings(m.settings);
    return this.cache;
  }

  private async save() {
    if (!this.file.exists) this.file.create({ intermediates: true });
    this.file.write(JSON.stringify({ projects: this.cache || [] }));
  }

  private modelFile(id: string) {
    return new File(this.models, `${id}.stl`);
  }

  async list() {
    return [...(await this.load())].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(id: string) {
    const p = (await this.load()).find((x) => x.id === id);
    if (!p) throw new ApiError('project not found', 404);
    return p;
  }

  async create(input: { name: string; notes?: string; status?: ProjectStatus }) {
    const now = new Date().toISOString();
    const p: Project = {
      id: uuid(), name: clean(input.name, 120) || 'Untitled project', notes: clean(input.notes, 20000),
      status: STATUSES.includes(input.status as ProjectStatus) ? (input.status as ProjectStatus) : 'active',
      models: [], links: [], prints: [], createdAt: now, updatedAt: now,
    };
    (await this.load()).push(p);
    await this.save();
    return p;
  }

  async update(id: string, patch: Partial<Pick<Project, 'name' | 'notes' | 'status'>>) {
    const p = await this.get(id);
    if (patch.name != null) p.name = clean(patch.name, 120) || p.name;
    if (patch.notes != null) p.notes = clean(patch.notes, 20000);
    if (patch.status != null && STATUSES.includes(patch.status)) p.status = patch.status;
    p.updatedAt = new Date().toISOString();
    await this.save();
    return p;
  }

  async remove(id: string) {
    const p = await this.get(id);
    for (const m of p.models) { try { this.modelFile(m.id).delete(); } catch {} }
    this.cache = (await this.load()).filter((x) => x.id !== id);
    await this.save();
  }

  async addModel(projectId: string, source: { uri: string; name: string }) {
    const p = await this.get(projectId);
    const id = uuid();
    const dest = this.modelFile(id);
    await new File(source.uri).copy(dest);
    const bytes = await dest.bytes();
    const m: Model = {
      id, name: clean(source.name, 200) || 'model.stl', size: bytes.length, dims: stlBounds(bytes),
      settings: { ...DEFAULT_SETTINGS }, uploadedAt: new Date().toISOString(),
    };
    p.models.push(m);
    p.updatedAt = m.uploadedAt;
    await this.save();
    return p;
  }

  async findModel(modelId: string) {
    for (const p of await this.load()) {
      const m = p.models.find((x) => x.id === modelId);
      if (m) return { project: p, model: m };
    }
    throw new ApiError('model not found', 404);
  }

  async updateModel(projectId: string, modelId: string, patch: { name?: string; settings?: Partial<ModelSettings> }) {
    const p = await this.get(projectId);
    const m = p.models.find((x) => x.id === modelId);
    if (!m) throw new ApiError('model not found', 404);
    if (patch.name != null) m.name = clean(patch.name, 200) || m.name;
    if (patch.settings) m.settings = cleanSettings(m.settings, patch.settings);
    p.updatedAt = new Date().toISOString();
    await this.save();
    return { model: m, project: p };
  }

  async removeModel(projectId: string, modelId: string) {
    const p = await this.get(projectId);
    p.models = p.models.filter((m) => m.id !== modelId);
    try { this.modelFile(modelId).delete(); } catch {}
    p.updatedAt = new Date().toISOString();
    await this.save();
  }

  async addLink(projectId: string, raw: string) {
    const p = await this.get(projectId);
    p.links = p.links || [];
    const preview = await fetchPreview(raw);
    let link = p.links.find((l) => l.url === preview.url);
    if (!link) {
      link = { id: uuid(), ...preview, title: clean(preview.title, 200) || preview.site, addedAt: new Date().toISOString() } as ProjectLink;
      p.links.unshift(link);
      p.updatedAt = link.addedAt;
      await this.save();
    }
    return { link, project: p };
  }

  async removeLink(projectId: string, linkId: string) {
    const p = await this.get(projectId);
    p.links = (p.links || []).filter((l) => l.id !== linkId);
    p.updatedAt = new Date().toISOString();
    await this.save();
    return { project: p };
  }

  async logPrint(projectId: string, entry: { filename: string; state: string; progress: number | null; printerName?: string | null }) {
    const p = await this.get(projectId);
    p.prints = [{ ...entry, at: new Date().toISOString() }, ...(p.prints || [])].slice(0, 50);
    p.updatedAt = new Date().toISOString();
    await this.save();
    return p;
  }

  modelBase64(modelId: string) {
    return this.modelFile(modelId).base64();
  }
}

// Printers saved on this phone for Home Wi-Fi mode (Elegoo only: Bambu
// printers need an encrypted MQTT connection that only the bridge can make).
type LocalPrinter = { id: string; ip: string; name: string };
const ELEGOO_CAPS = { history: 'printer' as const, files: true, startPrint: true, controlsNeedDevMode: false };

class LocalPrinters {
  private file = new File(Paths.document, 'centauri', 'printers.json');
  private cache: LocalPrinter[] | null = null;

  async list(seedIp?: string): Promise<LocalPrinter[]> {
    if (!this.cache) {
      const firstRun = !this.file.exists;
      try { this.cache = this.file.exists ? JSON.parse(await this.file.text()).printers : []; } catch { this.cache = []; }
      // Carry over the single printer saved by earlier versions.
      if (firstRun && seedIp) { this.cache!.push({ id: uuid().slice(0, 8), ip: seedIp, name: 'Centauri Carbon' }); this.save(); }
    }
    return this.cache!;
  }

  save() {
    const dir = new Directory(Paths.document, 'centauri');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    if (!this.file.exists) this.file.create({ intermediates: true });
    this.file.write(JSON.stringify({ printers: this.cache || [] }));
  }

  find(id: string) {
    const p = this.cache?.find((x) => x.id === id);
    if (!p) throw new ApiError('printer not found', 404);
    return p;
  }

  async add(input: PrinterInput) {
    const list = await this.list();
    if (input.brand && input.brand !== 'elegoo') throw new ApiError('Bambu Lab printers need the bridge. Switch to Anywhere mode in Settings to add one.', 400);
    const ip = clean(input.ip, 64);
    if (!ip) throw new ApiError("The printer's IP address is required", 400);
    const existing = list.find((x) => x.ip === ip);
    if (existing) return existing;
    const p = { id: uuid().slice(0, 8), ip, name: clean(input.name, 60) || 'Centauri Carbon' };
    list.push(p);
    this.save();
    return p;
  }

  async update(id: string, input: PrinterInput) {
    await this.list();
    const p = this.find(id);
    if (input.name) p.name = clean(input.name, 60) || p.name;
    if (input.ip) p.ip = clean(input.ip, 64) || p.ip;
    this.save();
    return p;
  }

  async remove(id: string) {
    this.cache = (await this.list()).filter((x) => x.id !== id);
    this.save();
  }
}
const localPrinters = new LocalPrinters();

// Filament and calendar for Home Wi-Fi mode, saved on this phone.
class LocalFilament {
  private file = new File(Paths.document, 'centauri', 'filament.json');
  private book: FilamentBook | null = null;

  private async load() {
    if (this.book) return this.book;
    let data = {};
    try { if (this.file.exists) data = JSON.parse(await this.file.text()); } catch {}
    this.book = new FilamentBook(data);
    return this.book;
  }

  async snapshot() { return (await this.load()).snapshot(); }

  async change(fn: (b: FilamentBook) => unknown) {
    const b = await this.load();
    try { fn(b); } catch (e: any) { throw new ApiError(e.message, e.status || 400); }
    const dir = new Directory(Paths.document, 'centauri');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    if (!this.file.exists) this.file.create({ intermediates: true });
    this.file.write(JSON.stringify(b.toJSON()));
    return b.snapshot();
  }
}
const localFilament = new LocalFilament();

let _store: LocalProjects | null = null;
const lazyStore = () => (_store ??= new LocalProjects());
const store = new Proxy({} as LocalProjects, { get: (_t, k) => (lazyStore() as any)[k].bind(lazyStore()) });

function info(p: LocalPrinter): PrinterInfo {
  return { id: p.id, brand: 'elegoo', name: p.name, model: 'Centauri Carbon', ip: p.ip, serial: null, hasAccessCode: false, capabilities: ELEGOO_CAPS };
}

function directClient(p: LocalPrinter): PrinterClient & { current: () => ReturnType<typeof normalize> } {
  const ip = p.ip;
  const printer = printerFor(ip);
  const current = () => normalize({ status: printer.status, attributes: printer.attributes, connected: printer.connected, printerIp: ip, lastSeen: printer.lastSeen });

  // Commands need a live socket; hold one open for the duration of the call.
  const withPrinter = async <T,>(fn: () => Promise<T>): Promise<T> => {
    printer.acquire();
    try {
      if (!printer.connected) await new Promise((r) => setTimeout(r, 1500));
      return await fn();
    } finally {
      printer.release();
    }
  };

  return {
    id: p.id,
    current,
    status: async () => current(),
    pause: () => withPrinter(() => printer.command(CMD.PAUSE)),
    resume: () => withPrinter(() => printer.command(CMD.RESUME)),
    stop: () => withPrinter(() => printer.command(CMD.STOP)),
    setLight: (on: boolean) => withPrinter(() => printer.request(CMD.CONTROL, { LightStatus: { SecondLight: on ? 1 : 0, RgbLight: [0, 0, 0] } })),
    files: () => withPrinter(async () => ({ files: (await printer.command(CMD.LIST_FILES, { Url: '/local' })).FileList || [] })),
    history: () => withPrinter(async () => {
      const ids: string[] = (await printer.command(CMD.HISTORY)).HistoryData || [];
      if (!ids.length) return [];
      const detail = await printer.command(CMD.HISTORY_DETAIL, { Id: ids.slice(-30) });
      return (detail.HistoryDetailList || []).map(normalizeHistory)
        .sort((x: any, y: any) => (y.endedAt || y.startedAt || 0) - (x.endedAt || x.startedAt || 0));
    }),
    startPrint: (filename: string) => withPrinter(async () => {
      if (!READY_STATES.includes(current().state)) throw new ApiError('The printer is busy. Wait until the current job is finished and the bed is clear.', 409);
      return printer.command(CMD.START_PRINT, startPrintData(filename));
    }),
    cameraSource: async (): Promise<WebSource> => {
      const url = await withPrinter(() => printer.cameraUrl());
      return { html: cameraHtml(url), baseUrl: `http://${ip}/` };
    },
  };
}

export function localClient(seedIp: string): Client {
  const entry = (p: LocalPrinter): PrinterEntry => ({ ...info(p), status: directClient(p).current() });

  return {
    kind: 'local',
    base: 'local',
    brands: ['elegoo'],
    health: async () => {
      const list = await localPrinters.list(seedIp);
      return { ok: true, printerConnected: list.some((p) => printerFor(p.ip).connected) };
    },
    printers: async () => (await localPrinters.list(seedIp)).map(entry),
    printer: (id) => {
      // The list may not be loaded yet when a screen opens; load it first.
      const get = async () => { await localPrinters.list(seedIp); return directClient(localPrinters.find(id)); };
      return {
        id,
        status: async () => (await get()).status(),
        pause: async () => (await get()).pause(),
        resume: async () => (await get()).resume(),
        stop: async () => (await get()).stop(),
        setLight: async (on) => (await get()).setLight(on),
        files: async () => (await get()).files(),
        startPrint: async (f) => (await get()).startPrint(f),
        history: async () => (await get()).history(),
        cameraSource: async (m) => (await get()).cameraSource(m),
      };
    },
    livePrinters: (onStatus, onLive) => {
      let closed = false;
      const offs: (() => void)[] = [];
      const held: string[] = [];
      localPrinters.list(seedIp).then((list) => {
        if (closed) return;
        for (const p of list) {
          const printer = printerFor(p.ip);
          const c = directClient(p);
          printer.acquire();
          held.push(p.ip);
          onStatus(p.id, c.current());
          offs.push(printer.onChange(() => {
            onStatus(p.id, c.current());
            onLive(list.some((x) => printerFor(x.ip).connected));
          }));
        }
        onLive(list.some((x) => printerFor(x.ip).connected));
      });
      return {
        close: () => { closed = true; offs.forEach((f) => f()); held.forEach((ip) => printerFor(ip).release()); },
        wake: () => held.forEach((ip) => printerFor(ip).reconnectNow()),
      };
    },
    addPrinter: async (input) => {
      const hit = input.ip ? await probePrinter(clean(input.ip, 64)) : null;
      if (!hit) throw new ApiError(`No printer answered at ${input.ip}. Check the address on the printer's network screen.`, 400);
      return entry(await localPrinters.add({ ...input, name: input.name || hit.name }));
    },
    updatePrinter: async (id, input) => entry(await localPrinters.update(id, input)),
    removePrinter: (id) => localPrinters.remove(id),
    discoverPrinters: async (onProgress) => {
      const phoneIp = await Network.getIpAddressAsync();
      const known = new Set((await localPrinters.list(seedIp)).map((p) => p.ip));
      const hits = await scanSubnet(phoneIp, (d, total) => onProgress?.(d / total));
      return hits.map((h) => ({ brand: 'elegoo' as const, ip: h.ip, name: h.name, model: 'Centauri Carbon', serial: '', added: known.has(h.ip) }));
    },

    projects: () => store.list(),
    project: (id) => store.get(id),
    createProject: (p) => store.create(p),
    updateProject: (id, patch) => store.update(id, patch),
    deleteProject: (id) => store.remove(id),
    model: async (modelId) => {
      const { project, model } = await store.findModel(modelId);
      return { model, projectId: project.id };
    },
    updateModel: (projectId, modelId, patch) => store.updateModel(projectId, modelId, patch),
    deleteModel: (projectId, modelId) => store.removeModel(projectId, modelId),
    logPrint: async (projectId, printerId) => {
      const list = await localPrinters.list(seedIp);
      const p = list.find((x) => x.id === printerId) || list[0];
      const s = p ? directClient(p).current() : null;
      return store.logPrint(projectId, { filename: s?.job.filename || 'Unknown file', state: s?.stateLabel || 'Unknown', progress: s?.job.progress ?? null, printerName: p?.name || null });
    },
    filament: () => localFilament.snapshot(),
    addSpool: (input) => localFilament.change((f) => f.addSpool(input)),
    updateSpool: (id, input) => localFilament.change((f) => f.updateSpool(id, input)),
    removeSpool: (id) => localFilament.change((f) => f.removeSpool(id)),
    useSpool: (id, use) => localFilament.change((f) => f.use(id, use as any)),
    restockSpool: (id) => localFilament.change((f) => f.restock(id)),
    undoUse: (usageId) => localFilament.change((f) => f.undoUse(usageId)),
    addPlan: (input) => localFilament.change((f) => f.addPlan(input)),
    updatePlan: (id, input) => localFilament.change((f) => f.updatePlan(id, input)),
    removePlan: (id) => localFilament.change((f) => f.removePlan(id)),
    addLink: (projectId, url) => store.addLink(projectId, url),
    removeLink: (projectId, linkId) => store.removeLink(projectId, linkId),
    uploadModel: async (projectId, file, onProgress) => {
      onProgress?.(0.3);
      const project = await store.addModel(projectId, file);
      onProgress?.(1);
      return { project };
    },
    viewerSource: async (modelId, theme, init): Promise<WebSource> => {
      const b64 = await store.modelBase64(modelId);
      return { html: localViewerHtml(theme, init), afterLoad: `window.loadStlBase64(${JSON.stringify(b64)}); true;` };
    },
  };
}

function cameraHtml(url: string) {
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}img{width:100%;height:100%;object-fit:contain;display:block}
#m{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#9aa0a6;font:14px -apple-system,system-ui,sans-serif;text-align:center;padding:16px}</style></head>
<body><img id="c" alt=""><div id="m">Connecting to camera…</div><script>
var img=document.getElementById('c'),m=document.getElementById('m'),r=0,src=${JSON.stringify(url)};
img.onload=function(){m.style.display='none';r=0};
img.onerror=function(){m.style.display='flex';m.textContent='Camera unavailable. Retrying…';setTimeout(go,Math.min(30000,2000*Math.pow(2,r++)))};
function go(){img.src=src+(src.indexOf('?')<0?'?':'&')+'t='+Date.now()}
document.addEventListener('visibilitychange',function(){if(!document.hidden)go()});go();
</script></body></html>`;
}
