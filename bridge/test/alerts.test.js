import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Watcher, PhonePush } from '../src/watch.js';
import { BambuDriver, hmsCodes } from '../src/drivers/bambu.js';

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-'));
  const reg = new EventEmitter();
  let st = { state: 'printing', job: { errorCode: 0, hms: [], filename: 'cube.gcode' } };
  const drv = { userPausedAt: 0, camera: { snapshot: async () => null } };
  reg.list = [{ id: 'a1', name: 'A1', brand: 'bambu', model: 'Bambu Lab A1' }];
  reg.status = () => st;
  reg.driver = () => drv;
  const w = new Watcher({ dataDir, registry: reg, log: {}, detector: { state: () => ({ ready: false }), ensure() {} } });
  const raised = [];
  w.raise = async (_p, ev) => { raised.push(ev); };
  w.onStatus();
  return { w, raised, drv, set: (s) => { st = { ...st, ...s, job: { ...st.job, ...(s.job || {}) } }; w.onStatus(); } };
}

test('a pause nobody asked for raises an alert', () => {
  const { raised, set } = setup();
  set({ state: 'paused' });
  assert.equal(raised.length, 1);
  assert.match(raised[0].title, /paused/);
});

test('a pause from Spoolink does not', () => {
  const { raised, set, drv } = setup();
  drv.userPausedAt = Date.now();
  set({ state: 'paused' });
  assert.equal(raised.length, 0);
});

test('a Bambu HMS alert raises one alert with a wiki link', () => {
  const { raised, set } = setup();
  set({ state: 'paused', job: { hms: ['0700_2000_0002_0001'] } });
  assert.equal(raised.length, 1);
  assert.match(raised[0].message, /HMS 0700_2000_0002_0001/);
  assert.equal(raised[0].url, 'https://wiki.bambulab.com/en/A1/troubleshooting/hmscode/0700_2000_0002_0001');
  set({ state: 'paused' });
  assert.equal(raised.length, 1);
});

test('hms codes decode like Bambu Studio', () => {
  assert.deepEqual(hmsCodes([{ attr: 0x07002000, code: 0x00020001 }]), ['0700_2000_0002_0001']);
});

test('phone push sends to each phone and drops dead ones', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
  const calls = [];
  const sender = { sendNotification: async (sub) => { calls.push(sub.endpoint); if (sub.endpoint.includes('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 }); } };
  const pp = new PhonePush({ dataDir, log: {}, sender });
  assert.match(pp.publicKey, /^B/);
  pp.add({ endpoint: 'https://web.push.apple.com/a', keys: { p256dh: 'x', auth: 'y' } });
  pp.add({ endpoint: 'https://fcm.googleapis.com/gone', keys: { p256dh: 'x', auth: 'y' } });
  const r = await pp.send({ title: 't', body: 'b' });
  assert.equal(r.sent, 1);
  assert.equal(pp.subs.length, 1);
  assert.throws(() => pp.add({ endpoint: 'http://x' }));
  const again = new PhonePush({ dataDir, log: {}, sender });
  assert.equal(again.publicKey, pp.publicKey);
});

test('Bambu resume clears the error first, then resumes', async () => {
  const d = new BambuDriver({ id: 'x', ip: '127.0.0.1', accessCode: '1', serial: 'S' }, { log: {}, dataDir: null });
  d.report = { print_error: 0x0300800a, subtask_id: '77', hms: [{ attr: 0x07002000, code: 0x00020001 }] };
  const sent = [];
  d.publish = async (obj) => { sent.push(obj); const part = obj.print || obj.system; setTimeout(() => d.waiting.get(part.sequence_id)?.({ ...part, result: 'success' }), 5); return { ok: true }; };
  d.pushAll = () => {};
  await d.resume();
  assert.deepEqual(sent.map((o) => (o.print || o.system).command), ['clean_print_error', 'uiop', 'ams_control', 'resume']);
  assert.equal(sent[0].print.print_error, 0x0300800a);
  assert.equal(sent[1].system.err, '0300800A');
});

test('a refused command is reported', async () => {
  const d = new BambuDriver({ id: 'x', ip: '127.0.0.1', accessCode: '1', serial: 'S' }, { log: {}, dataDir: null });
  d.publish = async (obj) => { const part = obj.print; setTimeout(() => d.waiting.get(part.sequence_id)?.({ ...part, result: 'fail', reason: 'busy' }), 5); };
  d.pushAll = () => {};
  await assert.rejects(d.resume(), /refused "resume": busy/);
});

test('Bambu problems come out in plain words', async () => {
  const { normalizeBambu } = await import('../src/drivers/bambu.js');
  const s = normalizeBambu({ report: { gcode_state: 'PAUSE', print_error: 0x12008006, hms: [] }, connected: true, model: 'Bambu Lab A1' });
  assert.equal(s.job.problems.length, 1);
  assert.equal(s.job.problems[0].code, '1200_8006');
  assert.match(s.job.problems[0].text, /^Unable to feed filament into the extruder/);
  const r = normalizeBambu({ report: { gcode_state: 'PAUSE', stg_cur: 6 }, connected: true, model: 'Bambu Lab A1' });
  assert.equal(r.job.problems[0].text, 'Paused: the filament ran out.');
});

test('the alert carries the printer\'s own message', () => {
  const { raised, set } = setup();
  set({ state: 'paused', job: { errorCode: 0x12008006, problems: [{ code: '1200_8006', text: 'Unable to feed filament into the extruder.', url: null }] } });
  assert.equal(raised.length, 1);
  assert.equal(raised[0].message, 'Unable to feed filament into the extruder. Fix it, then tap Resume in Spoolink.');
  assert.equal(raised[0].title, 'A1 paused: cube.gcode');
});

test('slicing is locked except for one free 3DBenchy', async () => {
  const { License } = await import('../src/license.js');
  const { ProjectStore } = await import('../src/store.js');
  const { stlBounds } = await import('../src/stl.js');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-'));
  const store = new ProjectStore(dataDir);
  const lic = new License({ dataDir, store, stlBounds });
  assert.equal(lic.canSlice('x').ok, false);
  const b = lic.benchy();
  assert.equal(lic.benchy().modelId, b.modelId);
  assert.ok(store.findModel(b.modelId).model.dims);
  assert.equal(lic.canSlice(b.modelId).freeTry, true);
  lic.markFreeTry();
  assert.equal(lic.canSlice(b.modelId).ok, false);
  assert.throws(() => lic.setDev('NOPE', true), /not right/);
  lic.unlock({ orderId: 'GPA.1' });
  assert.equal(lic.canSlice('x').ok, true);
  assert.equal(new License({ dataDir, store, stlBounds }).pro, true);
});
