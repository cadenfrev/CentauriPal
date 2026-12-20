import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeTriangles } from '../src/stl.js';

test('placeTriangles centres the footprint on the spot and sits it on the plate', () => {
  const tris = new Float32Array([-10, -5, 3, 10, -5, 3, 0, 5, 13]);
  const out = placeTriangles(tris, 2, 100, 50);
  const xs = [out[0], out[3], out[6]], ys = [out[1], out[4], out[7]], zs = [out[2], out[5], out[8]];
  assert.equal((Math.min(...xs) + Math.max(...xs)) / 2, 100);
  assert.equal((Math.min(...ys) + Math.max(...ys)) / 2, 50);
  assert.equal(Math.min(...zs), 0);
  assert.equal(Math.max(...xs) - Math.min(...xs), 40);
});
