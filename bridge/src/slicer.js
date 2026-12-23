// Slicing on the bridge with OrcaSlicer's command line.
//
// OrcaSlicer ships the official Elegoo Centauri Carbon and Bambu Lab A1
// profiles. We resolve their "inherits" chains ourselves into flat JSON
// files, apply the settings saved with the STL (layer height, infill,
// supports, scale, copies, material) and run the CLI headless.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { placeTriangles, readTriangles, writeScaledStl, writeTrianglesStl } from './stl.js';
import { write3mf } from './threemf.js';
import { advancedDefaults, applyAdvanced } from './advanced.js';

// ---------- finding OrcaSlicer ----------

const CANDIDATES = {
  darwin: ['/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer'],
  win32: [
    ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'CentauriAnywhere', 'orca', 'orca-slicer.exe')] : []),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'OrcaSlicer', 'orca-slicer.exe'),
    'C:\\Program Files\\OrcaSlicer\\orca-slicer.exe',
    'C:\\Program Files\\OrcaSlicer\\OrcaSlicer.exe',
  ],
  linux: ['/usr/bin/orca-slicer', '/usr/local/bin/orca-slicer', '/opt/orca-slicer/bin/orca-slicer', '/opt/OrcaSlicer/bin/orca-slicer'],
};

function profilesNear(bin) {
  const dir = path.dirname(bin);
  const options = [
    process.env.ORCA_PROFILES,
    path.join(dir, '..', 'Resources', 'profiles'), // macOS app bundle
    path.join(dir, 'resources', 'profiles'), // Windows
    path.join(dir, '..', 'resources', 'profiles'), // extracted AppImage
    path.join(dir, '..', 'share', 'OrcaSlicer', 'profiles'),
    '/usr/share/OrcaSlicer/profiles',
  ].filter(Boolean);
  return options.find((p) => fs.existsSync(path.join(p, 'Elegoo'))) || null;
}

// Where the setup page's "Install slicer" button puts OrcaSlicer.
export function orcaHome(dataDir) {
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, 'CentauriAnywhere', 'orca');
  return path.join(dataDir, 'orca');
}

export function findOrca(env = process.env, extra = []) {
  const list = [env.ORCA_SLICER, ...extra, ...(CANDIDATES[process.platform] || [])].filter(Boolean);
  for (const bin of list) {
    if (!fs.existsSync(bin)) continue;
    const profiles = profilesNear(bin);
    if (profiles) return { bin, profiles };
  }
  return null;
}

// ---------- profiles ----------

const indexCache = new Map();

function indexVendor(profilesDir, vendor) {
  const key = path.join(profilesDir, vendor);
  if (indexCache.has(key)) return indexCache.get(key);
  const byName = new Map();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json')) {
        try {
          const j = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (j && j.name && j.type) byName.set(j.name, j);
        } catch { /* not a profile */ }
      }
    }
  };
  for (const sub of ['machine', 'process', 'filament']) {
    const d = path.join(key, sub);
    if (fs.existsSync(d)) walk(d);
  }
  indexCache.set(key, byName);
  return byName;
}

// Merge a profile with everything it inherits from, nearest wins.
export function flatten(byName, name) {
  const chain = [];
  let cur = byName.get(name);
  if (!cur) throw new Error(`OrcaSlicer profile not found: ${name}`);
  const seen = new Set();
  while (cur && !seen.has(cur.name)) {
    seen.add(cur.name);
    chain.unshift(cur);
    cur = cur.inherits ? byName.get(cur.inherits) : null;
  }
  const out = Object.assign({}, ...chain);
  delete out.inherits;
  out.name = name;
  // Marked as a system preset so the CLI checks compatibility by name
  // against the vendor lists, which still name the real printer.
  out.from = 'system';
  return out;
}

