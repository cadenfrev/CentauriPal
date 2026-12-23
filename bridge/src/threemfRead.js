// Reads 3MF files: plain ones, and Bambu Studio / OrcaSlicer projects.
//
// All printable objects are put together, each where the project placed
// it, into one mesh for the preview, the tools and Spoolink's slicer.
// A project that was already sliced (a .gcode.3mf, or a project saved
// after slicing) also carries the print file for its first plate, which
// can be printed as it is.
import zlib from 'node:zlib';

// ---------- zip ----------
export function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw Object.assign(new Error('This 3MF file is damaged (it is not a zip file).'), { status: 400 });
  let count = buf.readUInt16LE(eocd + 10);
  let cd = buf.readUInt32LE(eocd + 16);
  // Zip64: large projects
  if (cd === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20;
    if (loc >= 0 && buf.readUInt32LE(loc) === 0x07064b50) {
      const z = Number(buf.readBigUInt64LE(loc + 8));
      count = Number(buf.readBigUInt64LE(z + 32));
      cd = Number(buf.readBigUInt64LE(z + 48));
    }
  }
  const entries = new Map();
  let p = cd;
  for (let n = 0; n < count && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10);
    let csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    let off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    // Zip64 sizes/offsets live in the extra field.
    if (csize === 0xffffffff || off === 0xffffffff) {
      let x = p + 46 + nlen;
      const end = x + xlen;
      while (x + 4 <= end) {
        const id = buf.readUInt16LE(x), len = buf.readUInt16LE(x + 2);
        if (id === 1) {
          let q = x + 4;
          if (buf.readUInt32LE(p + 24) === 0xffffffff) q += 8; // uncompressed size
          if (csize === 0xffffffff) { csize = Number(buf.readBigUInt64LE(q)); q += 8; }
          if (off === 0xffffffff) { off = Number(buf.readBigUInt64LE(q)); }
        }
        x += 4 + len;
      }
    }
    entries.set(name.replace(/^\/+/, ''), { method, csize, off });
    p += 46 + nlen + xlen + clen;
  }
  const read = (name) => {
    const e = entries.get(String(name).replace(/^\/+/, ''));
    if (!e) return null;
    const lnlen = buf.readUInt16LE(e.off + 26), lxlen = buf.readUInt16LE(e.off + 28);
    const start = e.off + 30 + lnlen + lxlen;
    const raw = buf.subarray(start, start + e.csize);
    if (e.method === 0) return Buffer.from(raw);
    if (e.method === 8) return zlib.inflateRawSync(raw);
    throw Object.assign(new Error('This 3MF file uses a compression Spoolink cannot read.'), { status: 400 });
  };
  return { names: [...entries.keys()], read };
}

