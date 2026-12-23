import test from 'node:test';
import assert from 'node:assert/strict';
import { meshVolume, roughEstimate, projectParts, suggestSchedule, localDay } from '../src/schedule.js';
import { FilamentBook } from '../src/filament.js';

// A 10 mm cube as 12 triangles.
function cube(s = 10) {
  const v = [[0,0,0],[s,0,0],[s,s,0],[0,s,0],[0,0,s],[s,0,s],[s,s,s],[0,s,s]];
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[3,0,4],[3,4,7]];
  return new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i])));
}

const at = (h, m = 0, day = 0) => new Date(2027, 0, 4 + day, h, m).getTime(); // a Monday
const P = [{ id: 'a', name: 'A1', brand: 'bambu', model: 'A1' }, { id: 'p', name: 'P1S', brand: 'bambu', model: 'P1S' }];

test('mesh volume and rough estimate', () => {
  assert.ok(Math.abs(meshVolume(cube()) - 1000) < 1e-6);
  const e = roughEstimate(meshVolume(cube(50)), { infillPct: 15, material: 'PLA', layerHeight: 0.2 });
  assert.ok(e.grams > 40 && e.grams < 70, `grams ${e.grams}`);
  assert.ok(e.seconds > 3 * 3600 && e.seconds < 7 * 3600, `seconds ${e.seconds}`);
  assert.ok(roughEstimate(125000, { scalePct: 200 }).grams > 7 * roughEstimate(125000, {}).grams);
});

test('print times come from slices first, then estimates', () => {
  const project = { models: [
    { id: 'm1', name: 'Base.stl', settings: { copies: 2 } },
    { id: 'm2', name: 'Lid.gcode.3mf', settings: {} },
    { id: 'm3', name: 'Clip.stl', settings: {} },
  ] };
  const jobs = [
    { id: 's1', modelId: 'm1', printerId: 'a', brand: 'bambu', state: 'done', summary: { seconds: 3600, grams: 20 } },
    { id: 's2', modelId: 'm2', brand: 'bambu', printerModel: 'Bambu Lab A1', presliced: true, state: 'done', summary: { seconds: 1800, grams: 9 } },
  ];
  const parts = projectParts(project, jobs, P, (m) => (m.id === 'm3' ? 8000 : null));
  assert.equal(parts[0].printers.a.source, 'slice');
  assert.equal(parts[0].printers.a.sliceId, 's1');
  assert.equal(parts[0].printers.p.source, 'similar');
  assert.equal(parts[0].printers.p.sliceId, null);
  assert.equal(parts[0].copies, 2);
  assert.equal(parts[1].printers.a.source, 'file');
  assert.equal(parts[1].printers.p, undefined, 'an A1 file does not fit the P1S');
  assert.equal(parts[2].source, 'estimate');
  assert.equal(parts[2].name, 'Clip');
});

test('as soon as possible: spreads over printers, starts only in waking hours', () => {
  const part = (id, h) => ({ modelId: id, name: id, copies: 1, seconds: h * 3600, printers: { a: { seconds: h * 3600 }, p: { seconds: h * 3600 } } });
  const r = suggestSchedule({ parts: [part('x', 5), part('y', 5), part('z', 2)], printers: P, now: at(20, 0), startHour: 8, endHour: 22 });
  assert.equal(r.items.length, 3);
  // x and y start at once on the two printers; z waits for the morning.
  const byName = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.notEqual(byName.x.printerId, byName.y.printerId);
  assert.equal(Date.parse(byName.x.start), at(20, 0));
  assert.equal(Date.parse(byName.z.start), at(8, 0, 1));
  assert.ok(r.fits);
});

test('spread over days caps prints per day; skips parts with no time', () => {
  const part = { modelId: 'q', name: 'Tile', copies: 6, seconds: 3600, printers: { a: { seconds: 3600 } } };
  const none = { modelId: 'n', name: 'Mystery', copies: 1, seconds: null, printers: {} };
  const r = suggestSchedule({ parts: [part, none], printers: [P[0]], now: at(9), pace: { days: 3 } });
  const days = new Set(r.items.map((i) => localDay(Date.parse(i.start))));
  assert.equal(r.items.length, 6);
  assert.equal(days.size, 3);
  assert.equal(r.items[1].name, 'Tile (2 of 6)');
  assert.equal(r.skipped[0].name, 'Mystery');
  assert.ok(r.fits);
  const tight = suggestSchedule({ parts: [{ ...part, copies: 30, seconds: 4 * 3600, printers: { a: { seconds: 4 * 3600 } } }], printers: [P[0]], now: at(9), pace: { days: 2 } });
  assert.equal(tight.fits, false);
});

test('busy printer is used after its print ends', () => {
  const part = { modelId: 'x', name: 'x', copies: 1, seconds: 3600, printers: { a: { seconds: 3600 }, p: { seconds: 3600 } } };
  const r = suggestSchedule({ parts: [part], printers: [{ ...P[0], busyUntil: at(15) }, P[1]], now: at(10) });
  assert.equal(r.items[0].printerId, 'p');
});

test('moving a scheduled plan to another day keeps its time and re-arms the reminder', () => {
  const b = new FilamentBook();
  const p = b.addPlan({ title: 'Part', date: '2027-01-04', start: new Date(at(14)).toISOString() });
  p.notifiedAt = 'x';
  b.updatePlan(p.id, { date: '2027-01-06' });
  assert.equal(Date.parse(p.start), at(14, 0, 2));
  assert.equal(p.notifiedAt, null);
});
