import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectStore } from '../src/store.js';
import { FilamentBook } from '../src/filament.js';

test('importing a phone project twice makes one copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imp-'));
  fs.mkdirSync(path.join(dir, 'models'));
  const store = new ProjectStore(dir);
  const src = {
    sourceId: 'phone-1', name: 'Desk tidy', notes: 'n', status: 'later', createdAt: '2026-01-02T00:00:00.000Z',
    links: [{ url: 'https://www.printables.com/model/1', title: 'Tidy' }, { url: 'javascript:alert(1)' }],
    prints: [{ at: '2026-01-03T00:00:00.000Z', filename: 'a.gcode', state: 'Done', progress: 100 }],
    models: [{ sourceId: 'm1' }],
  };
  const a = store.importProject(src);
  assert.equal(a.project.name, 'Desk tidy');
  assert.equal(a.project.status, 'later');
  assert.equal(a.project.links.length, 1);
  assert.equal(a.project.prints.length, 1);
  assert.deepEqual(a.models, [{ sourceId: 'm1', id: null, needsFile: true }]);
  const id = crypto.randomUUID();
  fs.writeFileSync(store.modelPath(id), 'solid x\nendsolid x\n');
  store.addModel(a.project.id, { id, name: 'tidy.stl', size: 20, dims: null, importedFrom: 'm1' });
  const b = store.importProject(src);
  assert.equal(b.project.id, a.project.id);
  assert.equal(store.list().length, 1);
  assert.deepEqual(b.models, [{ sourceId: 'm1', id, needsFile: false }]);
});

test('importing spools skips ones already there and maps printers', () => {
  const book = new FilamentBook();
  const data = {
    spools: [{ id: 's1', brand: 'Elegoo', material: 'PLA', colorName: 'Black', color: '#000000', totalG: 1000, remainingG: 800, printerId: 'local1' }],
    usage: [{ id: 'u1', spoolId: 's1', grams: 200, label: 'Benchy', printerId: 'local1', at: '2026-01-01T00:00:00.000Z' }, { id: 'u2', spoolId: 'nope', grams: 5 }],
    plans: [{ id: 'p1', title: 'Gift', date: '2026-02-01', spoolId: 's1', grams: 50, status: 'planned', printerId: 'local1' }],
  };
  assert.equal(book.importFrom(data, { local1: 'bridge1' }), 3);
  assert.equal(book.spools[0].printerId, 'bridge1');
  assert.equal(book.usage[0].printerId, 'bridge1');
  assert.equal(book.plans[0].printerId, 'bridge1');
  assert.equal(book.importFrom(data, { local1: 'bridge1' }), 0);
  assert.equal(book.spools.length, 1);
});
