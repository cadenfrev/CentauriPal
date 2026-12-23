// Writes a plain 3MF that OrcaSlicer reads, with support painting on its
// triangles. Used when a model has painted support enforcers or blockers,
// which an STL can't carry.
//
// Painting is per whole triangle: OrcaSlicer's "paint_supports" attribute
// is a serialized triangle tree, and for a triangle that isn't split it is
// one hex digit, the state times four: "4" enforce, "8" block.
import fs from 'node:fs';
import zlib from 'node:zlib';

const PAINT = { 1: '4', 2: '8' };

function crc32(buf) {
  if (zlib.crc32) return zlib.crc32(buf) >>> 0;
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Minimal zip writer (deflate) for the few files a 3MF needs.
export function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name);
    const body = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(0, 12); central.writeUInt32LE(crc, 16); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, body);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

// tris: Float32Array (9 per triangle); paint: Uint8Array (0, 1 enforce, 2 block) or null.
export function write3mf(dest, tris, paint, { copies = 1, scale = 1, name = 'model' } = {}) {
  const n = tris.length / 9;
  // Share identical vertices so OrcaSlicer sees a closed mesh.
  const index = new Map();
  const verts = [];
  const faces = new Uint32Array(n * 3);
  for (let i = 0; i < n * 3; i++) {
    const x = tris[i * 3] * scale, y = tris[i * 3 + 1] * scale, z = tris[i * 3 + 2] * scale;
    const key = `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
    let id = index.get(key);
    if (id === undefined) { id = verts.length / 3; index.set(key, id); verts.push(x, y, z); }
    faces[i] = id;
  }
  const v = [];
  for (let i = 0; i < verts.length; i += 3) v.push(`<vertex x="${verts[i]}" y="${verts[i + 1]}" z="${verts[i + 2]}"/>`);
  const t = [];
  for (let i = 0; i < n; i++) {
    const a = faces[i * 3], b = faces[i * 3 + 1], c = faces[i * 3 + 2];
    if (a === b || b === c || a === c) continue; // collapsed
    const p = paint && PAINT[paint[i]];
    t.push(`<triangle v1="${a}" v2="${b}" v3="${c}"${p ? ` paint_supports="${p}"` : ''}/>`);
  }
  const mesh = `<mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh>`;
  const k = Math.max(1, Math.min(20, copies));
  const safe = String(name).replace(/[<>&"]/g, '');
  const objects = Array.from({ length: k }, (_, i) => `<object id="${i + 1}" name="${safe}${k > 1 ? ` ${i + 1}` : ''}" type="model">${mesh}</object>`).join('');
  const items = Array.from({ length: k }, (_, i) => `<item objectid="${i + 1}"/>`).join('');
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objects}</resources><build>${items}</build></model>`;
  const types = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  fs.writeFileSync(dest, zip([
    { name: '[Content_Types].xml', data: Buffer.from(types) },
    { name: '_rels/.rels', data: Buffer.from(rels) },
    { name: '3D/3dmodel.model', data: Buffer.from(model) },
  ]));
}