// Each brand: vendor folder, machine profile, process suffix, filaments.
export const MACHINES = {
  elegoo: {
    vendor: 'Elegoo',
    machine: 'Elegoo Centauri Carbon 0.4 nozzle',
    processSuffix: '@Elegoo CC 0.4 nozzle',
    output: 'gcode',
    filament: {
      PLA: 'Elegoo PLA @ECC', 'PLA+': 'Elegoo PLA+ @ECC', 'PLA PRO': 'Elegoo PLA PRO @ECC',
      'PLA MATTE': 'Elegoo PLA Matte @ECC', 'PLA SILK': 'Elegoo PLA Silk @ECC', SILK: 'Elegoo PLA Silk @ECC',
      'PLA-CF': 'Elegoo PLA-CF @ECC', PETG: 'Elegoo PETG PRO @ECC', 'RAPID PETG': 'Elegoo RAPID PETG @ECC',
      ASA: 'Elegoo ASA @ECC', ABS: 'Generic ABS @Elegoo', TPU: 'Elegoo TPU 95A @ECC',
    },
  },
  bambu: {
    vendor: 'BBL',
    machine: 'Bambu Lab A1 0.4 nozzle',
    processSuffix: '@BBL A1',
    output: '3mf',
    filament: {
      PLA: 'Bambu PLA Basic @BBL A1', 'PLA+': 'Bambu PLA Basic @BBL A1', PETG: 'Bambu PETG Basic @BBL A1',
      ABS: 'Generic ABS @BBL A1', ASA: 'Generic ASA @BBL A1', TPU: 'Generic TPU for AMS @BBL A1',
      PA: 'Generic PA @BBL A1', 'PA-CF': 'Generic PA-CF @BBL A1', PC: 'Generic PC @BBL A1',
    },
  },
};

// Bambu Lab models Spoolink can slice for, by the name OrcaSlicer uses.
// (Newer models such as the H2D, H2S or P2S aren't in the bundled
// OrcaSlicer yet; their pre-sliced 3MF files print fine.)
export const BAMBU_SLICE_MODELS = { A1: 'A1', 'A1 mini': 'A1 mini', P1P: 'P1P', P1S: 'P1S', X1: 'X1', X1C: 'X1 Carbon', 'X1 Carbon': 'X1 Carbon', X1E: 'X1E' };
const BAMBU_FILAMENTS = {
  PLA: ['Bambu PLA Basic', 'Generic PLA'], 'PLA+': ['Bambu PLA Basic', 'Generic PLA'], PETG: ['Bambu PETG Basic', 'Generic PETG'],
  ABS: ['Bambu ABS', 'Generic ABS'], ASA: ['Bambu ASA', 'Generic ASA'], TPU: ['Generic TPU for AMS', 'Generic TPU'],
  PA: ['Generic PA'], 'PA-CF': ['Generic PA-CF', 'Generic PA'], PC: ['Bambu PC', 'Generic PC'],
};

// The machine, process and filament choices for one printer model.
function machineFor(brand, model, byName) {
  const base = MACHINES[brand];
  if (brand !== 'bambu') return base;
  const key = BAMBU_SLICE_MODELS[String(model || 'A1').replace(/^Bambu\s*Lab\s*/i, '').trim()] ;
  if (!key) throw Object.assign(new Error(`Spoolink can't slice for the Bambu Lab ${model} yet. Slice it in Bambu Studio and upload the 3MF, and Spoolink will print it.`), { status: 400 });
  const machine = `Bambu Lab ${key} 0.4 nozzle`;
  if (!byName.has(machine)) throw Object.assign(new Error(`This OrcaSlicer has no profile for the ${machine}`), { status: 400 });
  const fits = (p) => p.instantiation !== 'false' && Array.isArray(p.compatible_printers) && p.compatible_printers.includes(machine);
  const filament = {};
  for (const [mat, prefixes] of Object.entries(BAMBU_FILAMENTS)) {
    for (const pre of prefixes) {
      const hit = [...byName.values()].find((p) => p.type === 'filament' && p.name.startsWith(`${pre} @`) && !/nozzle/.test(p.name) && fits(p));
      if (hit) { filament[mat] = hit.name; break; }
    }
  }
  return { ...base, machine, filament, processFor: fits };
}

