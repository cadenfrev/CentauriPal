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
