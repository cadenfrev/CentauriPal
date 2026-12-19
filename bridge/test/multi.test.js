import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeBambu } from '../src/drivers/bambu.js';
import { readMeta, titleFromUrl, parseLink, siteFor, fetchPreview } from '../src/links.js';
import { publicPrinter, PrinterRegistry } from '../src/printers.js';

test('Bambu report becomes the shared status shape', () => {
  const s = normalizeBambu({
    report: { gcode_state: 'RUNNING', mc_percent: 42, mc_remaining_time: 30, layer_num: 10, total_layer_num: 100, nozzle_temper: 220, nozzle_target_temper: 220, bed_temper: 65, bed_target_temper: 65, chamber_temper: 0, subtask_name: 'Vase', spd_lvl: 3, lights_report: [{ node: 'chamber_light', mode: 'off' }] },
    connected: true, ip: '10.0.0.9', name: 'A1', model: 'A1', serial: '0309ABCDEF1234',
  });
  assert.equal(s.state, 'printing');
  assert.equal(s.job.progress, 42);
  assert.equal(s.job.remainingSec, 1800);
  assert.equal(s.job.filename, 'Vase');
  assert.equal(s.temps.chamber, null);
  assert.equal(s.lightOn, false);
  assert.equal(s.printSpeedPct, 124);
  assert.equal(s.printer.mainboardId, '…1234');
  assert.equal(normalizeBambu({ report: { gcode_state: 'FINISH', mc_percent: 99 }, connected: true }).job.progress, 100);
  assert.equal(normalizeBambu({ report: {}, connected: false }).state, 'offline');
});

test('Link titles, sites and Open Graph tags', () => {
  assert.equal(siteFor('www.printables.com'), 'Printables');
  assert.equal(siteFor('makerworld.com'), 'MakerWorld');
  assert.equal(titleFromUrl(new URL('https://www.printables.com/model/123-articulated-dragon')), 'Articulated dragon');
  assert.equal(titleFromUrl(new URL('https://www.thingiverse.com/thing:763622')), 'Thing 763622');
  assert.equal(titleFromUrl(new URL('https://makerworld.com/en/models/1159')), 'MakerWorld');
  assert.equal(parseLink('printables.com/model/1').protocol, 'https:');
  assert.throws(() => parseLink('javascript:alert(1)'));
  const m = readMeta('<head><title>x</title><meta property="og:title" content="Benchy &amp; friends | Printables.com"><meta content="/img/a.jpg" property="og:image"></head>', new URL('https://www.printables.com/model/1'));
  assert.equal(m.title, 'Benchy & friends');
  assert.equal(m.image, 'https://www.printables.com/img/a.jpg');
});

test('Link previews never fetch home-network addresses', async () => {
  const r = await fetchPreview('http://192.168.1.1/router-settings');
  assert.equal(r.title, 'Router settings');
  assert.equal(r.image, null);
});

test('Access codes are saved but never shown', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-'));
  const reg = new PrinterRegistry({ dataDir: dir, log: {} });
  reg.startDriver = () => {};
  const p = reg.add({ brand: 'bambu', ip: '10.0.0.9', serial: '0309abc', accessCode: 'secret12' });
  assert.equal(JSON.stringify(publicPrinter(p)).includes('secret12'), false);
  assert.equal(publicPrinter(p).hasAccessCode, true);
  assert.match(fs.readFileSync(path.join(dir, 'printers.json'), 'utf8'), /secret12/);
  // Leaving the code blank on edit keeps the saved one.
  reg.drivers.set(p.id, { stop() {} });
  reg.update(p.id, { name: 'Shop A1', accessCode: '' });
  assert.equal(reg.get(p.id).accessCode, 'secret12');
  assert.throws(() => reg.add({ brand: 'bambu', ip: '10.0.0.9' }), /serial/);
  assert.throws(() => reg.add({ brand: 'prusa', ip: '10.0.0.9' }), /brand/);
});

test('Start print sends the full payload with the bare file name', async () => {
  const { startPrintData } = await import('../src/sdcp.js');
  const d = startPrintData('/local/phone_stand_PLA.gcode');
  assert.deepEqual(Object.keys(d).sort(), ['Calibration_switch', 'Filename', 'PrintPlatformType', 'StartLayer', 'Tlp_Switch', 'path_prefix', 'slot_map'].sort());
  assert.equal(d.Filename, 'phone_stand_PLA.gcode');
  assert.deepEqual(d.slot_map, []);
  assert.throws(() => startPrintData(''));
});

test('Spools, use, plans and restock', async () => {
  const { FilamentBook } = await import('../src/filament.js');
  const f = new FilamentBook();
  const s = f.addSpool({ material: 'PETG', totalG: 1000, remainingG: 200, price: 20, lowAtG: 150 });
  f.use(s.id, { grams: 60, label: 'Clip' });
  assert.equal(f.spool(s.id).remainingG, 140);
  assert.deepEqual(f.stats().low, [s.id]);
  const p = f.addPlan({ title: 'Vase', date: '2026-12-24', spoolId: s.id, grams: 200 });
  assert.equal(f.shortfalls()[0].shortG, 60);
  f.updatePlan(p.id, { grams: 140, status: 'done' });
  assert.equal(f.spool(s.id).remainingG, 0);
  assert.ok(f.spool(s.id).emptiedAt);
  f.updatePlan(p.id, { status: 'planned' });
  assert.equal(f.spool(s.id).remainingG, 140);
  const fresh = f.restock(s.id);
  assert.equal(fresh.remainingG, 1000);
  assert.throws(() => f.addPlan({ title: 'x', date: 'soon' }));
  assert.throws(() => f.use(s.id, { grams: 0 }));
});