function pickFilament(m, byName, material) {
  const key = String(material || 'PLA').trim().toUpperCase();
  const tries = [m.filament[key], m.filament[key.split(/[\s-]/)[0]], m.filament.PLA];
  for (const t of tries) if (t && byName.has(t)) return { name: t, exact: t === m.filament[key] };
  throw new Error('No filament profile for this printer');
}

function pickProcess(m, byName, layerHeight) {
  const list = [...byName.values()].filter(
    (p) => p.type === 'process' && p.instantiation !== 'false' && (m.processFor ? m.processFor(p) : p.name.endsWith(m.processSuffix) &&
      // "@BBL A1" also matches the 0.2/0.6 nozzle ones only by suffix, so require exact suffix
      p.name.slice(p.name.lastIndexOf('@')) === m.processSuffix),
  );
  let best = null;
  for (const p of list) {
    const lh = parseFloat(p.name);
    if (!Number.isFinite(lh)) continue;
    const score = Math.abs(lh - layerHeight) + (/Standard/.test(p.name) ? 0 : 0.001);
    if (!best || score < best.score) best = { name: p.name, score };
  }
  if (!best) throw new Error('No process profile for this printer');
  return best.name;
}

// Build the three flat profile files for a slice.
export function buildProfiles(profilesDir, brand, settings, opts = {}) {
  if (!MACHINES[brand]) throw new Error(`Slicing isn't set up for ${brand} printers yet`);
  const byName = indexVendor(profilesDir, MACHINES[brand].vendor);
  const m = machineFor(brand, opts.model, byName);
  const machine = flatten(byName, m.machine);
  const processName = pickProcess(m, byName, settings.layerHeight);
  const proc = flatten(byName, processName);
  const fil = pickFilament(m, byName, settings.material);
  const filament = flatten(byName, fil.name);

  proc.layer_height = String(settings.layerHeight);
  // Both printers ship with a textured PEI sheet; this sets the bed heat.
  // Bambu writes it as a number ("4") in some files, so fall back then.
  const bed = machine.default_bed_type;
  proc.curr_bed_type = bed && /Plate/.test(bed) ? bed : 'Textured PEI Plate';
  proc.sparse_infill_density = `${Math.round(settings.infillPct)}%`;
  if (settings.supports === 'none') {
    proc.enable_support = '0';
  } else {
    proc.enable_support = '1';
    proc.support_type = settings.advanced?.support_type && !/manual/.test(settings.advanced.support_type) ? settings.advanced.support_type : 'tree(auto)';
    proc.support_on_build_plate_only = settings.supports === 'bed' ? '1' : '0';
  }
  machine.printer_settings_id = machine.name;
  // The GUI skips this check for Bambu printers but the CLI doesn't; with
  // relative extrusion a reset each layer is harmless and keeps it happy.
  if (!/G92 E0/.test(`${machine.layer_change_gcode || ''}${machine.before_layer_change_gcode || ''}`)) {
    machine.before_layer_change_gcode = `${machine.before_layer_change_gcode || ''}\nG92 E0`.trim();
  }
  proc.print_settings_id = proc.name;
  filament.filament_settings_id = [filament.name];
  const out = { machine, process: proc, filament };
  applyAdvanced(out, settings.advanced);
  // Painted support enforcers: make sure supports are on to use them. With
  // supports otherwise off, only the painted spots get support.
  if (opts.paintedEnforcers && settings.supports === 'none') {
    proc.enable_support = '1';
    proc.support_type = /normal/.test(proc.support_type || '') ? 'normal(manual)' : 'tree(manual)';
  } else if (settings.supports !== 'none' && settings.advanced?.support_type) {
    proc.support_type = settings.advanced.support_type;
  }
  return { machine, process: proc, filament, names: { process: processName, filament: fil.name, exactFilament: fil.exact } };
}

// ---------- G-code summary ----------

function parseDuration(s) {
  let t = 0;
  for (const [, n, u] of s.matchAll(/(\d+)\s*([dhms])/g)) t += Number(n) * { d: 86400, h: 3600, m: 60, s: 1 }[u];
  return t;
}

