import test from 'node:test';
import assert from 'node:assert/strict';
import { zip } from '../src/threemf.js';
import { readThreeMf, gcodePrinter } from '../src/threemfRead.js';
import { BambuDriver } from '../src/drivers/bambu.js';

const RELS = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';

function cube(id, size = 10) {
  const v = [];
  for (const x of [0, size]) for (const y of [0, size]) for (const z of [0, size]) v.push(`<vertex x="${x}" y="${y}" z="${z}"/>`);
  const f = [[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]];
  return `<object id="${id}" type="model"><mesh><vertices>${v.join('')}</vertices><triangles>${f.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh></object>`;
}
const file = (entries) => zip(Object.entries(entries).map(([name, data]) => ({ name, data: Buffer.from(data) })));
function bounds(t) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) { lo[i % 3] = Math.min(lo[i % 3], t[i]); hi[i % 3] = Math.max(hi[i % 3], t[i]); }
  return hi.map((h, k) => +(h - lo[k]).toFixed(3));
}

test('3MF: all objects are kept where they were placed, with units', () => {
  const model = `<model unit="centimeter"><resources>${cube(1)}${cube(2)}</resources><build><item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/></build></model>`;
  const r = readThreeMf(file({ '_rels/.rels': RELS, '3D/3dmodel.model': model }));
  assert.equal(r.objects, 2);
  assert.equal(r.triangles.length / 9, 24);
  assert.deepEqual(bounds(r.triangles), [300, 100, 100]); // cm -> mm, gap kept
  assert.equal(r.gcode, null);
});

test('3MF: Bambu/Orca projects with components and several plates use plate 1', () => {
  const main = `<model unit="millimeter" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/1415"><resources>
    <object id="5" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1" transform="2 0 0 0 1 0 0 0 1 0 0 0"/></components></object>
    <object id="6" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1"/></components></object>
    <object id="7" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1"/></components></object>
  </resources><build><item objectid="5" transform="1 0 0 0 1 0 0 0 1 100 100 0"/><item objectid="6" transform="1 0 0 0 1 0 0 0 1 130 100 0"/><item objectid="7" transform="1 0 0 0 1 0 0 0 1 400 100 0" printable="1"/></build></model>`;
  const cfg = '<config><plate><metadata key="plater_id" value="1"/><model_instance><metadata key="object_id" value="5"/></model_instance><model_instance><metadata key="object_id" value="6"/></model_instance></plate><plate><metadata key="plater_id" value="2"/><model_instance><metadata key="object_id" value="7"/></model_instance></plate></config>';
  const r = readThreeMf(file({ '_rels/.rels': RELS, '3D/3dmodel.model': main, '3D/Objects/a.model': `<model><resources>${cube(1)}</resources></model>`, 'Metadata/model_settings.config': cfg }));
  assert.equal(r.objects, 2);
  assert.equal(r.plates, 2);
  assert.deepEqual(bounds(r.triangles), [40, 10, 10]); // 20 wide at x=100, 10 wide at x=130
});

test('3MF: a sliced plate is found with its printer and filaments', () => {
  const model = `<model><resources>${cube(1)}</resources><build><item objectid="1"/></build></model>`;
  const gcode = '; HEADER_BLOCK_START\n; total layer number: 50\nG1 X1 Y1\n; CONFIG_BLOCK_START\n; printer_model = Bambu Lab A1\n';
  const info = '<config><plate><metadata key="index" value="2"/><filament id="1" type="PLA" color="#FF0000"/><filament id="3" type="PLA" color="#00FF00"/></plate></config>';
  const r = readThreeMf(file({ '_rels/.rels': RELS, '3D/3dmodel.model': model, 'Metadata/plate_2.gcode': gcode, 'Metadata/slice_info.config': info }));
  assert.equal(r.platePath, 'Metadata/plate_2.gcode');
  assert.equal(r.slicedPlates, 1);
  assert.deepEqual(r.filaments.map((f) => f.color), ['#FF0000', '#00FF00']);
  assert.deepEqual(gcodePrinter(r.gcode.toString()), { model: 'Bambu Lab A1', brand: 'bambu' });
  assert.equal(gcodePrinter(';printer_model:Elegoo Centauri Carbon\nG1\n').brand, 'elegoo');
});

