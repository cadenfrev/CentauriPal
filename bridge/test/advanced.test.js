import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { applyAdvanced, cleanAdvanced } from '../src/advanced.js';
import { write3mf } from '../src/threemf.js';

test('advanced settings keep only known keys in range', () => {
  const a = cleanAdvanced({}, { wall_loops: 99, nozzle_temperature: '215', sparse_infill_pattern: 'gyroid', bogus: 1, ironing_type: 'nope', spiral_mode: 1 });
  assert.deepEqual(a, { wall_loops: 20, nozzle_temperature: 215, sparse_infill_pattern: 'gyroid', spiral_mode: true });
  assert.deepEqual(cleanAdvanced(a, { wall_loops: null }), { nozzle_temperature: 215, sparse_infill_pattern: 'gyroid', spiral_mode: true });
});

test('advanced settings land in the right profile', () => {
  const prof = { process: { wall_loops: '2' }, filament: { nozzle_temperature: ['220'], textured_plate_temp: ['60'], hot_plate_temp: ['55'] }, machine: {} };
  applyAdvanced(prof, { wall_loops: 4, nozzle_temperature: 230, textured_plate_temp: 65, only_one_wall_top: false });
  assert.equal(prof.process.wall_loops, '4');
  assert.equal(prof.process.only_one_wall_top, '0');
  assert.deepEqual(prof.filament.nozzle_temperature, ['230']);
  assert.deepEqual(prof.filament.textured_plate_temp, ['65']);
  assert.deepEqual(prof.filament.hot_plate_temp, ['65']);
});

test('3MF carries support painting per triangle', () => {
  const tris = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0, 0, 0, 0, 10, 0, 10, 0]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), '3mf-')), 'm.3mf');
  write3mf(file, tris, new Uint8Array([1, 2, 0, 0]), { copies: 2 });
  const buf = fs.readFileSync(file);
  // Find the model part and inflate it.
  const name = Buffer.from('3D/3dmodel.model');
  const at = buf.indexOf(name);
  const local = at - 30;
  const csize = buf.readUInt32LE(local + 18);
  const xml = zlib.inflateRawSync(buf.subarray(at + name.length, at + name.length + csize)).toString();
  assert.match(xml, /paint_supports="4"/);
  assert.match(xml, /paint_supports="8"/);
  assert.equal((xml.match(/<object /g) || []).length, 2);
  assert.equal((xml.match(/<vertex /g) || []).length, 8); // 4 shared vertices per copy
});