export function summarizeGcode(text) {
  const get = (re) => { const m = text.match(re); return m ? m[1] : null; };
  const grams = parseFloat(get(/total filament used \[g\]\s*=\s*([\d.]+)/) || get(/filament used \[g\]\s*=\s*([\d.]+)/) || '0');
  const mm = parseFloat(get(/filament used \[mm\]\s*=\s*([\d.]+)/) || '0');
  const time = get(/estimated printing time \(normal mode\)\s*=\s*([^\n]+)/) || get(/model printing time:\s*([^;\n]+)/);
  return {
    layers: Number(get(/total layer number:\s*(\d+)/) || 0) || null,
    heightMm: parseFloat(get(/max_z_height:\s*([\d.]+)/) || '0') || null,
    grams: Math.round(grams * 10) / 10,
    // Per filament (AMS), in the project's filament order.
    gramsPer: (get(/;\s*filament used \[g\]\s*=\s*([\d., ]+)/) || '').split(',').map((v) => Math.round(parseFloat(v) * 10) / 10).filter((v) => Number.isFinite(v)),
    filamentMm: Math.round(mm),
    seconds: time ? parseDuration(time) : null,
  };
}

// Toolpath outline for previews: per layer, the extruding moves as
// polylines, thinned so a whole model stays under ~40k points.
export function previewFromGcode(text, maxPoints = 40000) {
  const layers = [];
  let cur = null, x = 0, y = 0, z = 0, e = 0, rel = false, line = null, type = '';
  const lines = text.split('\n');
  for (const raw of lines) {
    if (raw.startsWith(';LAYER_CHANGE') || raw.startsWith(';LAYER:')) {
      cur = { z: 0, paths: [] }; layers.push(cur); line = null; continue;
    }
    if (raw.startsWith(';TYPE:')) { type = raw.slice(6).trim(); line = null; continue; }
    if (raw.startsWith('M83')) rel = true; else if (raw.startsWith('M82')) rel = false;
    if (!(raw.startsWith('G1 ') || raw.startsWith('G0 ') || raw.startsWith('G2 ') || raw.startsWith('G3 '))) {
      if (raw.startsWith('G92')) { const m = raw.match(/E(-?[\d.]+)/); if (m) e = parseFloat(m[1]); }
      continue;
    }
    const code = raw.split(';')[0];
    let nx = x, ny = y, ne = null;
    for (const m of code.matchAll(/([XYZE])(-?[\d.]+)/g)) {
      const v = parseFloat(m[2]);
      if (m[1] === 'X') nx = v; else if (m[1] === 'Y') ny = v; else if (m[1] === 'Z') z = v; else ne = v;
    }
    const extruding = ne !== null && (rel ? ne > 0 : ne > e) && (nx !== x || ny !== y);
    if (ne !== null && !rel) e = ne;
    if (cur && extruding && !/Custom|Skirt|Brim|Prime|Wipe/i.test(type)) {
      if (!cur.z) cur.z = z;
      if (!line) { line = [x, y]; cur.paths.push(line); }
      line.push(nx, ny);
    } else line = null;
    x = nx; y = ny;
  }
  const kept = layers.filter((l) => l.paths.length);
  const total = kept.reduce((a, l) => a + l.paths.reduce((b, p) => b + p.length / 2, 0), 0);
  const step = Math.max(1, Math.ceil(total / maxPoints));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const out = kept.map((l) => ({
    z: Math.round(l.z * 100) / 100,
    paths: l.paths.map((p) => {
      const q = [];
      for (let i = 0; i < p.length; i += 2 * step) q.push(Math.round(p[i] * 10) / 10, Math.round(p[i + 1] * 10) / 10);
      const lx = p[p.length - 2], ly = p[p.length - 1];
      if (q[q.length - 2] !== lx || q[q.length - 1] !== ly) q.push(Math.round(lx * 10) / 10, Math.round(ly * 10) / 10);
      for (let i = 0; i < q.length; i += 2) {
        minX = Math.min(minX, q[i]); maxX = Math.max(maxX, q[i]);
        minY = Math.min(minY, q[i + 1]); maxY = Math.max(maxY, q[i + 1]);
      }
      return q;
    }).filter((q) => q.length >= 4),
  }));
  return { layers: out, bounds: out.length ? { minX, minY, maxX, maxY, maxZ: out[out.length - 1].z } : null };
}

