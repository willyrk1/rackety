// Pure game rules. No DOM, no network. Every action takes a state and returns a new one,
// or throws RuleError with a message that is fit to show to a player.

import { startLog, record, finishedLog } from './history.js';

/** Always the same as VERSION in version.js. Browsers can mix old and new files, and the game won't go on until these agree. */
export const RULES = 3;

export class RuleError extends Error {}

export const COLORS = [
  { name: 'red', shape: '●' },
  { name: 'blue', shape: '■' },
  { name: 'green', shape: '▲' },
  { name: 'black', shape: '◆' },
];
export const HAND_SIZE = 14;
export const OPENING = 30;
export const MAX_PLAYERS = 6;
const JOKER_BASE = 900;
const JOKER_PENALTY = 30;

export const isJoker = (id) => id >= JOKER_BASE;
export const tileOf = (id) =>
  isJoker(id) ? { joker: true } : { c: Math.floor((id % 52) / 13), n: (id % 13) + 1 };

const clone = (s) => JSON.parse(JSON.stringify(s));
const sum = (a) => a.reduce((x, y) => x + y, 0);

function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Two of every tile and 2 jokers for up to 4 players; three of each and 4 jokers for 5-6. */
export function fullDeck(playerCount) {
  const copies = playerCount > 4 ? 3 : 2;
  const jokers = playerCount > 4 ? 4 : 2;
  return [
    ...Array.from({ length: 52 * copies }, (_, i) => i),
    ...Array.from({ length: jokers }, (_, i) => JOKER_BASE + i),
  ];
}

/**
 * A group on the table is just a bag of tiles; this works out what it is.
 * Returns { valid, value, tiles: [{ id, as }] } in display order, where `as` is
 * what a joker is standing in for.
 */
export function analyse(ids) {
  const jokers = ids.filter(isJoker);
  const plain = ids.filter((i) => !isJoker(i)).map((id) => ({ id, ...tileOf(id) }));
  const options = [asRun(plain, jokers), asGroup(plain, jokers)].filter(Boolean);
  if (options.length) return options.sort((a, b) => b.value - a.value)[0];
  plain.sort((a, b) => {
    const sameNumber = plain.every((t) => t.n === plain[0].n);
    return sameNumber ? a.c - b.c : a.c - b.c || a.n - b.n;
  });
  return { valid: false, value: 0, tiles: [...plain.map((t) => ({ id: t.id })), ...jokers.map((id) => ({ id }))] };
}

function asRun(plain, jokers) {
  const size = plain.length + jokers.length;
  if (size < 3 || size > 13 || !plain.length) return null;
  const c = plain[0].c;
  const byNum = new Map(plain.map((t) => [t.n, t.id]));
  if (plain.some((t) => t.c !== c) || byNum.size !== plain.length) return null;
  const lo = Math.min(...byNum.keys());
  const hi = Math.max(...byNum.keys());
  if (hi - lo + 1 > size) return null;
  const end = Math.min(13, lo + size - 1); // spare jokers go on the high end when they fit
  const start = end - size + 1;
  const spare = [...jokers];
  const tiles = [];
  for (let n = start; n <= end; n++) {
    tiles.push(byNum.has(n) ? { id: byNum.get(n) } : { id: spare.shift(), as: { c, n } });
  }
  return { valid: true, value: ((start + end) * size) / 2, tiles };
}

function asGroup(plain, jokers) {
  const size = plain.length + jokers.length;
  if (size < 3 || size > 4) return null;
  const n = plain.length ? plain[0].n : 13;
  const used = new Set(plain.map((t) => t.c));
  if (plain.some((t) => t.n !== n) || used.size !== plain.length) return null;
  const free = [0, 1, 2, 3].filter((c) => !used.has(c));
  const tiles = [...plain].sort((a, b) => a.c - b.c).map((t) => ({ id: t.id }));
  for (const id of jokers) tiles.push({ id, as: { c: free.shift(), n } });
  return { valid: true, value: n * size, tiles };
}

/**
 * Add tiles to a group. Dropping a second 5 into 3-4-5-6-7 splits it into 3-4-5 and 5-6-7,
 * which is what the player means. Returns one or two groups.
 */
