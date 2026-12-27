import test from 'node:test';
import assert from 'node:assert/strict';
import { squarify, ticks, compact } from '../web/src/lib/math.js';

test('block areas match their values and stay inside the frame', () => {
  const values = [50, 20, 10, 10, 5, 3, 1, 1];
  const tiles = squarify(values, 10, 20, 400, 200);
  assert.equal(tiles.length, values.length);
  tiles.forEach((t, i) => {
    assert.ok(Math.abs(t.w * t.h - (values[i] / 100) * 80000) < 1e-6);
    assert.ok(t.x >= 10 && t.y >= 20 && t.x + t.w <= 410.001 && t.y + t.h <= 220.001);
  });
});
test('empty and zero values do not break the block map', () => {
  assert.deepEqual(squarify([], 0, 0, 10, 10), []);
  assert.ok(squarify([0, 0], 0, 0, 10, 10).every((t) => t.w === 0));
  assert.ok(squarify([5, 0], 0, 0, 10, 10).every((t) => Number.isFinite(t.w) && Number.isFinite(t.h)));
});
test('axis ticks are round and cover the maximum', () => {
  assert.deepEqual(ticks(61644), [0, 20000, 40000, 60000, 80000]);
  for (const m of [0, 1, 7, 999, 350826]) assert.ok(ticks(m).at(-1) >= m);
  assert.equal(compact(61644), '62K');
  assert.equal(compact(8975.9e6), '9B');
});