// Fewer points for small screens: keeps every path's ends, drops points
// in between evenly. The stored preview is detailed enough for the 3D view.
export function thinPreview(preview, maxPoints = 40000) {
  if (!preview?.layers) return preview;
  const total = preview.layers.reduce((a, l) => a + l.paths.reduce((b, p) => b + p.length / 2, 0), 0);
  const step = Math.ceil(total / maxPoints);
  if (step <= 1) return preview;
  return {
    ...preview,
    layers: preview.layers.map((l) => ({
      z: l.z,
      paths: l.paths.map((p) => {
        const q = [];
        for (let i = 0; i < p.length; i += 2 * step) q.push(p[i], p[i + 1]);
        const lx = p[p.length - 2], ly = p[p.length - 1];
        if (q[q.length - 2] !== lx || q[q.length - 1] !== ly) q.push(lx, ly);
        return q;
      }).filter((q) => q.length >= 4),
    })),
  };
}

// ---------- running a slice ----------

function run(bin, args, { timeoutMs = 10 * 60_000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' } });
    let tail = '';
    const take = (d) => {
      const s = d.toString();
      tail = (tail + s).slice(-6000);
      if (onLine) for (const l of s.split('\n')) if (l.trim()) onLine(l);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Slicing took too long and was stopped')); }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, tail }); });
  });
}

function safeName(name) {
  const base = String(name || 'model').replace(/(\.gcode)?\.(stl|3mf|obj)$/i, '').replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '_');
  return (base || 'model').slice(0, 60);
}

export class Slicer {
  constructor({ dataDir, orca = findOrca(), maxJobs = 30 }) {
    this.orca = orca;
    this.dir = path.join(dataDir, 'slices');
    fs.mkdirSync(this.dir, { recursive: true });
    this.file = path.join(this.dir, 'jobs.json');
    this.maxJobs = maxJobs;
    this.jobs = [];
    try { this.jobs = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none yet */ }
    // Jobs that were running when the bridge stopped can't finish.
    for (const j of this.jobs) if (j.state === 'slicing' || j.state === 'queued') { j.state = 'failed'; j.error = 'The bridge restarted during slicing'; }
    this.queue = Promise.resolve();
    this.dataDir = dataDir;
    if (!this.orca) this.refresh();
  }

  // This printer's own values for the extra settings, for the app to show.
  defaults(brand, settings, model = null) {
    if (!this.orca) return {};
    return advancedDefaults(buildProfiles(this.orca.profiles, brand, settings, { model }));
  }

  // Looks again, e.g. after OrcaSlicer was installed while the bridge ran.
  refresh() {
    this.orca = findOrca(process.env, [path.join(orcaHome(this.dataDir), process.platform === 'win32' ? 'orca-slicer.exe' : 'bin/orca-slicer')]);
    return !!this.orca;
  }

  available() {
    if (!this.orca) this.refresh();
    return this.orca ? { ok: true, profiles: Object.keys(MACHINES) } : {
      ok: false,
      reason: 'The slicer isn\'t installed on your computer yet. On the computer, open the Spoolink setup page and press "Install slicer".',
    };
  }

  save() {
    this.jobs = this.jobs.slice(-this.maxJobs);
    const keep = new Set(this.jobs.map((j) => j.id));
    for (const f of fs.readdirSync(this.dir)) {
      const id = f.split('.')[0];
      if (f !== 'jobs.json' && !keep.has(id)) fs.rmSync(path.join(this.dir, f), { force: true, recursive: true });
    }
    fs.writeFileSync(this.file, JSON.stringify(this.jobs, null, 1));
  }

