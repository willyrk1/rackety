import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../js/engine.js';

const T = (c, n, copy = 0) => copy * 52 + c * 13 + n - 1;
const J = 900, K = 901;
const game = (n = 2) => {
  let s = E.newGame();
  for (let i = 0; i < n; i++) s = E.addPlayer(s, { id: 'p' + i, name: 'P' + i });
  return E.startRound(s);
};
const rig = (hand, table = [], opened = true) => {
  const s = game();
  s.turn = 0; s.hands.p0 = hand; s.hands.p1 = [T(1, 5), J]; s.table = table; s.opened.p0 = opened;
  return s;
};
const all = (s) => [...s.pool, ...s.table.flat(), ...Object.values(s.hands).flat()].sort((a, b) => a - b);

test('deck sizes', () => {
  assert.equal(E.fullDeck(4).length, 106);
  assert.equal(E.fullDeck(6).length, 160);
});
test('groups and runs', () => {
  const v = (...ids) => E.analyse(ids);
  assert.equal(v(T(0, 3), T(0, 5), T(0, 4)).value, 12);
  assert.equal(v(T(0, 7), T(1, 7), T(2, 7), T(3, 7)).value, 28);
  assert.equal(v(T(0, 7), T(0, 7, 1), T(2, 7)).valid, false);
  assert.equal(v(T(0, 7), T(0, 8)).valid, false);
  assert.equal(v(T(0, 12), T(0, 13), T(0, 1)).valid, false);
  assert.equal(v(T(0, 3), T(1, 4), T(0, 5)).valid, false);
});
test('jokers fill gaps, then the high end, then the low end', () => {
  assert.deepEqual(E.analyse([T(0, 4), J, T(0, 6)]).tiles[1], { id: J, as: { c: 0, n: 5 } });
  assert.equal(E.analyse([T(0, 4), J, T(0, 5)]).value, 15);
  assert.equal(E.analyse([T(0, 12), J, T(0, 13)]).value, 36);
  assert.equal(E.analyse([T(0, 5), J, K]).value, 18);
  assert.equal(E.analyse([T(0, 13), J, K]).value, 39);
  assert.equal(E.analyse([T(0, 4), J, T(0, 7)]).valid, false);
});
test('dropping a duplicate splits a long run', () => {
  const run = [3, 4, 5, 6, 7].map((n) => T(2, n));
  const out = E.addToGroup(run, [T(2, 5, 1)]);
  assert.equal(out.length, 2);
  assert.ok(out.every((g) => E.analyse(g).valid));
  assert.equal(E.addToGroup(run, [T(2, 8)]).length, 1);
});
test('taking a tile from the middle splits a run', () => {
  const run = [3, 4, 5, 6, 7].map((n) => T(2, n));
  assert.deepEqual(E.takeFromGroup(run, [T(2, 5)]), [[T(2, 3), T(2, 4)], [T(2, 6), T(2, 7)]]);
  assert.deepEqual(E.takeFromGroup([...run].reverse(), [T(2, 4)]), [[T(2, 3)], [T(2, 5), T(2, 6), T(2, 7)]]);
  assert.deepEqual(E.takeFromGroup(run, [T(2, 3)]), [run.slice(1)]);
  assert.deepEqual(E.takeFromGroup(run, [T(2, 7)]), [run.slice(0, 4)]);
  assert.deepEqual(E.takeFromGroup(run, [T(2, 4), T(2, 5)]), [[T(2, 3)], [T(2, 6), T(2, 7)]]);
  assert.deepEqual(E.takeFromGroup(run, [T(1, 5)]), [run]);
  assert.deepEqual(E.takeFromGroup(run, run), []);
  assert.deepEqual(E.takeFromGroup([T(2, 3), T(2, 4), T(2, 6), J], [J]), [[T(2, 3), T(2, 4)], [T(2, 6)]]);
  assert.deepEqual(E.takeFromGroup([T(2, 3), T(2, 4), T(2, 6), J], [T(2, 4)]), [[T(2, 3)], [J, T(2, 6)]]);
  const set = [T(0, 7), T(1, 7), T(2, 7), T(3, 7)];
  assert.deepEqual(E.takeFromGroup(set, [T(1, 7)]), [[T(0, 7), T(2, 7), T(3, 7)]]);
});
test('opening needs 30 and may not touch the table', () => {
  const low = [T(0, 1), T(0, 2), T(0, 3)], high = [T(1, 10), T(1, 11), T(1, 12)];
  const on = [T(3, 4), T(3, 5), T(3, 6)];
  const s = rig([...low, ...high, T(3, 7)], [on], false);
  assert.throws(() => E.playTiles(s, 'p0', [on, low]), /30 or more/);
  assert.throws(() => E.playTiles(s, 'p0', [[...on, T(3, 7)], high]), /can’t change the table/);
  const after = E.playTiles(s, 'p0', [on, high]);
  assert.equal(after.opened.p0, true);
  assert.equal(after.hands.p0.length, 4);
  assert.equal(after.turn, 1);
});
test('rearranging keeps every table tile and rejects cheating', () => {
  const on = [T(0, 4), T(0, 5), T(0, 6), T(0, 7)];
  const s = rig([T(1, 7), T(2, 7), T(3, 1)], [on]);
  const ok = E.playTiles(s, 'p0', [on.slice(0, 3), [T(0, 7), T(1, 7), T(2, 7)]]);
  assert.equal(ok.table.length, 2);
  assert.deepEqual(ok.last.before, [on]); // what a replay starts from
  assert.throws(() => E.playTiles(s, 'p0', [[T(0, 7), T(1, 7), T(2, 7)]]), /has to stay/);
  assert.throws(() => E.playTiles(s, 'p0', [on, [T(1, 8), T(2, 8), T(3, 8)]]), /aren’t your/);
  assert.throws(() => E.playTiles(s, 'p0', [on]), /at least one/);
  assert.throws(() => E.playTiles(s, 'p1', [on]), /not your turn/);
});
test('going out scores the other rack, jokers at 30', () => {
  const g = [T(0, 1), T(0, 2), T(0, 3)];
  const s = E.playTiles(rig(g), 'p0', [g]);
  assert.equal(s.phase, 'over');
  assert.deepEqual(s.scores, { p0: 35, p1: -35 });
});
test('everyone passing on an empty pool ends the round, lowest rack wins', () => {
  let s = rig([T(0, 2)]);
  s.pool = [];
  s = E.drawTile(E.drawTile(s, 'p0'), 'p1');
  assert.equal(s.phase, 'over');
  assert.equal(s.result.winner, 'p0');
  assert.equal(s.scores.p0, 33);
});
test('removing a player keeps all tiles and a sane turn', () => {
  for (let turn = 0; turn < 3; turn++) for (let out = 0; out < 3; out++) {
    const s = game(3);
    s.turn = turn;
    const cur = s.players[turn].id;
    const r = E.removePlayer(s, 'p' + out);
    assert.deepEqual(all(r), all(s));
    if (cur !== 'p' + out) assert.equal(E.currentPlayer(r).id, cur);
    else assert.ok(E.currentPlayer(r));
  }
});
test('random rounds always finish without losing a tile', () => {
  for (let k = 0; k < 40; k++) {
    let s = game(2 + (k % 5));
    const deck = all(s);
    let guard = 0;
    while (s.phase === 'play') {
      assert.ok(guard++ < 2000);
      const pid = E.currentPlayer(s).id;
      const hand = s.hands[pid];
      let next;
      const h = [...hand].sort((a, b) => a - b);
      outer: for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) for (let l = j + 1; l < h.length; l++) {
        const [a, b, c] = [h[i], h[j], h[l]];
        if (E.analyse([a, b, c]).valid && E.checkPlay(s, pid, [...s.table, [a, b, c]]).ok) {
          next = E.playTiles(s, pid, [...s.table, [a, b, c]]); break outer;
        }
      }
      s = next || E.drawTile(s, pid);
      assert.deepEqual(all(s), deck);
    }
    assert.equal(Object.values(s.scores).reduce((x, y) => x + y), 0);
    assert.ok(JSON.stringify(s).length < 8000);
  }
});
test("the four version numbers agree", () => {
  const numbers = [["version.js", /VERSION = (\d+)/], ["engine.js", /RULES = (\d+)/], ["history.js", /RULES = (\d+)/], ["app.js", /mixed = \[(\d+),/]]
    .map(([file, re]) => re.exec(readFileSync(new URL("../js/" + file, import.meta.url), "utf8"))?.[1]);
  assert.equal(new Set(numbers).size, 1, numbers.join());
});
