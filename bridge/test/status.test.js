import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../src/status.js';

test('printing status is normalized with progress and remaining time', () => {
  const s = normalize({
    connected: true,
    status: {
      CurrentStatus: [1],
      TempOfNozzle: 219.6, TempTargetNozzle: 220, TempOfHotbed: 60, TempTargetHotbed: 60, TempOfBox: 31,
      PrintInfo: { Status: 13, CurrentLayer: 60, TotalLayer: 240, CurrentTicks: 1800, TotalTicks: 7200, Filename: 'a.gcode' },
    },
  });
  assert.equal(s.state, 'printing');
  assert.equal(s.job.progress, 25);
  assert.equal(s.job.remainingSec, 5400);
  assert.equal(s.temps.nozzle, 219.6);
});

test('Progress field wins over layer ratio, and millisecond ticks are converted', () => {
  const s = normalize({ connected: true, status: { CurrentStatus: [1], PrintInfo: { Status: 13, Progress: 42, CurrentLayer: 1, TotalLayer: 100, CurrentTicks: 3_600_000, TotalTicks: 7_200_000 } } });
  assert.equal(s.job.progress, 42);
  assert.equal(s.job.elapsedSec, 3600);
});

test('paused, complete and offline states', () => {
  assert.equal(normalize({ connected: true, status: { CurrentStatus: [1], PrintInfo: { Status: 6 } } }).state, 'paused');
  const done = normalize({ connected: true, status: { CurrentStatus: [0], PrintInfo: { Status: 9 } } });
  assert.equal(done.state, 'complete');
  assert.equal(done.job.progress, 100);
  assert.equal(normalize({ connected: false }).state, 'offline');
});

test('STL bounds for binary files', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { stlBounds } = await import('../src/stl.js');
  const tris = [[[0, 0, 0], [20, 0, 0], [0, 30, 0]], [[0, 0, 0], [0, 30, 0], [0, 0, 12.5]]];
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.forEach((v, j) => v.forEach((c, k) => buf.writeFloatLE(c, 84 + i * 50 + 12 + j * 12 + k * 4))));
  const f = path.join(os.tmpdir(), `t-${Date.now()}.stl`);
  fs.writeFileSync(f, buf);
  assert.deepEqual(stlBounds(f), { x: 20, y: 30, z: 12.5 });
});

test('history entries are normalized', async () => {
  const { normalizeHistory } = await import('../src/status.js');
  const h = normalizeHistory({ TaskId: 't1', TaskName: '/local/a.gcode', TaskStatus: 3, BeginTime: 1000, EndTime: 1600, Thumbnail: 'http://p/x.png' }, (u) => `T:${u}`);
  assert.equal(h.name, 'a.gcode');
  assert.equal(h.status, 'stopped');
  assert.equal(h.durationSec, 600);
  assert.equal(h.thumbnail, 'T:http://p/x.png');
});
