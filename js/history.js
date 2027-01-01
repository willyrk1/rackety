// The moves of a round, kept short because the whole game has to fit in 20,000 characters (database.rules.json).
// A log is { ids, hands, moves }: who played, what each was dealt, and one text per move, joined with ';'.
// A move is the player's place in `ids`, a letter for its type, then its tiles, two characters each:
//   p  played: the groups that are new or different, joined with '.'      d  took a tile, or passed if there is none
//   s  was skipped, and given a tile if there is one                      x  left the game
const LIMIT = 5000; // far more than a real round needs

const write = (ids) => ids.map((id) => id.toString(36).padStart(2, '0')).join('');
const read = (text) => (text.match(/../g) || []).map((t) => parseInt(t, 36));
const same = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Always the same as VERSION in version.js; see RULES in engine.js. */
export const RULES = 2;

export function startLog(s) {
  const ids = s.players.map((p) => p.id);
  return { ids, hands: ids.map((id) => write(s.hands[id])), moves: '' };
}

/** Adds a move to the log of `s`, if it has one. For type 'p', `tiles` is [the old table, the new one]. */
export function record(s, pid, type, tiles = []) {
  if (!s.log) return;
  if (type === 'p') {
    const [before, after] = tiles;
    const old = new Set(before.map((g) => write([...g].sort())));
    tiles = after.filter((g) => !old.has(write([...g].sort()))).map(write).join('.');
  } else tiles = write(tiles);
  s.log.moves += `${s.log.moves && ';'}${s.log.ids.indexOf(pid)}${type}${tiles}`;
  if (s.log.moves.length > LIMIT) s.log = null;
}

/** Plays a log through. `moves` has, for each one, the table and that player's rack before and after it. */
function follow(log) {
  const hands = Object.fromEntries(log.ids.map((id, i) => [id, read(log.hands[i])]));
  const opened = {};
  let table = [];
  const moves = (log.moves ? log.moves.split(';') : []).map((text) => {
    const pid = log.ids[+text[0]], type = text[1];
    const move = { pid, type, opened: !!opened[pid], table, hand: hands[pid], played: [], took: null };
    if (type === 'p') {
      const groups = text.slice(2).split('.').map(read);
      const moved = new Set(groups.flat());
      table = [...table.filter((g) => !g.some((id) => moved.has(id))), ...groups];
      move.played = hands[pid].filter((id) => moved.has(id));
      hands[pid] = hands[pid].filter((id) => !moved.has(id));
      opened[pid] = true;
    } else if (type === 'x') hands[pid] = [];
    else {
      [move.took = null] = read(text.slice(2));
      if (move.took !== null) hands[pid] = [...hands[pid], move.took];
    }
    return { ...move, tableAfter: table, handAfter: hands[pid] };
  });
  return { moves, table, hands };
}

/**
 * The log of the round that has just finished, or null if it doesn't lead to how the round ended. That happens when
 * somebody still had an older version of the game open, which doesn't write its moves down.
 */
export function finishedLog(s) {
  if (s.phase !== 'over' || !s.log) return null;
  try {
    const { table, hands } = follow(s.log);
    return same(table.flat(), s.table.flat()) && s.players.every((p) => same(hands[p.id] || [], s.hands[p.id] || [])) ? s.log : null;
  } catch { return null; }
}

/** The turns one player had. */
export const turnsOf = (log, pid) => follow(log).moves.filter((m) => m.pid === pid && m.type !== 'x');