  list(filter = {}) {
    return this.jobs.filter((j) => (!filter.modelId || j.modelId === filter.modelId)).slice().reverse();
  }
  get(id) { return this.jobs.find((j) => j.id === id) || null; }
  outputPath(job) { return path.join(this.dir, `${job.id}.${job.output === '3mf' ? 'gcode.3mf' : 'gcode'}`); }
  gcodePath(job) { return path.join(this.dir, `${job.id}.gcode`); }
  previewPath(job) { return path.join(this.dir, `${job.id}.preview.json`); }

  // Queue a slice. Returns the job straight away; it fills in as it runs.
  start({ stlPath, model, projectId, printer, paintPath = null }) {
    if (!this.orca) throw Object.assign(new Error(this.available().reason), { status: 501 });
    const brand = printer.brand;
    if (!MACHINES[brand]) throw Object.assign(new Error(`Slicing isn't set up for ${brand} printers yet`), { status: 400 });
    const s = model.settings;
    const job = {
      id: crypto.randomBytes(6).toString('hex'),
      projectId, modelId: model.id, modelName: model.name,
      printerId: printer.id, printerName: printer.name, brand,
      printerModel: printer.model || null,
      settings: { ...s },
      output: MACHINES[brand].output,
      fileName: `${safeName(model.name)}_${String(s.layerHeight).replace('.', '')}mm_${s.material.replace(/\W/g, '')}.gcode`,
      state: 'queued', progress: 0, message: 'Waiting to slice',
      createdAt: new Date().toISOString(),
      summary: null, error: null, profiles: null,
    };
    this.jobs.push(job);
    this.save();
    this.queue = this.queue.then(() => this.#slice(job, stlPath, paintPath)).catch(() => {});
    return job;
  }

  async #slice(job, stlPath, paintPath = null) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-'));
    try {
      job.state = 'slicing'; job.message = 'Preparing profiles'; job.progress = 0.05;
      let paint = null;
      try { if (paintPath && fs.existsSync(paintPath)) paint = new Uint8Array(fs.readFileSync(paintPath)); } catch { /* none */ }
      if (paint && !paint.some((v) => v)) paint = null;
      job.painted = !!paint;
      const prof = buildProfiles(this.orca.profiles, job.brand, job.settings, { paintedEnforcers: !!paint && paint.includes(1), model: job.printerModel });
      job.profiles = prof.names;
      const files = {};
      for (const k of ['machine', 'process', 'filament']) {
        files[k] = path.join(work, `${k}.json`);
        fs.writeFileSync(files[k], JSON.stringify(prof[k]));
      }
      const outDir = path.join(work, 'out');
      fs.mkdirSync(outDir);
      const copies = Math.max(1, Math.min(20, job.settings.copies || 1));
      const scale = (job.settings.scalePct || 100) / 100;
      // A spot picked with Move is kept as is; otherwise the slicer arranges.
      const pos = copies === 1 && job.settings.position ? job.settings.position : null;
      job.placed = !!pos;
      const args = [
        '--slice', '0',
        '--load-settings', `${files.machine};${files.process}`,
        '--load-filaments', files.filament,
        '--arrange', pos ? '0' : '1',
        '--outputdir', outDir,
      ];
      if (job.output === '3mf') args.push('--export-3mf', 'plate.gcode.3mf');
      if (paint || pos) {
        let tris = readTriangles(stlPath);
        if (paint && paint.length !== tris.length / 9) throw new Error('The support painting no longer matches this model. Open it in full screen and paint again.');
        if (pos) tris = placeTriangles(tris, scale, pos.x, pos.y);
        if (paint) {
          // Painted supports travel in a 3MF; copies go in as separate objects.
          const mf = path.join(work, 'model.3mf');
          write3mf(mf, tris, paint, { copies, scale: pos ? 1 : scale, name: job.modelName });
          args.push(mf);
        } else {
          const placed = path.join(work, 'model.stl');
          writeTrianglesStl(placed, tris);
          args.push(placed);
        }
      } else {
        if (scale !== 1) {
          const scaled = path.join(work, 'model.stl');
          writeScaledStl(stlPath, scaled, scale);
          stlPath = scaled;
        }
        for (let i = 0; i < copies; i++) args.push(stlPath);
      }
      job.message = 'Slicing'; job.progress = 0.15;
      const { code, tail } = await run(this.orca.bin, args, {
        onLine: (l) => { if (/slicing|gcode|export/i.test(l)) job.progress = Math.min(0.9, job.progress + 0.02); },
      });
      let result = null;
      try { result = JSON.parse(fs.readFileSync(path.join(outDir, 'result.json'), 'utf8')); } catch { /* none */ }
      const gcode = path.join(outDir, 'plate_1.gcode');
      if (code !== 0 || !fs.existsSync(gcode)) {
        const why = result?.error_string && result.error_string !== 'Success.' ? result.error_string : (tail.match(/\[error\][^\n]*/g) || []).slice(-1)[0] || `OrcaSlicer exited with ${code}`;
        throw new Error(friendlyError(why));
      }
      fs.copyFileSync(gcode, this.gcodePath(job));
      if (job.output === '3mf') {
        const mf = path.join(outDir, 'plate.gcode.3mf');
        if (!fs.existsSync(mf)) throw new Error('OrcaSlicer did not write the print file');
        fs.copyFileSync(mf, this.outputPath(job));
      }
      job.message = 'Building preview'; job.progress = 0.95;
      const text = fs.readFileSync(gcode, 'utf8');
      job.summary = summarizeGcode(text);
      const warn = result?.sliced_plates?.[0]?.warning_message;
      if (warn) job.warning = warn;
      fs.writeFileSync(this.previewPath(job), JSON.stringify(previewFromGcode(text, 150000)));
      job.state = 'done'; job.progress = 1; job.message = 'Ready to print';
      job.finishedAt = new Date().toISOString();
      try { job.onDone?.(job); } catch { /* not important */ }
      delete job.onDone;
    } catch (err) {
      job.state = 'failed'; job.error = err.message || String(err); job.message = 'Slicing failed';
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      this.save();
    }
  }

