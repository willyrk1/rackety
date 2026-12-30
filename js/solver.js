// Finds the move that puts down the most tiles. No DOM, no network.
//
// Going through the numbers 1 to 13, it only has to remember how many runs of each colour are still open and
// whether each has 1, 2 or 3-or-more tiles so far. Different ways of getting to the same situation are merged and
// the best one kept, so every possible rearrangement of the table is covered without trying them one by one.
import { analyse, isJoker, tileOf, OPENING } from './engine.js';

const COUNT = 8000, STAR = 1000; // most tiles first, then fewest stars from the rack, then most points
const VALUE = 2 ** 27; // a situation is one number: 6 bits per colour, 3 for stars used, then points (first play only)

/** Every way sets can take tiles of one number: how many of each colour. `sets` is how many sets that makes. */
const SETS = [];
for (let sets = 0; sets <= 3; sets++) {
  const each = Array.from({ length: sets + 1 }, (_, i) => i);
  for (const a of each) for (const b of each) for (const c of each) for (const d of each) {
    if (4 * sets - a - b - c - d <= sets) SETS.push({ sets, take: [a, b, c, d] }); // a set lacks one colour at most
  }
}

/**
 * Uses every tile in `must` and as many as possible from `may`. Null if that can't be done, or not with a rank of
 * at least `target`: anything that can no longer reach it is dropped early, which makes a high target much quicker.
 */
function solve(must, may, needPoints, target = 0) {
  const have = Array.from({ length: 16 }, () => [[], [], [], []]);
  const least = Array.from({ length: 16 }, () => [0, 0, 0, 0]);
  const stars = [...must.filter(isJoker), ...may.filter(isJoker)];
  const leastStars = must.filter(isJoker).length;
  for (const id of must) if (!isJoker(id)) { const { c, n } = tileOf(id); have[n][c].push(id); least[n][c]++; }
  for (const id of may) if (!isJoker(id)) { const { c, n } = tileOf(id); have[n][c].push(id); }

  // What the plain tiles still to come could add at most, after each number and colour.
  const ahead = have.map(() => [0, 0, 0, 0]);
  let sum = must.length * -COUNT + leastStars * COUNT + (stars.length - leastStars) * (COUNT - STAR) - target * STAR;
  for (let n = 13; n; n--) for (let c = 3; c >= 0; c--) { ahead[n][c] = sum; sum += have[n][c].length * (COUNT + n); }

  let now = new Map([[0, { key: 0, score: 0, prev: null }]]);
  for (let n = 1; n <= 13; n++) {
    const next = new Map();
    for (const set of SETS) {
      if (set.take.reduce((need, t, c) => need + Math.max(0, t - have[n][c].length), 0) > stars.length) continue;
      let from = now;
      for (let c = 0; c < 4 && from.size; c++) {
        const to = c === 3 ? next : new Map();
        const all = have[n][c].length, min = least[n][c], shift = 6 * c;
        for (const at of from.values()) {
          const runs = (at.key >> shift) & 63;
          const one = runs & 3, two = (runs >> 2) & 3, long = runs >> 4;
          const used = (at.key >> 24) & 7, left = stars.length - used;
          if (n === 13 && one) continue;
          const base = one + two + set.take[c];
          for (let extend = 0; extend <= long && two + extend <= 3; extend++) {
            for (let start = 0; start <= (n < 12 ? 3 : 0); start++) {
              const total = base + extend + start;
              if (total > all + left) break;
              for (let plain = Math.max(min, total - left); plain <= Math.min(all, total); plain++) {
                const star = total - plain;
                // Runs that are too short have to be able to go on.
                if (start + one > have[n + 1][c].length + left - star || start > have[n + 2][c].length + left - star) continue;
                const score = at.score + plain * (COUNT + n);
                if (score + ahead[n][c] < 0) continue;
                let key = (at.key & 0x7ffffff & ~(63 << shift)) + ((start | (one << 2) | ((two + extend) << 4)) << shift) + (star << 24);
                if (needPoints) key += Math.min(needPoints, Math.floor(at.key / VALUE) + total * n) * VALUE;
                const old = to.get(key);
                if (!old || old.score < score) to.set(key, { key, score, prev: at, n, c, set, extend, start, plain, star });
              }
            }
          }
        }
        from = to;
      }
    }
    now = next;
  }

  let best = null;
  for (const at of now.values()) {
    const used = (at.key >> 24) & 7;
    if (used < leastStars || (needPoints && at.key < needPoints * VALUE)) continue;
    let open = false;
    for (let c = 0; c < 4; c++) if ((at.key >> (6 * c)) & 15) open = true;
    const score = at.score + used * COUNT - (used - leastStars) * STAR;
    if (!open && (!best || score > best.score)) best = { score, at };
  }
  const rank = best && Math.floor(best.score / STAR) - must.length * (COUNT / STAR);
  return best && rank >= target ? { rank, groups: build(best.at, have, stars) } : null;
}

/** Turns the steps that led to the answer into groups of tiles. */
function build(at, have, stars) {
  const steps = [];
  for (; at.prev; at = at.prev) steps.push(at);
  const groups = [];
  const runs = [0, 1, 2, 3].map(() => [[], [], []]); // by colour, then by length: 1, 2, 3 or more
  let sets = [];
  let star = 0;
  for (const { n, c, set, extend, start, plain, star: count } of steps.reverse()) {
    const tiles = [...have[n][c].slice(0, plain), ...stars.slice(star, star += count)];
    const add = (run) => [...run, tiles.shift()];
    const [one, two, long] = runs[c];
    groups.push(...long.slice(extend));
    runs[c] = [Array.from({ length: start }, () => add([])), one.map(add), [...two, ...long.slice(0, extend)].map(add)];
    if (c === 0) sets = Array.from({ length: set.sets }, () => []);
    const lacking = set.take.flatMap((t, colour) => Array(set.sets - t).fill(colour)); // set i has no tile of colour lacking[i]
    sets.forEach((s, i) => { if (lacking[i] !== c) s.push(tiles.shift()); });
    if (c === 3) groups.push(...sets);
  }
  return [...groups, ...runs.flatMap((r) => r[2])];
}

/**
 * The most tiles this rack could put down, as { table, played }, or null if nothing can be played.
 * Of the moves that are equally good it looks for one that leaves most of the table alone, which is easier to follow.
 */
export function bestMove({ table, hand, opened }) {
  let kept = [], found;
  if (!opened) {
    kept = table;
    found = solve([], hand, OPENING);
  } else {
    // Playing beside the table is quick to work out, and no answer can be worse. Then hope for nearly the whole rack first.
    const least = solve([], hand, 0).rank, all = hand.length * (COUNT / STAR);
    for (const target of [all - 20, all - 44, least]) {
      if (target >= least) found = solve(table.flat(), hand, 0, target);
      if (found) break;
    }
    if (!found?.rank) return null;
    let loose = table;
    const keep = (some) => {
      if (!some.length) return;
      const rest = loose.filter((g) => !some.includes(g));
      const same = solve(rest.flat(), hand, 0, found.rank);
      if (same?.rank === found.rank) { found = same; loose = rest; kept = [...kept, ...some]; }
      else if (some.length > 1) { keep(some.slice(0, some.length >> 1)); keep(some.slice(some.length >> 1)); }
    };
    keep(table);
  }
  if (!found || !found.groups.length) return null;
  const mine = new Set(hand);
  return {
    table: [...kept, ...found.groups].map((g) => analyse(g).tiles.map((t) => t.id)),
    played: found.groups.flat().filter((id) => mine.has(id)),
  };
}
