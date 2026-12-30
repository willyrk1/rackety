import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';
import { bestMove } from '../js/solver.js';
import { finishedLog, turnsOf } from '../js/history.js';

const T = (c, n, copy = 0) => copy * 52 + c * 13 + n - 1;
const J = 900, K = 901;
const random = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const best = (table, hand, opened = true) => bestMove({ table, hand, opened });
const count = (...a) => best(...a)?.played.length ?? 0;
const sorted = (ids) => [...ids].sort((a, b) => a - b);

test('finds plain, rearranged and starred moves', () => {
  assert.equal(count([], [T(0, 1), T(0, 2), T(0, 3), T(1, 9)]), 3);
  assert.equal(count([], [T(0, 1), T(0, 2), T(1, 9)]), 0);
  assert.equal(count([[T(0, 4), T(0, 5), T(0, 6), T(0, 7)]], [T(1, 7), T(2, 7)]), 2);
  assert.equal(count([[T(0, 3), T(0, 4), T(0, 5), T(0, 6), T(0, 7)]], [T(0, 5, 1)]), 1);
  assert.equal(count([[T(0, 4), J, T(0, 6)]], [T(0, 5), T(1, 9)]), 1); // the star moves along
  assert.equal(count([], [T(0, 12), T(0, 13), J, K]), 4);
  assert.deepEqual(best([], [T(0, 4), T(0, 5), T(0, 6), J]).played.length, 4);
});
test('the first play needs 30 points from the rack alone', () => {
  const low = [T(0, 1), T(0, 2), T(0, 3)], on = [[T(3, 4), T(3, 5), T(3, 6)]];
  assert.equal(count(on, [...low, T(3, 7)], false), 0);
  assert.equal(count(on, [...low, T(3, 7), T(1, 9), T(1, 10), T(1, 11)], false), 6);
  assert.equal(count(on, [T(0, 13), J, K], false), 3);
});
test('leaves the rest of the table alone', () => {
  const table = [[T(0, 1), T(0, 2), T(0, 3)], [T(1, 1), T(1, 2), T(1, 3)], [T(2, 1), T(2, 2), T(2, 3)], [T(3, 8), T(3, 9), T(3, 10)]];
  const m = best(table, [T(3, 11)]);
  for (const g of table.slice(0, 3)) assert.ok(m.table.some((x) => x.join() === g.join()));
});

/** Tries everything: each tile in turn joins one of the groups so far or starts one. */
function slow(table, hand) {
  const must = new Set(table.flat());
  const tiles = [...must, ...hand];
  const groups = new Map(); // valid groups by their first tile
  for (let mask = 1; mask < 1 << tiles.length; mask++) {
    const ids = tiles.filter((_, i) => mask & (1 << i));
    if (ids.length < 3 || !E.analyse(ids).valid) continue;
    const low = Math.log2(mask & -mask);
    groups.set(low, [...(groups.get(low) || []), mask]);
  }
  const memo = new Map();
  const from = (i, used) => {
    if (i === tiles.length) return 0;
    if (used & (1 << i)) return from(i + 1, used);
    const key = i * 2 ** 20 + used;
    if (memo.has(key)) return memo.get(key);
    let top = must.has(tiles[i]) ? -Infinity : from(i + 1, used);
    for (const g of groups.get(i) || []) {
      if (g & used) continue;
      const mine = tiles.filter((id, k) => g & (1 << k) && !must.has(id)).length;
      top = Math.max(top, mine + from(i + 1, used | g));
    }
    memo.set(key, top);
    return top;
  };
  return from(0, 0);
}
test('agrees with trying everything', () => {
  const rnd = random(7);
  let played = 0;
  for (let k = 0; k < 150; k++) {
    // Few numbers and colours, so that there is a lot to rearrange.
    const colours = 2 + (k % 3), numbers = k % 3 ? 6 : 5, from = Math.floor(rnd() * (14 - numbers));
    const pile = [J, K];
    for (let c = 0; c < colours; c++) for (let n = 1; n <= numbers; n++) pile.push(T(c, from + n), T(c, from + n, 1));
    const pick = () => pile.splice(Math.floor(rnd() * pile.length), 1)[0];
    const first = Array.from({ length: 8 }, pick);
    const table = best([], first)?.table || [];
    const hand = Array.from({ length: 13 - table.flat().length }, pick);
    const n = count(table, hand);
    assert.equal(n, slow(table, hand), JSON.stringify({ table, hand }));
    if (n) played++;
  }
  assert.ok(played > 50);
});

/** A round in which everybody mostly plays well. */
function round(n, rnd, each = () => {}) {
  let s = E.newGame();
  for (let i = 0; i < n; i++) s = E.addPlayer(s, { id: 'p' + i, name: 'P' + i });
  s = E.startRound(s, rnd);
  while (s.phase === 'play') {
    const { id } = E.currentPlayer(s);
    const m = best(s.table, s.hands[id], s.opened[id]);
    if (m) { // always legal
      const check = E.checkPlay(s, id, m.table);
      assert.ok(check.ok, check.why);
      assert.deepEqual(sorted(check.played), sorted(m.played));
    }
    const was = s;
    s = m && rnd() < 0.7 ? E.playTiles(s, id, m.table) : E.drawTile(s, id, rnd() < 0.1 ? 'p0' : undefined);
    each(was, s, id);
  }
  return s;
}
test('a finished round can be followed turn by turn', () => {
  const rnd = random(3);
  for (const n of [2, 3, 4, 5]) {
    const seen = {};
    const s = round(n, rnd, (was, now, id) => (seen[id] ||= []).push([was, now]));
    const log = finishedLog(JSON.parse(JSON.stringify(s)));
    assert.ok(log);
    assert.ok(JSON.stringify(s).length < 12000);
    for (const p of s.players) {
      const turns = turnsOf(log, p.id);
      assert.equal(turns.length, seen[p.id].length);
      turns.forEach((t, i) => {
        const [was, now] = seen[p.id][i];
        assert.equal(t.opened, was.opened[p.id]);
        const shape = (table) => table.map((g) => sorted(g).join()).sort();
        assert.deepEqual(shape(t.table), shape(was.table));
        assert.deepEqual(shape(t.tableAfter), shape(now.table));
        assert.deepEqual(sorted(t.hand), sorted(was.hands[p.id]));
        assert.deepEqual(sorted(t.handAfter), sorted(now.hands[p.id]));
      });
    }
    const next = E.startRound(s, rnd);
    assert.deepEqual(next.prev, log);
    assert.equal(next.log.moves, '');
  }
});
test('somebody leaving does not spoil the log, a missing move does', () => {
  const g = [T(0, 1), T(0, 2), T(0, 3)];
  let s = E.newGame();
  for (const id of ['a', 'b', 'c']) s = E.addPlayer(s, { id, name: id });
  s = E.startRound(s, random(5));
  s = E.drawTile(s, E.currentPlayer(s).id);
  s = E.removePlayer(s, E.currentPlayer(s).id);
  s = E.drawTile(s, E.currentPlayer(s).id);
  s.pool = [];
  const quiet = (x) => { while (x.phase === 'play') x = E.drawTile(x, E.currentPlayer(x).id); return x; };
  assert.ok(finishedLog(quiet(s)));
  const old = E.drawTile({ ...s, pool: [T(0, 1)] }, E.currentPlayer(s).id);
  old.log = s.log; // as a version of the game without logs would leave it
  old.pool = [];
  assert.equal(finishedLog(quiet(old)), null);
  assert.equal(finishedLog({ phase: 'over', players: [], table: [g] }), null); // a round from before there were logs
});