  // A plate that was already sliced in Bambu Studio, OrcaSlicer or
  // ElegooSlicer (from a 3MF). It is printed as it is.
  addReady({ text, sourceFile, platePath, filaments = [], modelId, modelName, projectId, brand, printer, printerModel = null }) {
    if (!brand) throw new Error('could not tell which printer it was sliced for');
    const job = {
      id: crypto.randomBytes(6).toString('hex'),
      projectId, modelId, modelName,
      printerId: printer?.id || null, printerName: printer?.name || printerModel || (brand === 'bambu' ? 'Bambu Lab' : 'Elegoo'), brand,
      settings: null, presliced: true, printerModel,
      plate: platePath || 'Metadata/plate_1.gcode',
      filaments,
      output: brand === 'bambu' ? '3mf' : 'gcode',
      fileName: `${safeName(modelName)}.gcode`,
      state: 'done', progress: 1, message: 'Ready to print',
      createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
      summary: summarizeGcode(text), error: null, profiles: null,
    };
    fs.writeFileSync(this.gcodePath(job), text);
    if (job.output === '3mf') fs.copyFileSync(sourceFile, this.outputPath(job));
    fs.writeFileSync(this.previewPath(job), JSON.stringify(previewFromGcode(text, 150000)));
    this.jobs.push(job);
    this.save();
    return job;
  }

  remove(id) {
    const i = this.jobs.findIndex((j) => j.id === id);
    if (i < 0) return false;
    if (this.jobs[i].state === 'slicing') throw Object.assign(new Error('This slice is still running'), { status: 409 });
    this.jobs.splice(i, 1);
    this.save();
    return true;
  }
}

function friendlyError(s) {
  if (/outside|out of the build|exceed/i.test(s)) return 'The model doesn\'t fit on the bed at this scale. Try a smaller scale or fewer copies.';
  if (/no object is fully inside/i.test(s)) return 'Part of the model hangs off the plate. Use Move to bring it back onto the plate, or press Center.';
  if (/empty layer|nothing to be sliced|no object/i.test(s)) return 'Nothing to slice. The model may be empty or too small at this scale.';
  return s.replace(/^\[error\]\s*/, '').slice(0, 300);
}