// ---------- model XML ----------
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`(?:^|\\s)(?:[\\w-]+:)?${name}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
};
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function parseTransform(s) {
  if (!s) return IDENTITY;
  const v = s.trim().split(/\s+/).map(Number);
  return v.length === 12 && v.every(Number.isFinite) ? v : IDENTITY;
}
// 3MF matrices: point' = [x y z 1] * M, with M given row by row (3 columns).
function mul(a, b) {
  const r = new Array(12);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 3; j++) {
      let s = (i === 3 ? b[9 + j] : 0);
      for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
  }
  return r;
}
const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

function parseModelFile(xml) {
  const unit = UNITS[attr(xml.match(/<model\b[^>]*>/)?.[0] || '', 'unit') || 'millimeter'] || 1;
  const objects = new Map();
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  let m;
  while ((m = objRe.exec(xml))) {
    const id = attr(m[1], 'id');
    const body = m[2];
    const o = { mesh: null, components: [] };
    const meshM = body.match(/<mesh\b[^>]*>([\s\S]*?)<\/mesh>/);
    if (meshM) {
      const verts = [];
      const vRe = /<vertex\b([^>]*?)\/?>/g;
      let v;
      while ((v = vRe.exec(meshM[1]))) verts.push(+attr(v[1], 'x'), +attr(v[1], 'y'), +attr(v[1], 'z'));
      const tris = [];
      const tRe = /<triangle\b([^>]*?)\/?>/g;
      let t;
      while ((t = tRe.exec(meshM[1]))) tris.push(+attr(t[1], 'v1'), +attr(t[1], 'v2'), +attr(t[1], 'v3'));
      o.mesh = { verts: Float64Array.from(verts), tris: Uint32Array.from(tris) };
    }
    const cRe = /<component\b([^>]*?)\/?>/g;
    let c;
    while ((c = cRe.exec(body))) o.components.push({ objectid: attr(c[1], 'objectid'), path: attr(c[1], 'path'), transform: parseTransform(attr(c[1], 'transform')) });
    objects.set(id, o);
  }
  const items = [];
  const build = xml.match(/<build\b[^>]*>([\s\S]*?)<\/build>/);
  if (build) {
    const iRe = /<item\b([^>]*?)\/?>/g;
    let it;
    while ((it = iRe.exec(build[1]))) {
      if (attr(it[1], 'printable') === '0') continue;
      items.push({ objectid: attr(it[1], 'objectid'), path: attr(it[1], 'path'), transform: parseTransform(attr(it[1], 'transform')) });
    }
  }
  return { objects, items, unit };
}

// ---------- the whole file ----------
export function readThreeMf(buf) {
  const zip = unzip(buf);
  const rels = zip.read('_rels/.rels')?.toString('utf8') || '';
  const root = (rels.match(/Target="([^"]+)"[^>]*Type="[^"]*3dmodel"/) || rels.match(/Type="[^"]*3dmodel"[^>]*Target="([^"]+)"/) || [])[1] || '3D/3dmodel.model';
  const files = new Map();
  const file = (name) => {
    const key = String(name || root).replace(/^\/+/, '');
    if (!files.has(key)) {
      const data = zip.read(key);
      files.set(key, data ? parseModelFile(data.toString('utf8')) : null);
    }
    return files.get(key);
  };
  const main = file(root);
  if (!main) throw Object.assign(new Error('This 3MF file has no 3D model in it.'), { status: 400 });

  const out = [];
  let objectsCount = 0;
  const emit = (mesh, M) => {
    const { verts, tris } = mesh;
    for (let i = 0; i < tris.length; i++) {
      const k = tris[i] * 3;
      const x = verts[k], y = verts[k + 1], z = verts[k + 2];
      out.push(x * M[0] + y * M[3] + z * M[6] + M[9], x * M[1] + y * M[4] + z * M[7] + M[10], x * M[2] + y * M[5] + z * M[8] + M[11]);
    }
  };
  const walk = (fname, id, M, depth) => {
    if (depth > 16) return;
    const f = file(fname);
    const o = f?.objects.get(id);
    if (!o) return;
    if (o.mesh && o.mesh.tris.length) emit(o.mesh, M);
    for (const c of o.components) walk(c.path || fname, c.objectid, mul(c.transform, M), depth + 1);
  };
  // Bambu Studio / OrcaSlicer projects can have several plates side by
  // side. Take the objects on the first plate only.
  const plateObjects = firstPlateObjects(zip.read('Metadata/model_settings.config')?.toString('utf8'));
  let items = main.items;
  if (plateObjects) {
    const onPlate = items.filter((it) => plateObjects.has(String(it.objectid)));
    if (onPlate.length) items = onPlate;
  }
  for (const it of items) { objectsCount++; walk(it.path || root, it.objectid, it.transform, 0); }
  // Units apply to positions too, so scale at the end.
  if (main.unit !== 1) for (let i = 0; i < out.length; i++) out[i] *= main.unit;
  if (!out.length) throw Object.assign(new Error('This 3MF file has no printable objects in it.'), { status: 400 });

  // A sliced plate, if the project carries one.
  const plates = zip.names.filter((n) => /^Metadata\/plate_\d+\.gcode$/i.test(n)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const modelPlates = new Set(zip.names.filter((n) => /^Metadata\/plate_\d+\.(png|json)$/i.test(n)).map((n) => n.match(/plate_(\d+)/i)[1])).size;
  let gcode = null;
  if (plates.length) gcode = zip.read(plates[0]);
  // Filaments the sliced plate uses, from slice_info.config.
  let filaments = [];
  const sliceInfo = zip.read('Metadata/slice_info.config')?.toString('utf8') || '';
  if (plates.length) {
    const want = plates[0].match(/plate_(\d+)/i)[1];
    const block = [...sliceInfo.matchAll(/<plate>([\s\S]*?)<\/plate>/g)].map((m) => m[1]).find((b) => new RegExp(`key="index"\\s+value="${want}"`).test(b)) || sliceInfo;
    filaments = [...block.matchAll(/<filament\b([^>]*)\/?>/g)].map((m) => ({ id: Number(attr(m[1], 'id')) || 1, type: attr(m[1], 'type') || '', color: attr(m[1], 'color') || '' }));
  }

  return {
    triangles: Float32Array.from(out),
    objects: objectsCount,
    plates: Math.max(plates.length, modelPlates, (zip.read('Metadata/model_settings.config')?.toString('utf8').match(/<plate>/g) || []).length, 1),
    slicedPlates: plates.length,
    gcode,
    platePath: plates[0] || null,
    filaments,
    // Which slicer made it (for the notes).
    app: (zip.read('3D/3dmodel.model')?.toString('utf8', 0, 4000).match(/name="Application"[^>]*>([^<]*)</) || [])[1] || null,
  };
}

function firstPlateObjects(cfg) {
  if (!cfg) return null;
  const plates = [...cfg.matchAll(/<plate>([\s\S]*?)<\/plate>/g)].map((m) => m[1]);
  if (plates.length < 2) return null;
  const byId = plates.map((p) => ({ id: Number((p.match(/key="plater_id"\s+value="(\d+)"/) || [])[1] || 0), objs: new Set([...p.matchAll(/key="object_id"\s+value="(\d+)"/g)].map((m) => m[1])) }));
  byId.sort((a, b) => a.id - b.id);
  return byId.find((p) => p.objs.size)?.objs || null;
}

// What printer a sliced plate was made for, from the G-code header.
export function gcodePrinter(text) {
  const head = text.slice(0, 200_000) + text.slice(-60_000);
  const model = (head.match(/^;\s*printer_model\s*[:=]\s*(.+)$/m) || head.match(/^;\s*printer_settings_id\s*[:=]\s*(.+)$/m) || [])[1]?.trim() || '';
  const brand = /bambu/i.test(model) ? 'bambu' : /elegoo|centauri/i.test(model) ? 'elegoo' : null;
  return { model, brand };
}

// Whether a plate sliced for `printerModel` (from its G-code) suits this
// printer. A1 and A1 mini, or A1 and P1S, are different machines.
export function sameMachine(printer, printerModel) {
  const norm = (v) => String(v || '').toLowerCase().replace(/bambu\s*lab|elegoo|\(.*?\)|nozzle|[\d.]+\s*mm/g, '').replace(/\s+/g, ' ').trim();
  const want = norm(printerModel);
  const have = norm(printer?.model || (printer?.brand === 'elegoo' ? 'Centauri Carbon' : ''));
  return !want || !have || want === have;
}