test('3MF: broken files get a clear message', () => {
  assert.throws(() => readThreeMf(Buffer.from('not a zip')), /damaged/);
  assert.throws(() => readThreeMf(file({ 'x.txt': 'hi' })), /no 3D model/);
});

test('Bambu prints a pre-sliced plate with its plate and AMS slots', async () => {
  const d = new BambuDriver({ id: 'x', ip: '127.0.0.1', accessCode: '1', serial: 'S' }, { log: {}, dataDir: null });
  d.connected = true;
  d.report = { gcode_state: 'IDLE' };
  d.status = () => ({ state: 'idle' });
  d.uploadFile = async () => {};
  const sent = [];
  d.publish = async (o) => { sent.push(o); return { ok: true }; };
  await d.sendAndPrint('/dev/null', 'boat.gcode', { useAms: true, plate: 'Metadata/plate_2.gcode', filaments: 3 });
  const p = sent.find((o) => o.print?.command === 'project_file').print;
  assert.equal(p.param, 'Metadata/plate_2.gcode');
  assert.deepEqual(p.ams_mapping, [0, 1, 2]);
  assert.equal(p.file, 'boat.gcode.3mf');
});

test('A pre-sliced plate only goes to the same printer model', async () => {
  const { sameMachine } = await import('../src/threemfRead.js');
  assert.equal(sameMachine({ brand: 'bambu', model: 'A1' }, 'Bambu Lab A1'), true);
  assert.equal(sameMachine({ brand: 'bambu', model: 'A1 mini' }, 'Bambu Lab A1'), false);
  assert.equal(sameMachine({ brand: 'bambu', model: 'P1S' }, 'Bambu Lab A1'), false);
  assert.equal(sameMachine({ brand: 'elegoo' }, 'Elegoo Centauri Carbon'), true);
});

test('Filament check: spool, AMS slots, and unknown', async () => {
  const { checkFilament } = await import('../src/filamentCheck.js');
  const job = { summary: { grams: 100, gramsPer: [100] } };
  const elegoo = { id: 'e', brand: 'elegoo' };
  assert.equal(checkFilament({ job, printer: elegoo, spools: [{ id: 's', printerId: 'e', remainingG: 60, material: 'PLA' }] }).status, 'short');
  assert.equal(checkFilament({ job, printer: elegoo, spools: [{ id: 's', printerId: 'e', remainingG: 500, material: 'PLA' }] }).status, 'ok');
  assert.equal(checkFilament({ job, printer: elegoo, spools: [] }).status, 'unknown');
  const multi = { summary: { grams: 150, gramsPer: [100, 50] } };
  const bambu = { id: 'b', brand: 'bambu' };
  const r = checkFilament({ job: multi, printer: bambu, trays: [{ slot: 0, grams: 800, type: 'PLA' }, { slot: 1, grams: 20, type: 'PLA' }] });
  assert.equal(r.status, 'short');
  assert.match(r.message, /slot 2/);
  assert.equal(checkFilament({ job: multi, printer: bambu, trays: [{ slot: 0, grams: 800 }, { slot: 1, grams: null }] }).status, 'unknown');
});

test('Fix suggestions build on current settings and merge', async () => {
  const { suggestFixes, problemFromAlert, mergePatches } = await import('../src/fixes.js');
  const f = suggestFixes('adhesion', { material: 'PLA', advanced: { textured_plate_temp: 60 } }, { initial_layer_speed: '50' });
  const bed = f.find((x) => x.id === 'bedhot');
  assert.equal(bed.patch.advanced.textured_plate_temp, 65);
  assert.equal(f.find((x) => x.id === 'slowfirst').patch.advanced.initial_layer_speed, 35);
  assert.equal(f.find((x) => x.id === 'clean').patch, null);
  const merged = mergePatches([f[0], bed, ...suggestFixes('spaghetti', { supports: 'none' }, {}).filter((x) => x.id === 'supports')]);
  assert.equal(merged.supports, 'bed');
  assert.equal(merged.advanced.brim_type, 'outer_only');
  assert.equal(merged.advanced.textured_plate_temp, 65);
  assert.equal(problemFromAlert({ kind: 'failure' }), 'spaghetti');
  assert.equal(problemFromAlert({ kind: 'error', message: 'Unable to feed filament into the extruder' }), 'jam');
  assert.equal(suggestFixes('warping', { material: 'ABS' }, {}).find((x) => x.id === 'fan').patch.advanced.fan_max_speed, 30);
});
