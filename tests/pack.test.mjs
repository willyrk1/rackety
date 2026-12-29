import test from 'node:test';
import assert from 'node:assert/strict';
import { pack } from '../js/pack.js';

const rows = (order, w, max, gap) => {
  let n = 1, x = 0;
  for (const i of order) if (x && x + gap + w[i] > max) { n++; x = w[i]; } else x += (x ? gap : 0) + w[i];
  return n;
};

test('stays put unless a row is saved', () => {
  assert.deepEqual(pack([], 100, 10), []);
  assert.deepEqual(pack([60, 60, 60], 100, 10), [0, 1, 2]);
  assert.deepEqual(pack([30, 50, 20], 100, 10), [0, 1, 2]);
});
test('fills the gaps', () => {
  assert.deepEqual(pack([60, 70, 30, 20], 100, 10), [0, 2, 1, 3]);
});
test('leaves room for what comes last', () => {
  const order = pack([30, 80, 80], 100, 10, 50);
  assert.equal(order.at(-1), 0);
});
test('never loses a group or adds a row, whatever the widths', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let k = 0; k < 300; k++) {
    const w = Array.from({ length: random(40) }, () => 8 + 30 * (1 + random(13))), max = 300 + random(900);
    const order = pack(w, max, 9);
    assert.deepEqual([...order].sort((a, b) => a - b), w.map((_, i) => i));
    assert.ok(rows(order, w, max, 9) <= rows(w.keys(), w, max, 9));
    assert.deepEqual(pack(order.map((i) => w[i]), max, 9), w.map((_, i) => i), 'tidying twice changes nothing');
  }
});
