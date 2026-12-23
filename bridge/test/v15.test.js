import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import Busboy from 'busboy';
import { flatten, summarizeGcode, previewFromGcode, buildProfiles } from '../src/slicer.js';
import { writeScaledStl, stlBounds } from '../src/stl.js';
import { uploadElegoo } from '../src/upload.js';
import { newPrediction, updatePrediction, isFailing, riskLevel, postProcess } from '../src/detector.js';
import { cleanAlertSettings, Watcher } from '../src/watch.js';
import { normalizeBambu } from '../src/drivers/bambu.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'v15-'));

test('profiles flatten through their inherits chain, nearest wins', () => {
  const by = new Map([
    ['base', { name: 'base', type: 'process', a: 1, b: 1 }],
    ['mid', { name: 'mid', type: 'process', inherits: 'base', b: 2, c: 2 }],
    ['top', { name: 'top', type: 'process', inherits: 'mid', c: 3 }],
  ]);
  const f = flatten(by, 'top');
  assert.deepEqual([f.a, f.b, f.c, f.inherits, f.from], [1, 2, 3, undefined, 'system']);
  assert.throws(() => flatten(by, 'nope'), /not found/);
});

test('saved model settings land in the profiles', () => {
  const dir = tmp();
  const w = (sub, j) => { fs.mkdirSync(path.join(dir, 'Elegoo', sub), { recursive: true }); fs.writeFileSync(path.join(dir, 'Elegoo', sub, `${j.name}.json`), JSON.stringify(j)); };
  w('machine', { type: 'machine', name: 'Elegoo Centauri Carbon 0.4 nozzle', layer_change_gcode: ';x' });
  w('process', { type: 'process', name: '0.20mm Standard @Elegoo CC 0.4 nozzle', layer_height: '0.2' });
  w('process', { type: 'process', name: '0.12mm Fine @Elegoo CC 0.4 nozzle', layer_height: '0.12' });
  w('filament', { type: 'filament', name: 'Elegoo PLA @ECC' });
  w('filament', { type: 'filament', name: 'Elegoo PETG PRO @ECC' });
  const p = buildProfiles(dir, 'elegoo', { layerHeight: 0.14, infillPct: 35, supports: 'bed', material: 'PETG' });
  assert.equal(p.names.process, '0.12mm Fine @Elegoo CC 0.4 nozzle');
  assert.equal(p.names.filament, 'Elegoo PETG PRO @ECC');
  assert.equal(p.process.layer_height, '0.14');
  assert.equal(p.process.sparse_infill_density, '35%');
  assert.equal(p.process.enable_support, '1');
  assert.equal(p.process.support_on_build_plate_only, '1');
  assert.equal(p.process.curr_bed_type, 'Textured PEI Plate');
  assert.match(p.machine.before_layer_change_gcode, /G92 E0/);
  // Unknown materials fall back to PLA.
  assert.equal(buildProfiles(dir, 'elegoo', { layerHeight: 0.2, infillPct: 15, supports: 'none', material: 'Wood' }).names.filament, 'Elegoo PLA @ECC');
  assert.throws(() => buildProfiles(dir, 'prusa', {}), /isn't set up/);
});

test('G-code summary and preview', () => {
  const g = [
    '; HEADER_BLOCK_START', '; total layer number: 2', '; max_z_height: 0.40', '; HEADER_BLOCK_END',
    'M83', ';LAYER_CHANGE', ';TYPE:Outer wall', 'G1 Z0.2', 'G1 X0 Y0', 'G1 X10 Y0 E1', 'G1 X10 Y10 E1', 'G1 X20 Y20', 'G1 X25 Y20 E.5',
    ';LAYER_CHANGE', 'G1 Z0.4', 'G1 X0 Y0 E1', ';TYPE:Skirt', 'G1 X50 Y50 E1',
    '; filament used [mm] = 120.5', '; total filament used [g] = 0.36', '; estimated printing time (normal mode) = 1h 2m 3s',
  ].join('\n');
  assert.deepEqual(summarizeGcode(g), { layers: 2, heightMm: 0.4, grams: 0.4, gramsPer: [], filamentMm: 121, seconds: 3723 });
  const pv = previewFromGcode(g);
  assert.equal(pv.layers.length, 2);
  assert.deepEqual(pv.layers[0].paths, [[0, 0, 10, 0, 10, 10], [20, 20, 25, 20]]);
  assert.equal(pv.layers[1].z, 0.4);
  assert.equal(pv.bounds.maxX, 25); // the skirt is left out
});

test('STL scaling', () => {
  const dir = tmp();
  const src = path.join(dir, 'a.stl');
  fs.writeFileSync(src, 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 20 5\nendloop\nendfacet\nendsolid');
  const out = path.join(dir, 'b.stl');
  writeScaledStl(src, out, 2);
  assert.deepEqual(stlBounds(out), { x: 20, y: 40, z: 10 });
  const out2 = path.join(dir, 'c.stl');
  writeScaledStl(out, out2, 0.5);
  assert.deepEqual(stlBounds(out2), { x: 10, y: 20, z: 5 });
});

test('Centauri upload sends 1 MiB chunks with the whole-file MD5', async () => {
  const dir = tmp();
  const file = path.join(dir, 'x.gcode');
  const data = crypto.randomBytes(2.5 * 1024 * 1024);
  fs.writeFileSync(file, data);
  const md5 = crypto.createHash('md5').update(data).digest('hex');
  const got = [];
  const server = http.createServer((req, res) => {
    const f = {}; let len = 0; let name;
    const bb = Busboy({ headers: req.headers });
    bb.on('field', (k, v) => { f[k] = v; });
    bb.on('file', (_k, s, info) => { name = info.filename; s.on('data', (d) => { len += d.length; }); });
    bb.on('close', () => { got.push({ ...f, len, name }); res.end(JSON.stringify({ code: '000000' })); });
    req.pipe(bb);
  });
  await new Promise((r) => server.listen(0, r));
  const progress = [];
  await uploadElegoo({ ip: '127.0.0.1', port: server.address().port, file, remoteName: 'part.gcode', onProgress: (p) => progress.push(p) });
  server.close();
  assert.equal(got.length, 3);
  assert.deepEqual(got.map((g) => g.Offset), ['0', '1048576', '2097152']);
  assert.ok(got.every((g) => g['S-File-MD5'] === md5 && g.TotalSize === String(data.length) && g.name === 'part.gcode' && g.Check === '1'));
  assert.equal(new Set(got.map((g) => g.Uuid)).size, 1);
  assert.equal(progress.at(-1), 1);
});

test('Centauri upload reports a refusal', async () => {
  const dir = tmp();
  const file = path.join(dir, 'x.gcode');
  fs.writeFileSync(file, 'G1');
  const server = http.createServer((req, res) => { req.resume(); req.on('end', () => res.end(JSON.stringify({ code: '000003', messages: ['md5'] }))); });
  await new Promise((r) => server.listen(0, r));
  await assert.rejects(uploadElegoo({ ip: '127.0.0.1', port: server.address().port, file, remoteName: 'x.gcode' }), /refused/);
  server.close();
});

test('failure scoring: calm start, then a burst of detections', () => {
  const pred = newPrediction();
  for (let i = 0; i < 40; i++) updatePrediction(pred, []);
  assert.equal(isFailing(pred), false);
  for (let i = 0; i < 3; i++) updatePrediction(pred, [{ confidence: 0.5 }, { confidence: 0.4 }]);
  assert.equal(isFailing(pred), false, 'a short blip is not a failure');
  for (let i = 0; i < 12; i++) updatePrediction(pred, [{ confidence: 0.7 }, { confidence: 0.6 }]);
  assert.equal(isFailing(pred), true);
  assert.equal(isFailing(pred, 1, true), true);
  assert.ok(riskLevel(pred) > 0.5);
  // Nothing is judged during the first frames of a print.
  const early = newPrediction();
  for (let i = 0; i < 10; i++) updatePrediction(early, [{ confidence: 0.9 }]);
  assert.equal(isFailing(early), false);
});

test('detector post-processing keeps the strongest of overlapping boxes', () => {
  const boxes = { dims: [1, 3, 1, 4], data: new Float32Array([0.1, 0.1, 0.3, 0.3, 0.11, 0.11, 0.31, 0.31, 0.6, 0.6, 0.8, 0.8]) };
  const confs = { dims: [1, 3, 1], data: new Float32Array([0.5, 0.4, 0.05]) };
  const d = postProcess(boxes, confs);
  assert.equal(d.length, 1);
  assert.ok(Math.abs(d[0].confidence - 0.5) < 1e-6);
});

test('alert settings are checked', () => {
  const s = cleanAlertSettings({}, { ntfyTopic: 'my-printer_1', sensitivity: 9, intervalSec: 1, aiWatch: true });
  assert.equal(s.ntfyTopic, 'my-printer_1');
  assert.equal(s.sensitivity, 2);
  assert.equal(s.intervalSec, 5);
  assert.throws(() => cleanAlertSettings({}, { ntfyTopic: 'has spaces' }), /Topic/);
  assert.throws(() => cleanAlertSettings({}, { ntfyServer: 'ftp:/x' }), /ntfy server/);
});

test('a Bambu print stopped by hand is not an error', () => {
  const s = normalizeBambu({ report: { gcode_state: 'FAILED', print_error: 0 }, connected: true });
  assert.equal(s.state, 'stopped');
  const e = normalizeBambu({ report: { gcode_state: 'FAILED', print_error: 50348044 }, connected: true });
  assert.equal(e.state, 'error');
});

test('watcher sends error and done alerts to ntfy', async () => {
  const sent = [];
  const fakeFetch = async (url, opts) => { sent.push({ url: String(url), method: opts.method }); return { ok: true }; };
  const statuses = { p1: { state: 'printing', job: { filename: 'a.gcode', errorCode: 0 } } };
  const registry = Object.assign(new (await import('node:events')).EventEmitter(), {
    list: [{ id: 'p1', name: 'CC', brand: 'elegoo' }],
    status: (id) => statuses[id],
    driver: () => ({ camera: { snapshot: async () => { throw new Error('no camera'); } } }),
  });
  const w = new Watcher({ dataDir: tmp(), registry, fetchImpl: fakeFetch, log: {} });
  w.update({ ntfyTopic: 'abc' });
  w.start();
  statuses.p1 = { state: 'error', job: { filename: 'a.gcode', errorCode: 7 } };
  registry.emit('status');
  await new Promise((r) => setTimeout(r, 30));
  statuses.p1 = { state: 'printing', job: { filename: 'b.gcode', errorCode: 0 } };
  registry.emit('status');
  statuses.p1 = { state: 'complete', job: { filename: 'b.gcode', errorCode: 0 } };
  registry.emit('status');
  await new Promise((r) => setTimeout(r, 30));
  w.stop();
  assert.equal(sent.length, 2);
  assert.match(decodeURIComponent(sent[0].url), /\/abc\?title=CC\+needs\+attention.*error\+code\+7/);
  assert.match(decodeURIComponent(sent[1].url), /CC\+finished/);
  assert.deepEqual(w.snapshot().events.map((e) => e.kind), ['done', 'error']);
});