export function addToGroup(group, ids) {
  const all = [...group, ...ids];
  if (ids.length === 1 && !all.some(isJoker) && analyse(group).valid) {
    const { c, n } = tileOf(ids[0]);
    if (group.every((i) => tileOf(i).c === c) && group.some((i) => tileOf(i).n === n)) {
      const low = group.filter((i) => tileOf(i).n <= n);
      const high = [ids[0], ...group.filter((i) => tileOf(i).n > n)];
      if (low.length >= 3 && high.length >= 3) return [low, high];
    }
  }
  return [all];
}

/**
 * Take tiles out of a group. Taking the 5 out of 3-4-5-6-7 leaves two groups, 3-4 and 6-7.
 * Sets, and groups that aren't a proper run yet, stay in one piece. Returns no groups if nothing is left.
 */
export function takeFromGroup(group, ids) {
  const left = group.filter((i) => !ids.includes(i));
  if (!left.length) return [];
  const { valid, tiles } = analyse(group);
  const number = (t) => (t.as || tileOf(t.id)).n;
  if (left.length === group.length || !valid || number(tiles[0]) === number(tiles[1])) return [left];
  const parts = [[]];
  for (const { id } of tiles) {
    if (!ids.includes(id)) parts.at(-1).push(id);
    else if (parts.at(-1).length) parts.push([]);
  }
  return parts.filter((p) => p.length);
}

export const handPoints = (ids) => sum(ids.map((i) => (isJoker(i) ? JOKER_PENALTY : tileOf(i).n)));

// ---------- table and lobby ----------

