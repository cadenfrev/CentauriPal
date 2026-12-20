// Reads an STL file (binary or ASCII) just far enough to get its size in mm.
import fs from 'node:fs';

export function stlBounds(file) {
  const buf = fs.readFileSync(file);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const add = (x, y, z) => {
    if (x < min[0]) min[0] = x; if (y < min[1]) min[1] = y; if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x; if (y > max[1]) max[1] = y; if (z > max[2]) max[2] = z;
  };
  const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length >= 84 && 84 + count * 50 === buf.length) {
    for (let i = 0; i < count; i++) {
      const o = 84 + i * 50 + 12;
      for (let v = 0; v < 3; v++) add(buf.readFloatLE(o + v * 12), buf.readFloatLE(o + v * 12 + 4), buf.readFloatLE(o + v * 12 + 8));
    }
  } else {
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    const text = buf.toString('latin1');
    let m;
    while ((m = re.exec(text))) add(+m[1], +m[2], +m[3]);
  }
  if (!Number.isFinite(min[0])) return null;
  const r = (n) => Math.round(n * 100) / 100;
  return { x: r(max[0] - min[0]), y: r(max[1] - min[1]), z: r(max[2] - min[2]) };
}

// Writes a scaled copy of an STL as binary. OrcaSlicer's own --scale
// option crashes when run headless, so the bridge scales the mesh itself.
export function writeScaledStl(src, dest, factor) {
  const buf = fs.readFileSync(src);
  const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length >= 84 && 84 + count * 50 === buf.length) {
    const out = Buffer.from(buf);
    for (let i = 0; i < count; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) out.writeFloatLE(buf.readFloatLE(o + k * 4) * factor, o + k * 4);
    }
    fs.writeFileSync(dest, out);
    return;
  }
  const tris = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  const text = buf.toString('latin1');
  let m, cur = [];
  while ((m = re.exec(text))) {
    cur.push(+m[1] * factor, +m[2] * factor, +m[3] * factor);
    if (cur.length === 9) { tris.push(cur); cur = []; }
  }
  const out = Buffer.alloc(84 + tris.length * 50);
  out.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => { for (let k = 0; k < 9; k++) out.writeFloatLE(t[k], 84 + i * 50 + 12 + k * 4); });
  fs.writeFileSync(dest, out);
}

// All triangles of an STL as a flat Float32Array (9 numbers each), in file
// order, the same order the app's viewer uses for painting.
export function readTriangles(file) {
  const buf = fs.readFileSync(file);
  const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length >= 84 && 84 + count * 50 === buf.length) {
    const out = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) out[i * 9 + k] = buf.readFloatLE(o + k * 4);
    }
    return out;
  }
  const vals = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  const text = buf.toString('latin1');
  let m;
  while ((m = re.exec(text))) vals.push(+m[1], +m[2], +m[3]);
  return new Float32Array(vals.slice(0, Math.floor(vals.length / 9) * 9));
}

export function triangleCount(file) {
  const buf = fs.readFileSync(file);
  const count = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (buf.length >= 84 && 84 + count * 50 === buf.length) return count;
  return Math.floor((buf.toString('latin1').match(/vertex\s/g) || []).length / 3);
}

// Scales triangles and puts the model's footprint centre at (x, y) on the
// plate with its bottom at z = 0. Plate coordinates start at the front-left
// corner, the way the printer counts them.
export function placeTriangles(tris, scale, x, y) {
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity;
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i] * scale, b = tris[i + 1] * scale, c = tris[i + 2] * scale;
    if (a < mnx) mnx = a; if (a > mxx) mxx = a;
    if (b < mny) mny = b; if (b > mxy) mxy = b;
    if (c < mnz) mnz = c;
  }
  const dx = x - (mnx + mxx) / 2, dy = y - (mny + mxy) / 2;
  const out = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    out[i] = tris[i] * scale + dx;
    out[i + 1] = tris[i + 1] * scale + dy;
    out[i + 2] = tris[i + 2] * scale - mnz;
  }
  return out;
}

export function writeTrianglesStl(dest, tris) {
  const n = tris.length / 9;
  const out = Buffer.alloc(84 + n * 50);
  out.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out.writeFloatLE(tris[i * 9 + k], 84 + i * 50 + 12 + k * 4);
  fs.writeFileSync(dest, out);
}