export function newGame() {
  return {
    phase: 'lobby', players: [], hands: {}, opened: {}, pool: [], table: [], at: {}, drew: {},
    turn: 0, t: 0, passes: 0, round: 0, scores: {}, last: null, result: null,
  };
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function addPlayer(state, player) {
  const s = clone(state);
  const name = player.name.trim().slice(0, 14);
  if (!name) throw new RuleError('Please type your name.');
  if (s.players.some((p) => p.id === player.id)) return s;
  if (s.phase === 'play') throw new RuleError('This round has already started. You can join when it finishes.');
  if (s.players.length >= MAX_PLAYERS) throw new RuleError(`This game is full (${MAX_PLAYERS} players).`);
  if (s.players.some((p) => sameName(p.name, name))) {
    throw new RuleError(`There is already a ${name} here. If that’s you, tap your name in the list instead.`);
  }
  s.players.push({ id: player.id, name });
  s.scores[player.id] = 0;
  return s;
}

export function removePlayer(state, pid) {
  const s = clone(state);
  const i = s.players.findIndex((p) => p.id === pid);
  if (i < 0) return s;
  const [gone] = s.players.splice(i, 1);
  const wasTurn = i === s.turn;
  if (s.phase === 'play') {
    s.pool = shuffle([...s.pool, ...(s.hands[pid] || [])]);
    if (i < s.turn) s.turn--;
    if (s.turn >= s.players.length) s.turn = 0;
    if (wasTurn) s.t++;
    s.passes = 0;
    record(s, pid, 'x');
    if (s.players.length < 2) { s.phase = 'lobby'; s.table = []; s.pool = []; delete s.log; }
  }
  for (const k of ['hands', 'opened', 'scores', 'drew']) delete s[k][pid];
  s.last = { type: 'left', name: gone.name };
  return s;
}

export function startRound(state, rnd = Math.random) {
  const s = clone(state);
  if (s.phase === 'play') throw new RuleError('The round has already started.');
  if (s.players.length < 2) throw new RuleError('You need at least 2 players.');
  const played = finishedLog(s); // the round before stays available for review
  if (played) s.prev = played; else delete s.prev;
  const deck = shuffle(fullDeck(s.players.length), rnd);
  s.hands = {}; s.opened = {}; s.drew = {}; s.table = []; s.at = {};
  for (const p of s.players) { s.hands[p.id] = deck.splice(0, HAND_SIZE); s.opened[p.id] = false; }
  s.pool = deck;
  s.turn = s.round === 0 ? Math.floor(rnd() * s.players.length) : (s.turn + 1) % s.players.length;
  s.round++; s.t++; s.passes = 0; s.phase = 'play'; s.last = null; s.result = null;
  s.log = startLog(s);
  return s;
}

// ---------- turns ----------

export const currentPlayer = (s) => (s.phase === 'play' ? s.players[s.turn] : null);

function requireTurn(s, pid) {
  if (s.phase !== 'play') throw new RuleError('The round is over.');
  if (currentPlayer(s).id !== pid) throw new RuleError('It’s not your turn any more.');
}

function advance(s) {
  s.turn = (s.turn + 1) % s.players.length;
  s.t++;
}

const key = (g) => [...g].sort((a, b) => a - b).join();

/** Work out whether a proposed table is legal, and explain what is missing if not. */
export function checkPlay(state, pid, table) {
  const before = state.table.flat();
  const after = table.flat();
  const afterSet = new Set(after);
  if (afterSet.size !== after.length || before.some((i) => !afterSet.has(i))) {
    return { ok: false, played: [], points: 0, why: 'Every tile that was on the table has to stay there.' };
  }
  const beforeSet = new Set(before);
  const played = after.filter((i) => !beforeSet.has(i));
  const hand = new Set(state.hands[pid]);
  const base = { ok: false, played, points: 0 };
  if (played.some((i) => !hand.has(i))) return { ...base, why: 'Those aren’t your tiles.' };
  const allValid = table.every((g) => analyse(g).valid);
  if (!state.opened[pid]) {
    const old = new Set(state.table.map(key));
    const mine = table.filter((g) => !old.has(key(g)));
    if (table.length - mine.length !== state.table.length) {
      return { ...base, why: 'You can’t change the table until you’ve put down your first 30 points.' };
    }
    base.points = sum(mine.map((g) => analyse(g).value));
    if (played.length && allValid && base.points < OPENING) {
      return { ...base, why: `Your first play has to add up to ${OPENING} or more. You have ${base.points}.` };
    }
  }
  if (!played.length) return { ...base, why: 'Put down at least one tile from your rack.' };
  if (!allValid) return { ...base, why: 'The groups outlined in red aren’t finished.' };
  return { ...base, ok: true, why: '' };
}

export function playTiles(state, pid, table) {
  requireTurn(state, pid);
  const check = checkPlay(state, pid, table);
  if (!check.ok) throw new RuleError(check.why);
  const s = clone(state);
  const played = new Set(check.played);
  const before = s.table; // kept so the move can be replayed
  s.table = table.map((g) => analyse(g).tiles.map((x) => x.id));
  s.hands[pid] = s.hands[pid].filter((i) => !played.has(i));
  s.opened[pid] = true;
  for (const i of played) s.at[i] = s.t;
  s.passes = 0;
  delete s.drew[pid];
  s.last = { type: 'play', pid, count: played.size, before };
  record(s, pid, 'p', [before, s.table]);
  if (!s.hands[pid].length) return finish(s, pid);
  advance(s);
  return s;
}

/** Take a tile, or pass when none are left. `by` is set when someone else skips an absent player. */
export function drawTile(state, pid, by) {
  requireTurn(state, pid);
  const s = clone(state);
  delete s.drew[pid];
  if (s.pool.length) {
    const id = s.pool.pop();
    s.hands[pid].push(id);
    s.drew[pid] = id;
    s.passes = 0;
    record(s, pid, by ? 's' : 'd', [id]);
    s.last = { type: by ? 'skip' : 'draw', pid };
  } else {
    s.passes++;
    record(s, pid, by ? 's' : 'd');
    s.last = { type: by ? 'skip' : 'pass', pid };
    if (s.passes >= s.players.length) {
      const low = [...s.players].sort((a, b) => handPoints(s.hands[a.id]) - handPoints(s.hands[b.id]))[0];
      return finish(s, low.id, true);
    }
  }
  advance(s);
  return s;
}

function finish(s, winner, blocked = false) {
  const best = handPoints(s.hands[winner]);
  const delta = {};
  for (const p of s.players) if (p.id !== winner) delta[p.id] = -(handPoints(s.hands[p.id]) - best) || 0;
  delta[winner] = -sum(Object.values(delta)) || 0;
  for (const p of s.players) s.scores[p.id] = (s.scores[p.id] || 0) + delta[p.id];
  s.phase = 'over';
  s.result = { winner, blocked, delta };
  return s;
}
