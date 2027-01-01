import * as E from './engine.js';
import { Room, createRoom, cleanCode, dbUrl, peekGame, adminReady, adminSignIn, adminRenew, listGames, setDeactivated } from './net.js';
import * as motion from './motion.js';
import { pack } from './pack.js';
import * as slack from './slack.js';
import { finishedLog, turnsOf } from './history.js';
import { newer, askSite, justTried, update } from './update.js';
import * as H from './history.js';
import { VERSION } from './version.js';

/** A browser can have kept some older files. Old rules with a new version number can spoil a game, so nobody plays like that. */
const mixed = [4, E.RULES, H.RULES].some((v) => v !== VERSION);

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const dialog = $('#dialog');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- what this device remembers ----------
const memory = {}; // fallback when storage is blocked (private browsing)
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('rackety.' + k)) ?? memory[k] ?? d; } catch { return memory[k] ?? d; } },
  set(k, v) { memory[k] = v; try { localStorage.setItem('rackety.' + k, JSON.stringify(v)); } catch { /* memory only */ } },
};
const mySeat = (code) => store.get('games', {})[code]?.pid;
function rememberSeat(code, pid, name) {
  const games = store.get('games', {});
  if (pid) games[code] = { pid, name, at: Date.now() }; else delete games[code];
  const newest = Object.entries(games).sort((a, b) => b[1].at - a[1].at).slice(0, 5);
  store.set('games', Object.fromEntries(newest));
  if (name) store.set('name', name);
}

// ---------- screen state ----------
let room = null;
let pid = null;
let seats = new Map(); // where each tile's group was last shown on the table, by tile id
let draft = null; // this turn's unfinished arrangement: { turn, table, hand, history }
let selected = new Set();
let drag = null;
let replay = null; // a move being shown again: { key, after, scroll, timer, move, back }. `back` is { i, which } when it came from the review
let review = null; // this player's turns in a finished round next to the best ones: { log, turns, worker, scroll }
let busy = false;
let seenTurn = null;
let seenResult = null;
// While signed in to the Admin page: { token, until, refresh, games }. This device keeps `refresh`, so it stays signed in.
let admin = store.get('admin', null) && { refresh: store.get('admin'), until: 0, games: null };
let sortBy = store.get('sort', 'color');

function toast(text, cls = '') {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show ' + cls;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = cls; }, cls ? 1500 : 3500);
}

let audio;
function chime() {
  if (store.get('mute', false)) return;
  try {
    audio ||= new AudioContext();
    [523, 784].forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.14;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.12, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
      o.connect(g).connect(audio.destination);
      o.start(at); o.stop(at + 0.4);
    });
  } catch { /* sound is optional */ }
  navigator.vibrate?.(120);
}
// Browsers only allow sound after a first tap.
addEventListener('pointerdown', () => { try { audio ||= new AudioContext(); audio.resume(); } catch { /* fine */ } }, { once: true });

// ---------- routing ----------
const codeInUrl = () => cleanCode(location.hash.slice(1));
const linkFor = (code) => `${location.origin}${location.pathname}#${code}`;

const onAdminPage = () => codeInUrl() === 'ADMIN'; // real codes have no vowels, so this is never a game

function route() {
  const code = codeInUrl();
  if (room?.code === code) return;
  room?.close();
  endReplay(); endReview();
  room = null; pid = null; draft = null; seenTurn = null; seenResult = null;
  selected.clear();
  if (dialog.open) dialog.close();
  if (code.length === 5 && dbUrl() && !onAdminPage()) {
    pid = mySeat(code) || null;
    room = new Room(code, render);
    if (pid) room.identify(pid);
  }
  render();
  checkMyGames();
  if (onAdminPage() && admin) refreshAdmin();
}
addEventListener('hashchange', route);

/** Finds out who is in each game on the start page, and which ones the admin has deactivated (or brought back). */
async function checkMyGames() {
  if (codeInUrl() || !dbUrl()) return;
  const found = await Promise.all(Object.keys(store.get('games', {})).map(async (code) => [code, await peekGame(code)]));
  const games = store.get('games', {});
  for (const [code, now] of found) {
    if (!games[code] || !now) continue;
    games[code].closed = now.closed;
    if (now.players.length) games[code].players = now.players;
  }
  store.set('games', games);
  render();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkMyGames(); });

function setAdmin(session) {
  admin = session && { games: null, ...admin, ...session };
  store.set('admin', admin?.refresh ?? null);
}

/** Runs one admin request at a time, renewing the sign-in first when it is due. */
async function adminDo(work) {
  if (busy) return;
  busy = true; render();
  try {
    if (admin && admin.until < Date.now()) setAdmin(await adminRenew(admin.refresh));
    await work();
  } catch (e) { if (e.signedOut) setAdmin(null); toast(e.message); }
  finally { busy = false; render(); }
}
const refreshAdmin = () => adminDo(async () => { admin.games = await listGames(admin.token); });

async function act(action) {
  if (busy || mixed) return false;
  busy = true;
  render();
  const at = room, t = state()?.t;
  try {
    await at.commit(action);
    if (at.state.t !== t) tellNext(at);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  } finally {
    busy = false;
    render();
  }
}

/** Tell whoever is next on Slack, if this game has it set up. */
async function tellNext({ state: s, code }) {
  const next = E.currentPlayer(s);
  if (!s.slack || !next || next.id === pid) return;
  const sent = await slack.post(s.slack.url, slack.turnText(s.slack, next.name, moveText(s, null), linkFor(code)));
  if (!sent) toast(`Slack didn’t take the message, so ${next.name} may not know it’s their turn.`);
}

// ---------- this turn's arrangement ----------
const state = () => room?.state;
const player = (id) => state().players.find((p) => p.id === id);
const nameOf = (id) => player(id)?.name || 'Someone';
const isMyTurn = () => E.currentPlayer(state())?.id === pid;
const turnKey = () => `${room.code}:${state().round}:${state().t}`;

function currentDraft() {
  if (draft?.turn === turnKey()) return draft;
  selected.clear();
  const s = state();
  const saved = store.get('draft', null); // survives a refresh or a crashed browser
  draft = saved?.turn === turnKey()
    ? saved
    : { turn: turnKey(), table: s.table.map((g) => [...g]), hand: [...s.hands[pid]], history: [] };
  return draft;
}

const lockedGroup = (g) => !state().opened[pid] && g.some((id) => state().table.flat().includes(id));

/** `before` is the rack tile to land in front of, null for the end, undefined for wherever they were. */
function moveTiles(ids, target, before) {
  const d = currentDraft();
  const own = new Set(state().hands[pid]);
  const dest = target.startsWith('g') ? d.table[+target.slice(1)] : null;
  if (target === 'rack') {
    if (ids.some((i) => !own.has(i))) return toast('Tiles from the table have to stay on the table.');
    if (before !== undefined) arrange(ids, before);
    if (ids.every((i) => d.hand.includes(i))) { selected.clear(); return render(); }
  }
  if (dest && lockedGroup(dest)) return toast(`You can add to the table after your first ${E.OPENING} points.`);
  if (dest && ids.every((i) => dest.includes(i))) return;
  const undoTo = JSON.stringify([d.table, d.hand]);
  const without = (g) => g.filter((i) => !ids.includes(i));
  const table = [];
  for (const g of d.table) {
    if (g === dest) table.push(...E.addToGroup(without(g), ids));
    else table.push(...E.takeFromGroup(g, ids));
  }
  if (target === 'new') table.push([...ids]);
  d.hand = target === 'rack' ? [...without(d.hand), ...ids] : without(d.hand);
  d.table = table;
  for (const id of ids) seats.delete(id); // they go where they were put, not where they came from
  d.history.push(undoTo);
  selected.clear();
  store.set('draft', d);
  render();
}

function undo(all) {
  const d = currentDraft();
  if (!d.history.length) return;
  [d.table, d.hand] = JSON.parse(all ? d.history[0] : d.history.at(-1));
  d.history = all ? [] : d.history.slice(0, -1);
  selected.clear();
  store.set('draft', d);
  render();
}

// ---------- drawing ----------
const tileFace = (id, as) => {
  if (!E.isJoker(id)) {
    const { c, n } = E.tileOf(id);
    return { cls: `c${c}`, html: `<b>${n}</b><i>${E.COLORS[c].shape}</i>`, label: `${E.COLORS[c].name} ${n}` };
  }
  if (as) return { cls: `joker c${as.c}`, html: `<b>★</b><i>${as.n}${E.COLORS[as.c].shape}</i>`, label: `joker as ${E.COLORS[as.c].name} ${as.n}` };
  return { cls: 'joker', html: '<b>★</b>', label: 'joker' };
};
function tile(id, { as, cls = '', badge = '', live = true } = {}) {
  const f = tileFace(id, as);
  const on = selected.has(id);
  const full = `tile ${f.cls} ${cls} ${on ? 'sel' : ''}`;
  if (!live) return `<span class="${full}" data-tile="${id}" role="img" aria-label="${f.label}">${f.html}${badge}</span>`;
  return `<button class="${full}" data-id="${id}" data-tile="${id}" aria-label="${f.label}" aria-pressed="${on}">${f.html}${badge}</button>`;
}

function sortHand(ids) {
  const k = (id) => {
    if (E.isJoker(id)) return 1e6 + id;
    const { c, n } = E.tileOf(id);
    return sortBy === 'color' ? c * 100 + n : n * 100 + c;
  };
  return [...ids].sort((a, b) => k(a) - k(b));
}

// Until somebody moves a tile the rack stays sorted. After that this device remembers their order for the round.
const rackKey = () => `${room.code}:${state().round}:${pid}`;
const savedRack = () => { const r = store.get('rack', null); return r?.key === rackKey() ? r.ids : null; };
function rackOrder(ids) {
  const saved = savedRack();
  if (!saved) return sortHand(ids);
  return [...saved.filter((i) => ids.includes(i)), ...sortHand(ids.filter((i) => !saved.includes(i)))];
}
function arrange(ids, before) {
  const now = rackOrder(state().hands[pid]); // includes tiles on the table this turn, so undo puts them back in place
  const next = now.filter((i) => !ids.includes(i));
  next.splice(before === null ? next.length : next.indexOf(before), 0, ...ids);
  if (next.join() !== now.join()) store.set('rack', { key: rackKey(), ids: next });
}

const dot = (id) => `<span class="dot ${room.isOnline(id) || id === pid ? 'on' : ''}"></span>`;
const page = (html) => `<main class="page"><div class="col">${html}</div></main>`;
const logo = `<div class="logo" role="img" aria-label="Rackety">${[...'RACKETY'].map((l, i) => `<span class="tile c${i % 4}">${l}</span>`).join('')}</div>`;

function homeScreen() {
  const games = Object.entries(store.get('games', {})).filter(([, g]) => !g.closed).sort((a, b) => b[1].at - a[1].at);
  const names = (g) => (g.players ? g.players.map((p) => (p.id === g.pid ? `${p.name} (you)` : p.name)).join(', ') : `${g.name} (you)`);
  return page(`${logo}
    <p class="lead">Start a game, then send the link to your family.</p>
    ${dbUrl() ? '' : '<p class="lead"><b>Almost ready.</b> This copy still needs its database address. See step 1 of the README.</p>'}
    <button class="btn main" data-do="create" ${busy || !dbUrl() ? 'disabled' : ''}>${busy ? 'Starting…' : 'Start a new game'}</button>
    ${games.map(([c, g]) => `<button class="btn" data-do="open" data-arg="${esc(c)}">Go back to game ${esc(c)}<small class="about">${esc(names(g))}</small></button>`).join('')}
    <div class="rule"></div>
    <form data-submit="code"><label>Got a game code?
      <input class="code" name="code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="5 letters"></label>
      <button class="btn" style="margin-top:10px">Join that game</button></form>
    <button class="link" data-do="help">How to play</button>
    <button class="link" data-do="admin">Admin</button>`);
}

function ago(time) {
  if (!time) return 'never played';
  const mins = Math.max(0, Math.round((Date.now() - time) / 60_000));
  if (mins < 2) return 'in use now';
  if (mins < 60) return `used ${mins} minutes ago`;
  if (mins < 48 * 60) return `used ${plural(Math.round(mins / 60), 'hour')} ago`;
  return `used ${plural(Math.round(mins / 1440), 'day')} ago`;
}

function adminScreen() {
  const home = '<button class="link" data-do="home">Go to the start page</button>';
  if (!adminReady()) return page(`${logo}<h1>Admin</h1><p class="lead">The Admin page isn’t set up yet. See step 3 of the README.</p>${home}`);
  if (!admin) {
    return page(`${logo}<h1>Admin</h1><form data-submit="admin"><label>Password
      <input name="password" type="password" autocomplete="current-password" enterkeyhint="go" required></label>
      <button class="btn main" style="margin-top:12px" ${busy ? 'disabled' : ''}>${busy ? 'Checking…' : 'Sign in'}</button></form>${home}`);
  }
  const row = (g) => `<li><span class="grow">${g.code}${g.players.length ? ` · ${esc(g.players.map((p) => p.name).join(', '))}` : ''}
    <small class="about">${{ lobby: 'Waiting to start', play: `Playing round ${esc(g.round)}`, over: `Finished round ${esc(g.round)}` }[g.phase] || 'Unreadable'}, ${ago(g.seen)}</small></span>
    <button class="link" data-do="${g.closed ? 'reactivate' : 'deactivate'}" data-arg="${g.code}" aria-label="${g.closed ? 'Reactivate' : 'Deactivate'} game ${g.code}" ${busy ? 'disabled' : ''}>${g.closed ? 'Reactivate' : 'Deactivate'}</button></li>`;
  const list = (title, games) => (games.length ? `<h2>${title} (${games.length})</h2><ul class="seats">${games.map(row).join('')}</ul>` : '');
  const { games } = admin;
  return page(`<h1>All games</h1>
    ${!games ? `<p class="lead">${busy ? 'Loading…' : 'Couldn’t load the games.'}</p>` : games.length ? '' : '<p class="lead">There are no games yet.</p>'}
    ${games ? list('Active', games.filter((g) => !g.closed)) + list('Deactivated', games.filter((g) => g.closed)) : ''}
    <button class="btn" data-do="refreshAdmin" ${busy ? 'disabled' : ''}>Refresh</button>
    <button class="link" data-do="signOut">Sign out</button>${home}`);
}

function joinScreen(s) {
  const seats = s.players.map((p) => `<li><button class="seat" data-do="claim" data-arg="${p.id}">I’m ${esc(p.name)}</button>
    <small>${room.isOnline(p.id) ? 'here now' : 'away'}</small></li>`).join('');
  const canJoin = s.phase !== 'play' && s.players.length < E.MAX_PLAYERS;
  const nameForm = `<form data-submit="name"><label>What’s your name?
      <input name="name" maxlength="14" autocomplete="given-name" value="${esc(store.get('name', ''))}" enterkeyhint="go"></label>
      <button class="btn main" style="margin-top:12px" ${busy ? 'disabled' : ''}>${busy ? 'Joining…' : 'Join the game'}</button></form>`;
  if (canJoin) {
    return page(`${logo}<p class="lead">${s.players.length ? `${esc(s.players.map((p) => p.name).join(', '))} ${s.players.length === 1 ? 'is' : 'are'} in this game.` : 'You’re the first one here.'}</p>
      ${nameForm}${seats ? `<div class="rule"></div><label>Already playing? Tap your name.</label><ul class="seats">${seats}</ul>` : ''}`);
  }
  return page(`${logo}<h1>Welcome back! Who are you?</h1><ul class="seats">${seats}</ul>
    <p class="lead">${s.phase === 'play' ? 'New here? This round has started. Keep this page open and you can join when it ends.' : 'This game is full.'}</p>`);
}

function qrSvg(text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 2 });
}

function lobbyScreen(s) {
  const n = s.players.length;
  return page(`<h1>${n < 2 ? 'Now invite your family' : 'Ready when you are'}</h1>
    <button class="btn ${n < 2 ? 'main' : ''}" data-do="share">Send the link</button>
    <div class="qr" role="img" aria-label="QR code that opens this game">${qrSvg(linkFor(room.code))}</div>
    <p class="bigcode">Same room? Point a phone camera at the square.<br>Game code <b>${room.code}</b></p>
    <ul class="seats">${s.players.map((p) => `<li>${dot(p.id)}<span class="grow">${esc(p.name)}${p.id === pid ? ' <small>(you)</small>' : ''}</span>
      ${p.id === pid ? '' : `<button class="link" data-do="remove" data-arg="${p.id}" aria-label="Remove ${esc(p.name)}">Remove</button>`}</li>`).join('')}</ul>
    <button class="btn ${n < 2 ? '' : 'main'}" data-do="start" ${n < 2 || busy ? 'disabled' : ''}>${n < 2 ? 'Waiting for someone to join…' : `Start with ${n} players`}</button>
    <button class="link" data-do="slack">Slack notifications: ${s.slack ? 'on' : 'off'}</button>
    <button class="link" data-do="help">How to play</button>`);
}

const lastMove = (s) => esc(moveText(s, pid));
/** What just happened, as `reader` would say it. */
function moveText(s, reader) {
  const l = s.last;
  if (!l) return '';
  if (l.type === 'left') return `${l.name} left the game`;
  const who = l.pid === reader ? 'You' : s.players.find((p) => p.id === l.pid)?.name || 'Someone';
  return {
    play: `${who} played ${plural(l.count, 'tile')}`, draw: `${who} took a tile`,
    pass: `${who} passed`, skip: `${who} ${l.pid === reader ? 'were' : 'was'} skipped`,
  }[l.type];
}

// ---------- replaying the last move ----------
const replayKey = () => `${room?.code}:${room?.v}`; // changes with every move
const tookTile = (s) => ['draw', 'skip'].includes(s.last?.type) && s.drew[s.last.pid] !== undefined;
const canReplay = (s) => (s.last?.type === 'play' ? !!s.last.before : tookTile(s) && !motion.reduced());
const replayButton = (s) => (canReplay(s) ? '<button class="link replay" data-do="replay" aria-label="Replay the last move">▶ Replay</button>' : '');

function endReplay() {
  clearTimeout(replay?.timer);
  replay = null;
}

/** Shows the table as it was, then lets the tiles move to where they were played. An unfinished turn is put back at the end. */
function startReplay() {
  const s = state();
  if (drag || busy || replay || !canReplay(s)) return;
  if (tookTile(s)) return motion.replayDraw(s.last.pid, s.drew[s.last.pid]);
  const before = s.last.before.flat();
  const placed = s.table.flat().filter((id) => !before.includes(id));
  runReplay({
    text: lastMove(s), placed, tables: [s.last.before, s.table],
    hands: [s.last.pid === pid ? [...s.hands[pid], ...placed] : s.hands[pid], s.hands[pid]],
  });
}

/**
 * `move` is { text, placed, tables, hands }, the last two as [before, after]. One from the review is slower, and
 * stays on the table until the player has seen enough.
 */
function runReplay(move, back = null) {
  const scroll = replay ? replay.scroll : $('.table').scrollTop; // going from one to another
  endReplay();
  const mine = (replay = { key: replayKey(), after: false, scroll, move, back });
  render();
  mine.timer = setTimeout(() => {
    if (replay !== mine) return;
    mine.after = true;
    render();
    if (replay === mine && !back) mine.timer = setTimeout(stopReplay, motion.remaining() + 1200);
  }, back ? 1500 : 1000);
}

function stopReplay() {
  if (!replay) return;
  const { scroll, back } = replay;
  endReplay();
  render();
  if ($('.table')) $('.table').scrollTop = scroll;
  if (back && !dialog.open) showReview();
}

function gameScreen(s) {
  const mine = isMyTurn();
  const d = mine && !replay ? currentDraft() : null;
  if (!d) selected.clear();
  const table = d ? d.table : replay ? replay.move.tables[+replay.after] : s.table;
  const placed = replay ? replay.move.placed : [];
  const hand = d ? d.hand : replay ? replay.move.hands[+replay.after] : s.hands[pid];
  const cur = E.currentPlayer(s);
  const check = d && E.checkPlay(s, pid, table);
  const own = new Set(s.hands[pid]);
  const over = s.phase === 'over';

  const chips = s.players.map((p) => `<button class="chip ${cur?.id === p.id ? 'turn' : ''}" data-do="player" data-arg="${p.id}">
    <span class="who">${dot(p.id)}<span>${p.id === pid ? 'You' : esc(p.name)}</span></span>
    <small>${plural(s.hands[p.id]?.length ?? 0, 'tile')}${s.round > 1 || over ? ` · ${s.scores[p.id]} pts` : ''}</small></button>`).join('');

  let status;
  if (!room.connected) status = '<b>Reconnecting…</b><span>Your game is safe.</span>';
  else if (replay) status = `<b>Replay</b><span>${replay.move.text}</span>`;
  else if (over) status = `<b>${s.result.winner === pid ? 'You won!' : `${esc(nameOf(s.result.winner))} won!`}</b>${replayButton(s)}<button class="btn small" data-do="results">See scores</button>`;
  else if (mine) status = `<b>Your turn</b><span>${lastMove(s)}${replayButton(s)}</span>`;
  else if (!room.isOnline(cur.id)) status = `<span>${esc(cur.name)} seems to be away.</span>${replayButton(s)}<button class="btn small" data-do="skip" data-arg="${cur.id}">Skip their turn</button>`;
  else status = `<b>${esc(cur.name)}’s turn</b><span>${lastMove(s)}${replayButton(s)}</span>`;

  const groups = table.map((g, i) => {
    const a = E.analyse(g);
    const locked = d && lockedGroup(g);
    const tiles = a.tiles.map(({ id, as }) => tile(id, {
      as, live: !!d && !locked,
      cls: replay ? (placed.includes(id) ? 'recent' : '') : own.has(id) ? 'mine' : s.at[id] > s.t - s.players.length ? 'recent' : '',
    })).join('');
    const plus = d && selected.size && !locked && !g.every((x) => selected.has(x))
      ? `<button class="plus" data-do="put" data-arg="g${i}" aria-label="Put selected tiles here">+</button>` : '';
    return `<div class="group ${d && !a.valid ? 'bad' : ''} ${locked ? 'locked' : ''}" ${d ? `data-drop="g${i}"` : ''}>${tiles}${plus}</div>`;
  }).join('');
  const spot = d ? `<button class="fresh-spot ${selected.size ? 'ready' : ''}" data-do="put" data-arg="new" data-drop="new">${selected.size ? 'Tap to put here' : 'Drag tiles here to start a new group'}</button>` : '';
  const empty = !table.length && !d ? '<p class="empty">Nothing on the table yet.</p>' : '';

  let hint = '';
  let warn = false;
  let actions = '';
  let sort = `<button class="btn" data-do="sort" aria-label="Sort my tiles by ${(sortBy === 'color') === !savedRack() ? 'number' : 'colour'}">Sort</button>`;
  if (d) {
    const changed = d.history.length > 0;
    if (changed && !check.ok) { hint = check.why; warn = true; }
    else if (check.ok) hint = `Looks good! ${plural(check.played.length, 'tile')} played.`;
    else if (!s.opened[pid]) hint = `Your first play needs groups adding up to ${E.OPENING}. Can’t? Take a tile.`;
    else hint = s.pool.length ? 'Play tiles, or take one if you’re stuck.' : 'No tiles left to take. Play or pass.';
    if (selected.size && [...selected].some((i) => own.has(i) && !d.hand.includes(i)) && [...selected].every((i) => own.has(i))) {
      sort = '<button class="btn" data-do="put" data-arg="rack">Back to rack</button>';
    }
    // Always there, each in its own place: taking a tile can't be undone, so its button must never appear where another was just tapped.
    const off = changed ? '' : 'disabled';
    actions += `<button class="btn" data-do="undo" ${off}>Undo</button><button class="btn" data-do="reset" ${off}>Start over</button>`;
    if (changed) {
      actions += `<button class="btn main" data-do="done" ${!check.ok || busy ? 'disabled' : ''}>${busy ? 'Sending…' : 'Done'}</button>`;
    } else {
      actions += `<button class="btn main" data-do="draw" ${busy ? 'disabled' : ''}>${busy ? 'One moment…' : s.pool.length ? 'Take a tile' : 'Pass'}</button>`;
    }
  } else if (replay) {
    actions = `<button class="btn main" data-do="stopReplay" ${replay.back ? 'aria-label="Back to the review">Back' : '>Stop replay'}</button>`;
    if (replay.back) {
      const { i, which } = replay.back, other = which === 'best' ? 'mine' : 'best';
      const again = `<button class="btn" data-do="watch" data-arg="${i}:${which}">Watch again</button>`;
      actions = again + (canWatch(review?.turns[i], other) ? `<button class="btn" data-do="watch" data-arg="${i}:${other}">${other === 'best' ? 'Best move' : 'My move'}</button>` : '') + actions;
    }
  } else if (over) {
    actions = `<button class="btn main" data-do="start" ${busy || s.players.length < 2 ? 'disabled' : ''}>${canReview(s) ? 'Play again' : 'Play another round'}</button>`;
    if (canReview(s)) actions = `<button class="btn" data-do="review">Review my moves</button>${actions}`;
    else if (unrecorded(s)) hint = 'No review this time: someone had an older version of the game open.';
  } else {
    hint = `${plural(s.pool.length, 'tile')} left to take`;
  }
  if (!replay) actions = sort + actions;

  const rack = rackOrder(hand).map((id) => tile(id, { live: !over && !replay, badge: (replay?.back ? replay.move.took : s.drew[pid]) === id ? '<span class="new">new</span>' : '' })).join('');
  return `<main class="game ${d ? 'myturn' : ''}">
    <nav class="players">${chips}<button class="chip menu" data-do="menu" aria-label="Menu">☰</button></nav>
    <div class="status ${room.connected ? '' : 'offline'}">${status}</div>
    <section class="table" aria-label="Table" ${d ? 'data-drop="new"' : ''}>${groups}${spot}${empty}</section>
    <section class="tray"><p class="hint ${warn ? 'warn' : ''}">${hint}</p>
      <div class="rack" aria-label="Your tiles" ${over ? '' : 'data-drop="rack"'}>${rack}</div>
      <div class="actions ${mine && !replay?.back ? 'places' : ''}">${actions}</div></section></main>`;
}

let lastHtml = '';
function render() {
  if (drag) return; // letting go redraws; replacing a tile under a finger can lose the touch
  const s = state();
  // Somebody has moved: show that instead. A review is about an older round, so it can carry on.
  if (replay && (replay.back ? s?.phase === 'lobby' : replay.key !== replayKey())) endReplay();
  let html;
  if (onAdminPage()) html = adminScreen();
  else if (!room) html = homeScreen();
  else if (!room.loaded) html = page(`${logo}<p class="lead">Finding game ${room.code}…</p><button class="link" data-do="home">Go to the start page</button>`);
  else if (!s) html = page(`${logo}<h1>We can’t find game ${room.code}</h1><p class="lead">Check the code, or ask for the link again.</p><button class="btn main" data-do="home">Go to the start page</button>`);
  else if (room.ended) html = page(`${logo}<h1>This game has ended</h1><p class="lead">Game ${room.code} was closed. You can start a new one from the start page.</p><button class="btn main" data-do="home">Go to the start page</button>`);
  else if (!pid || !player(pid)) html = joinScreen(s);
  else if (s.phase === 'lobby') html = lobbyScreen(s);
  else html = gameScreen(s);

  if (html !== lastHtml) {
    // Background updates must not eat what somebody is typing or move the table under them.
    const field = app.contains(document.activeElement) && document.activeElement.name;
    const typed = Object.fromEntries([...app.querySelectorAll('input')].map((i) => [i.name, i.value]));
    const scroll = [$('.table')?.scrollTop, $('.rack')?.scrollTop];
    const places = motion.snapshot();
    app.innerHTML = lastHtml = html;
    for (const i of app.querySelectorAll('input')) if (typed[i.name] !== undefined) i.value = typed[i.name];
    if (field) $(`[name="${field}"]`, app)?.focus();
    fit();
    const now = $('.chip.turn');
    if (now) now.parentElement.scrollLeft = now.offsetLeft - 8; // keep whoever's turn it is in view
    if ($('.table')) { $('.table').scrollTop = scroll[0] || 0; $('.rack').scrollTop = scroll[1] || 0; }
    if (replay?.after) $('.table .tile.recent')?.scrollIntoView({ block: 'nearest' });
    motion.play(places, room, pid, replay && { slow: replay.after, review: !!replay.back });
  }
  // First in the title, so it still shows when the tab or taskbar button cuts it short.
  document.title = s && pid && !room.ended && isMyTurn() ? '(YOUR TURN) Rackety' : 'Rackety';
  offerUpdate();
  if (room?.ended) { if (dialog.open) dialog.close(); } else if (s && player(pid)) { announce(s); if (dialog.open && dialog.dataset.kind === 'review') drawReview(); }
}

/**
 * Puts the groups where they were last shown, and returns a function that then reorders them to leave fewer gaps.
 * That only changes the screen: each group's data-drop still says which one it is. Nothing is reordered in the
 * middle of somebody's turn or as a replay lands, when the groups have to stay where people are looking.
 */
function seatGroups(el) {
  const seat = (g) => {
    const votes = new Map();
    for (const t of g.querySelectorAll('.tile')) {
      const n = seats.get(+t.dataset.tile);
      if (n !== undefined) votes.set(n, (votes.get(n) || 0) + 1);
    }
    return [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1e6; // new groups go last
  };
  const spot = $('.fresh-spot', el);
  const place = (order) => {
    if (order.some((g, i) => g !== el.children[i])) for (const g of order) el.insertBefore(g, spot);
  };
  const groups = [...el.querySelectorAll('.group')].map((g) => [seat(g), g]).sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  place(groups);
  if (selected.size || replay?.after || (spot && draft?.history.length)) return () => {};
  return () => {
    const css = getComputedStyle(el);
    const room = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const widths = groups.map((g) => g.getBoundingClientRect().width);
    place(pack(widths, room, parseFloat(css.columnGap), spot ? parseFloat(getComputedStyle(spot).minWidth) : 0).map((i) => groups[i]));
  };
}

/** Use the largest tiles that fit without scrolling. */
function fit() {
  const shrink = (el, max, min, tidy) => {
    if (!el) return;
    for (let t = max; t >= min; t -= 2) {
      el.style.setProperty('--t', t + 'px');
      tidy?.();
      if (el.scrollHeight <= el.clientHeight + 1) break;
    }
  };
  const big = innerWidth >= 900 && innerHeight >= 700;
  const rack = $('.rack');
  document.querySelectorAll('.scrolls').forEach((el) => el.classList.remove('scrolls'));
  if (rack) {
    // Two rows leaves the most room for the table, so allow somewhat smaller tiles to get there.
    const twoRows = (t) => 2 * t * 1.3 + 5 + 17 + 1;
    let t = big ? 58 : innerHeight <= 480 ? 40 : 46;
    for (; t >= 38; t -= 2) {
      rack.style.setProperty('--t', t + 'px');
      if (rack.scrollHeight <= Math.max(twoRows(t), 75)) break;
    }
    if (t < 38) shrink(rack, 40, 30);
  }
  const table = $('.table');
  const tidy = table && seatGroups(table);
  shrink(table, big ? 54 : 42, 28, tidy);
  // Still too much to show: leave a strip beside the tiles for a finger to scroll with.
  for (const [el, slack] of [[rack, 16], [table, 1]]) el?.classList.toggle('scrolls', el.scrollHeight > el.clientHeight + slack);
  if (!table) return;
  if (table.matches('.scrolls')) tidy(); // the strip makes the rows narrower
  seats = new Map([...table.querySelectorAll('.group')].flatMap((g, i) => [...g.querySelectorAll('.tile')].map((t) => [+t.dataset.tile, i])));
}
addEventListener('resize', () => { if (!drag) { motion.settle(); fit(); } });

function announce(s) {
  const key = turnKey();
  const watched = seenTurn !== null; // not when opening a round that was already over
  if (s.phase === 'play' && key !== seenTurn) {
    seenTurn = key;
    seenResult = null;
    if (dialog.open && dialog.dataset.kind === 'results') dialog.close();
    if (isMyTurn()) { toast('Your turn!', 'turn'); chime(); }
  }
  if (s.phase === 'over' && seenResult !== s.round) { seenResult = s.round; showResults(); if (watched && s.result.winner === pid) motion.celebrate(dialog); }
}

// ---------- dialogs ----------
function show(html, kind = '') {
  dialog.innerHTML = html;
  dialog.dataset.kind = kind;
  if (dialog.open) return;
  dialog.showModal();
  if (kind !== 'results') motion.openDialog(dialog);
}
dialog.addEventListener('click', (e) => { if (e.target === dialog && !updating()) dialog.close(); });
dialog.addEventListener('cancel', (e) => { if (updating()) e.preventDefault(); });

// ---------- a newer version of the site ----------
const updating = () => dialog.open && dialog.dataset.kind === 'update';

let refetching = false;
const canRemember = () => { try { sessionStorage.setItem('rackety.test', '1'); return true; } catch { return false; } };

/** Asks somebody with an old copy of the game to update. An unfinished turn is remembered, so nothing is lost. */
function offerUpdate(now = false) {
  if (mixed && !updating() && !refetching) {
    // Nothing to ask: this only fetches the files again. Without storage there is no telling whether that was just tried.
    if (canRemember() && !justTried()) { refetching = true; return void update(); }
    return show('<h2>Almost there</h2><p>Part of the new version is still on its way. Wait a minute, then tap the button. Your game is safe.</p><div class="stack"><button class="btn main" data-do="update">Try again</button></div>', 'update');
  }
  if (!newer(room?.app) || updating() || room?.ended || busy || drag || replay) return;
  // Once somebody has moved with the newer version, this one can't. Until then it can wait for a quiet moment.
  const must = newer(room?.app) === room?.app;
  const settled = !dialog.open && !draft?.history.length && document.activeElement?.tagName !== 'INPUT' && !justTried();
  if (!must && !now && !settled) return;
  show(`<h2>Time to update</h2><p>There’s a new version of Rackety. Tap the button to get it. It only takes a moment, and your game will be just as you left it.</p>
    ${justTried() ? '<p class="note">The new version is still on its way. Wait a minute, then tap again.</p>' : ''}
    <div class="stack"><button class="btn main" data-do="update">Update now</button></div>`, 'update');
}
const checkForUpdate = async () => { if (document.visibilityState === 'visible') { await askSite(); render(); } };
document.addEventListener('visibilitychange', checkForUpdate);
setInterval(checkForUpdate, 5 * 60_000);

function confirmBox(title, text, yes, onYes) {
  show(`<h2>${title}</h2><p>${text}</p><div class="stack"><button class="btn main" id="yes">${yes}</button><button class="btn" data-do="close">Cancel</button></div>`);
  $('#yes').onclick = () => { dialog.close(); onYes(); };
}

function showResults() {
  const s = state();
  const { winner, blocked, delta } = s.result;
  const rows = [...s.players].sort((a, b) => s.scores[b.id] - s.scores[a.id]).map((p) => `<tr class="${p.id === winner ? 'win' : ''}">
    <td>${esc(p.name)}</td><td>${delta[p.id] === undefined ? '–' : (delta[p.id] > 0 ? '+' : '') + delta[p.id]}</td><td>${s.scores[p.id]}</td></tr>`).join('');
  show(`<h2>${winner === pid ? 'You won the round!' : `${esc(nameOf(winner))} won the round`}</h2>
    <p>${blocked ? 'Nobody could play, so the smallest rack wins.' : 'They used every tile on their rack.'.replace('They', winner === pid ? 'You' : 'They').replace('their', winner === pid ? 'your' : 'their')}</p>
    <table class="scores"><tr><th>Player</th><th>This round</th><th>Total</th></tr>${rows}</table>
    ${unrecorded(s) ? '<p class="note">This round can’t be reviewed, because someone had an older version of the game open. Before the next round, everyone should refresh the page.</p>' : ''}
    <div class="stack"><button class="btn main" data-do="start">Play another round</button>${canReview(s) ? '<button class="btn" data-do="review">Review my moves</button>' : ''}<button class="btn" data-do="close">Look at the table</button></div>`, 'results');
}

// ---------- reviewing a finished round ----------
/** The latest finished round, which stays available while the next one is played. */
const reviewLog = (s) => (s.phase === 'over' ? finishedLog(s) : s.prev);
const canReview = (s) => !!reviewLog(s)?.ids.includes(pid);
/** A finished round this player was in, but that wasn't written down in full (see finishedLog). */
const unrecorded = (s) => s.phase === 'over' && s.result.delta[pid] !== undefined && !finishedLog(s);

function endReview() {
  review?.worker?.terminate();
  review = null;
}

function openReview() {
  const log = reviewLog(state());
  if (!log) return;
  if (replay) { endReplay(); render(); } // it may be from the round before this one
  if (JSON.stringify(review?.log) !== JSON.stringify(log) || review.pid !== pid) {
    endReview();
    const mine = (review = { log, pid, turns: turnsOf(log, pid), scroll: 0 });
    const ask = mine.turns.map(({ table, hand, opened }) => ({ table, hand, opened }));
    const found = (i, best) => {
      if (review !== mine) return;
      // Never claim less than what was really played.
      mine.turns[i].best = best && best.played.length > mine.turns[i].played.length ? best : null;
      if (dialog.open && dialog.dataset.kind === 'review') drawReview();
    };
    mine.worker = new Worker(new URL('./review-worker.js', import.meta.url), { type: 'module' });
    mine.worker.onmessage = ({ data }) => found(data.i, data.best);
    mine.worker.onerror = async () => { // too old a browser for this kind of worker: do it here, a turn at a time
      mine.worker = null;
      const { bestMove } = await import('./solver.js');
      for (const [i, turn] of ask.entries()) {
        if (review !== mine) return;
        if (mine.turns[i].best === undefined) found(i, bestMove(turn));
        await new Promise((r) => setTimeout(r));
      }
    };
    mine.worker.postMessage(ask);
  }
  showReview();
}

function showReview() {
  if (!review) return;
  const { scroll } = review;
  if (dialog.open) dialog.close();
  show('<div class="review"></div>', 'review');
  drawReview();
  dialog.scrollTop = scroll;
}

const faces = (ids) => sortHand(ids).map((id) => { const f = tileFace(id); return `<span class="tile ${f.cls}" role="img" aria-label="${f.label}">${f.html}</span>`; }).join('');

function drawReview() {
  const { turns } = review;
  const s = state();
  const missed = (t) => t.best.played.length - t.played.length;
  const done = turns.filter((t) => t.best !== undefined);
  const short = done.filter((t) => t.best);
  const tiles = short.reduce((n, t) => n + missed(t), 0);
  const side = (i, which, label, ids) => `<button class="move" data-do="watch" data-arg="${i}:${which}"><span>▶ ${label}</span><span class="faces">${faces(ids)}</span></button>`;
  const row = (t, i) => {
    const verdict = t.best === undefined ? 'Working it out…' : t.best ? `${plural(missed(t), 'more tile')} possible`
      : t.played.length ? '✓ Best move' : t.opened ? '✓ Nothing to play' : `✓ No ${E.OPENING} points yet`;
    const did = t.type === 's' ? 'You were skipped' : t.played.length ? `You played ${t.played.length}` : t.took === null ? 'You passed' : 'You took a tile';
    const yours = canWatch(t, 'mine') ? side(i, 'mine', did, t.played.length ? t.played : [t.took]) : `<p class="move">${did}</p>`;
    return `<li class="${t.best ? 'missed' : ''}"><h3>Turn ${i + 1}<small>${verdict}</small></h3>${yours}${t.best ? side(i, 'best', `Best: play ${t.best.played.length}`, t.best.played) : ''}</li>`;
  };
  const summary = done.length < turns.length ? `Checking turn ${done.length + 1} of ${turns.length}…`
    : short.length ? `You found the best move on ${turns.length - short.length} of ${plural(turns.length, 'turn')}. On the others you could have put down ${plural(tiles, 'more tile')} in all.`
      : 'You found the best move every time!';
  const next = s.phase === 'play' && `<p class="note">${isMyTurn() ? 'The next round has started and it’s your turn.' : 'The next round has started.'}</p>`;
  const html = `<h2>Your moves</h2><p>${summary}</p>${next || ''}
    <p class="small">The best move is the one that puts down the most tiles. Tap a move to watch it.</p>
    <ol class="turns">${turns.map(row).join('')}</ol>
    <div class="stack foot"><button class="btn main" data-do="${s.phase === 'over' ? 'results' : 'close'}">${s.phase === 'over' ? 'Back to the scores' : 'Back to the game'}</button></div>`;
  const el = $('.review', dialog);
  if (review.html === html && el.firstChild) return;
  review.html = html;
  const at = dialog.scrollTop, on = dialog.contains(document.activeElement) && document.activeElement.dataset.arg;
  el.innerHTML = html;
  dialog.scrollTop = at;
  if (on) $(`[data-arg="${on}"]`, dialog)?.focus({ preventScroll: true });
}

/** Passing changes nothing, so there is nothing to watch. */
const canWatch = (t, which) => !!t && (which === 'best' ? !!t.best : t.played.length > 0 || t.took !== null);

function watch(arg) {
  const [i, which] = arg.split(':');
  const t = review.turns[i], best = which === 'best';
  if (busy || drag || (replay && !replay.back) || !$('.table')) return;
  if (dialog.open) { review.scroll = dialog.scrollTop; dialog.close(); }
  const placed = best ? t.best.played : t.played;
  runReplay({
    text: `Turn ${+i + 1}: ${best ? `the best move plays ${plural(placed.length, 'tile')}` : placed.length ? `you played ${plural(placed.length, 'tile')}` : `you ${t.type === 's' ? 'were skipped' : 'took a tile'}`}`,
    placed, took: best ? null : t.took,
    tables: [t.table, best ? t.best.table : t.tableAfter],
    hands: [t.hand, best ? t.hand.filter((id) => !placed.includes(id)) : t.handAfter],
  }, { i, which });
}

const HELP = `<h2>How to play</h2><p>Be the first to get rid of all your tiles.</p><ul>
  <li><b>A run</b> is 3 or more numbers in a row in one colour, like red 4, 5, 6.</li>
  <li><b>A set</b> is the same number in 3 or 4 different colours.</li>
  <li><b>On your turn,</b> drag tiles to the table, then press Done. You can also tap tiles, then tap where they go.</li>
  <li><b>Your rack</b> is yours to arrange. Drag tiles around on it any time, even while you wait, or press Sort to tidy up.</li>
  <li><b>Your first play</b> must add up to ${E.OPENING} or more using only your own tiles.</li>
  <li><b>After that,</b> you can add to any group on the table, or move its tiles around to make new ones. Everything has to be a proper run or set when you finish.</li>
  <li><b>A star</b> can stand in for any tile. Getting caught with one costs 30 points.</li>
  <li><b>Can’t play?</b> Take a tile, and your turn ends.</li>
  <li><b>Missed a move?</b> Press Replay above the table to watch the last one again.</li>
  <li><b>What did you miss?</b> After a round, press Review my moves to compare each turn with the best move.</li>
  <li><b>Lost your connection?</b> Just open the link again. Nothing is lost.</li></ul>
  <div class="stack"><button class="btn main" data-do="close">Got it</button></div>`;

function slackBox() {
  const s = state();
  const now = s.slack || store.get('slack', null); // what this device used last time saves typing
  show(`<h2>Slack notifications</h2><p>${s.slack ? 'On. ' : ''}Posts in a Slack channel each time it’s somebody’s turn. One person sets this up for everyone.</p>
    <form data-submit="slack"><label>Webhook address
      <input name="url" autocomplete="off" spellcheck="false" placeholder="https://hooks.slack.com/services/…" value="${esc(now?.url || '')}"></label>
      <p class="small">Slack member IDs, so each person’s phone buzzes. In Slack: open their profile, ⋮, Copy member ID.</p>
      ${s.players.map((p) => `<label>${esc(p.name)}<input name="who" data-name="${esc(p.name)}" autocomplete="off" spellcheck="false" placeholder="U… (optional)" value="${esc(slack.memberOf(now, p.name))}"></label>`).join('')}
      <p class="note" role="status"></p>
      <div class="stack"><button class="btn main">Save</button><button type="button" class="btn" data-do="testSlack">Send a test message</button>
      ${s.slack ? '<button type="button" class="btn" data-do="slackOff">Turn off</button>' : ''}<button type="button" class="link" data-do="close">Cancel</button></div></form>`, 'slack');
}
const slackNote = (text) => { const n = $('.note', dialog); if (n) n.textContent = text; }; // a toast would be behind the dialog
/** The settings as typed, or null after saying what is wrong with them. */
function slackForm() {
  const url = slack.cleanUrl($('[name=url]', dialog).value);
  if (!url) return slackNote('That isn’t a webhook address. It starts with https://hooks.slack.com/services/'), null;
  const members = [];
  for (const el of dialog.querySelectorAll('[name=who]')) {
    const id = slack.cleanMember(el.value);
    if (id === null) return slackNote(`${el.dataset.name}’s member ID doesn’t look right. It starts with U, like U012AB3CD.`), null;
    members.push([el.dataset.name, id]);
  }
  return slack.withMembers(state().slack || store.get('slack', null), url, members);
}

async function share() {
  const url = linkFor(room.code);
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ title: 'Rackety', text: 'Come and play! Tap to join:', url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied. Paste it in a message to your family.'); }
  catch { show(`<h2>Send this link</h2><p style="overflow-wrap:anywhere;user-select:all"><b>${esc(url)}</b></p><div class="stack"><button class="btn main" data-do="close">OK</button></div>`); }
}

function takeSeat(id) {
  pid = id;
  rememberSeat(room.code, id, nameOf(id));
  room.identify(id);
  render();
}

const setClosed = (code, closed) => adminDo(async () => {
  await setDeactivated(admin.token, code, closed);
  admin.games = admin.games.map((g) => (g.code === code ? { ...g, closed } : g));
});

// ---------- buttons ----------
const actions = {
  home() { location.hash = ''; },
  admin() { location.hash = 'admin'; },
  refreshAdmin,
  signOut() { if (busy) return; setAdmin(null); render(); },
  deactivate(code) {
    confirmBox(`Deactivate game ${code}?`, 'It ends for everyone straight away and leaves their start pages. You can reactivate it later.', 'Deactivate', () => setClosed(code, true));
  },
  reactivate(code) { setClosed(code, false); },
  open(code) { location.hash = code; },
  help() { show(HELP); },
  close() { dialog.close(); },
  share,
  slack: slackBox,
  async testSlack() {
    const set = slackForm();
    if (!set) return;
    slackNote('Sending…');
    slackNote(await slack.post(set.url, slack.testText(set, state().players.map((p) => p.name)))
      ? 'Sent. Look in the Slack channel, then press Save.' : 'Slack didn’t take it. Check the webhook address and your connection.');
  },
  async slackOff() {
    dialog.close();
    if (await act(({ slack: _, ...s }) => s)) { store.set('slack', null); toast('Slack notifications are off.'); }
  },
  async create() {
    if (busy) return;
    busy = true; render();
    try { const set = store.get('slack', null); location.hash = await createRoom({ ...E.newGame(), ...(set && { slack: set }) }); }
    catch (e) { toast(e.message.startsWith('The game server') ? e.message : 'Couldn’t reach the game server. Check your internet and try again.'); }
    finally { busy = false; render(); }
  },
  claim(id) {
    if (!room.isOnline(id)) return takeSeat(id);
    confirmBox(`Are you ${esc(nameOf(id))}?`, `${esc(nameOf(id))} is connected on another device or browser right now.`, 'Yes, that’s me', () => takeSeat(id));
  },
  remove(id) {
    const name = esc(nameOf(id));
    confirmBox(`Remove ${name}?`, state().phase === 'play' ? 'Their tiles go back in the pile and the round carries on.' : 'They can join again with the link.',
      `Remove ${name}`, () => act((s) => E.removePlayer(s, id)));
  },
  start() {
    if (dialog.open) dialog.close();
    if (newer(room.app) && !justTried()) return offerUpdate(true); // so that the whole round is played on the new version
    act((s) => (s.phase === 'play' ? s : E.startRound(s)));
  },
  update() { const b = $('[data-do=update]', dialog); b.disabled = true; b.textContent = 'Updating…'; update(); },
  put(target) {
    if (!selected.size) return;
    if (target === 'rack') putBack = performance.now();
    moveTiles([...selected], target);
  },
  undo() { undo(false); },
  reset() { undo(true); },
  done() { const table = currentDraft().table; act((s) => E.playTiles(s, pid, table)); },
  draw() { act((s) => E.drawTile(s, pid)); },
  skip(id) {
    const t = state().t;
    confirmBox(`Skip ${esc(nameOf(id))}’s turn?`, 'They’ll be given a tile and can carry on when they’re back.', 'Skip their turn',
      () => act((s) => { if (s.t !== t) throw new E.RuleError('They’ve already taken their turn.'); return E.drawTile(s, id, pid); }));
  },
  sort() {
    if (performance.now() - putBack < 500) return; // a second tap on Back to rack, which was in the same place
    if (savedRack()) store.set('rack', null); // first tidy up, then switch on the next press
    else { sortBy = sortBy === 'color' ? 'number' : 'color'; store.set('sort', sortBy); }
    render();
  },
  results: showResults,
  review: openReview,
  watch,
  replay: startReplay,
  stopReplay,
  player(id) {
    const s = state();
    if (id === pid) return actions.menu();
    const turn = E.currentPlayer(s)?.id === id;
    show(`<h2>${esc(nameOf(id))}</h2><p>${room.isOnline(id) ? 'Here now.' : 'Away right now. They can open the link again to carry on.'} Total score: ${s.scores[id]}.</p>
      <div class="stack">${turn ? `<button class="btn" data-do="skip" data-arg="${id}">Skip their turn</button>` : ''}
      <button class="btn" data-do="remove" data-arg="${id}">Remove from the game</button><button class="btn main" data-do="close">Close</button></div>`);
  },
  menu() {
    show(`<h2>Game ${room.code}</h2><div class="stack"><button class="btn main" data-do="share">Send the link again</button>
      <button class="btn" data-do="help">How to play</button>
      ${canReview(state()) ? '<button class="btn" data-do="review">Review my moves from the last round</button>' : ''}
      <button class="btn" data-do="slack">Slack notifications: ${state().slack ? 'on' : 'off'}</button>
      <button class="btn" data-do="mute">Turn sound ${store.get('mute', false) ? 'on' : 'off'}</button>
      <button class="btn" data-do="switchPlayer">I’m not ${esc(nameOf(pid))}</button>
      <button class="btn" data-do="home">Go to the start page</button><button class="link" data-do="close">Close</button></div>`);
  },
  mute() { store.set('mute', !store.get('mute', false)); actions.menu(); },
  switchPlayer() { dialog.close(); rememberSeat(room.code, null); pid = null; room.pid = null; draft = null; render(); },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]');
  if (b && !b.disabled) return void actions[b.dataset.do](b.dataset.arg);
  const t = e.target.closest('.tile[data-id]');
  if (t && e.detail === 0) toggle(+t.dataset.id); // keyboard; pointers are handled below
});

document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const value = new FormData(form);
  if (form.dataset.submit === 'code') {
    const code = cleanCode(value.get('code'));
    if (code.length !== 5) return toast('Game codes have 5 letters.');
    location.hash = code;
  } else if (form.dataset.submit === 'admin') {
    await adminDo(async () => { setAdmin(await adminSignIn(value.get('password'))); });
    if (admin) refreshAdmin();
  } else if (form.dataset.submit === 'slack') {
    const set = slackForm();
    if (!set) return;
    dialog.close();
    if (await act((s) => ({ ...s, slack: set }))) { store.set('slack', set); toast('Slack notifications are on.'); }
  } else if (form.dataset.submit === 'name') {
    const name = value.get('name').trim();
    const id = 'p' + Array.from(crypto.getRandomValues(new Uint32Array(2)), (x) => x.toString(36)).join(''); // rules allow under 20 characters
    if (await act((s) => E.addPlayer(s, { id, name }))) takeSeat(id);
  }
});

// ---------- tapping and dragging tiles ----------
let putBack = -Infinity; // when Back to rack was last pressed
function toggle(id) {
  if (!isMyTurn()) return;
  if (!selected.delete(id)) selected.add(id);
  render();
}

// A tile always drags, whichever way it is pulled. Scrolling is done from the space around the tiles (see .scrolls).
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.tile[data-id]');
  if (drag && e.isPrimary) dropEverything(); // a touch that never reported its end
  if (!el || drag || busy || e.button) return;
  drag = { id: +el.dataset.id, x: e.clientX, y: e.clientY, cx: e.clientX, cy: e.clientY, pointer: e.pointerId, touch: e.pointerType === 'touch', dx: 0, dy: 0 };
  if (drag.touch) { // aim with the middle of the tile, wherever on it the finger landed
    const r = el.getBoundingClientRect();
    drag.dx = r.left + r.width / 2 - e.clientX;
    drag.dy = r.top + r.height / 2 - e.clientY;
  }
});

// Stops the browser from scrolling, refreshing or going back in the middle of a drag.
document.addEventListener('touchmove', (e) => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });

function dropEverything() {
  drag = null;
  lastHtml = '';
  $('#ghost').replaceChildren();
  showCaret(null);
  render();
}

function lift() {
  motion.settle();
  drag.active = true;
  drag.ids = selected.has(drag.id) ? [...selected] : [drag.id];
  const lifted = drag.ids.map((id) => $(`.tile[data-id="${id}"]`)).filter(Boolean);
  const ghost = $('#ghost');
  ghost.style.setProperty('--t', Math.max(38, lifted[0]?.offsetWidth || 0) * (drag.touch ? 1.15 : 1) + 'px');
  ghost.replaceChildren(...lifted.map((el) => { const c = el.cloneNode(true); c.classList.remove('sel'); return c; }));
  lifted.forEach((el) => el.classList.add('lifted'));
}

function follow() {
  const g = $('#ghost');
  const { x, y } = aim(drag);
  const box = ghostBox(drag);
  g.style.transform = `translate(${box.left}px, ${box.top}px)`;
  const over = dropAt(drag);
  document.querySelectorAll('.over').forEach((el) => el !== over && el.classList.remove('over'));
  if (over && !over.matches('.table')) over.classList.add('over');
  showCaret(over?.dataset.drop === 'rack' ? rackSpot(x, y, drag.ids) : null);
  edgeScroll();
}

addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointer) return;
  drag.cx = e.clientX; drag.cy = e.clientY;
  if (!drag.active) {
    if (Math.hypot(drag.cx - drag.x, drag.cy - drag.y) < 8) return;
    lift();
  }
  follow();
});

const aim = (d) => ({ x: d.cx + d.dx, y: d.cy + d.dy });
function ghostBox(d) {
  const { x, y } = aim(d);
  const { offsetWidth: w, offsetHeight: h } = $('#ghost');
  const left = x - w / 2, top = y - h / 2 - (d.touch ? 14 : 10);
  return { left, top, right: left + w, bottom: top + h };
}

/** Where letting go would put the tiles. A group catches any tile that visibly overlaps it, not just one centred on it. */
function dropAt(d) {
  const { x, y } = aim(d);
  const rack = $('.rack[data-drop]');
  if (rack && y >= rack.getBoundingClientRect().top) return rack; // a little low or wide still counts
  const under = document.elementFromPoint(x, y)?.closest('[data-drop]');
  if (under?.matches('.group')) return under;
  const g = ghostBox(d);
  const view = $('.table').getBoundingClientRect();
  const near = 6;
  const enough = 0.15 * $('#ghost').firstChild.offsetWidth * (g.bottom - g.top); // of one tile
  let best = null;
  for (const el of document.querySelectorAll('.group[data-drop]:not(.locked)')) {
    const r = el.getBoundingClientRect();
    const w = Math.min(g.right, r.right + near) - Math.max(g.left, r.left - near);
    const h = Math.min(g.bottom, r.bottom + near, view.bottom) - Math.max(g.top, r.top - near, view.top);
    if (w <= 0 || h <= 0 || w * h < enough) continue;
    const home = d.ids.every((id) => el.querySelector(`[data-id="${id}"]`)); // where they came from: any other group wins
    if (!best || (best.home && !home) || (best.home === home && w * h > best.area)) best = { el, home, area: w * h };
  }
  return best?.el || under;
}

/** Where in the rack a drop at this point lands: the tile it goes before (null for the end) and where to draw the marker. */
function rackSpot(x, y, moving) {
  const rack = $('.rack');
  const box = rack.getBoundingClientRect();
  // Layout positions, not drawn ones: the tiles are nudged apart while something hovers over them.
  const tiles = [...rack.children].map((el) => {
    const left = box.left + el.offsetLeft - rack.offsetLeft;
    const top = box.top + el.offsetTop - rack.offsetTop - rack.scrollTop;
    return { el, id: +el.dataset.id, top: el.offsetTop, r: { left, top, width: el.offsetWidth, height: el.offsetHeight, right: left + el.offsetWidth } };
  });
  if (!tiles.length) return { before: null };
  const off = ({ r }) => Math.abs(r.top + r.height / 2 - y);
  const row = tiles.reduce((a, b) => (off(b) < off(a) ? b : a)).top;
  const inRow = tiles.filter((t) => t.top === row);
  const next = inRow.find(({ r }) => r.left + r.width / 2 > x);
  const last = inRow.at(-1);
  const rest = tiles.slice(next ? tiles.indexOf(next) : tiles.indexOf(last) + 1);
  return {
    before: rest.find((t) => !moving.includes(t.id))?.id ?? null,
    x: next ? next.r.left - 2 : last.r.right + 2,
    r: (next || last).r,
    left: inRow.slice(0, next ? inRow.indexOf(next) : undefined).map((t) => t.el),
    right: next ? inRow.slice(inRow.indexOf(next)).map((t) => t.el) : [],
  };
}

const caret = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'caret', hidden: true }));
function showCaret(spot) {
  caret.hidden = !spot?.r;
  for (const el of $('.rack')?.children || []) {
    el.classList.toggle('part-left', !!spot?.left?.includes(el));
    el.classList.toggle('part-right', !!spot?.right?.includes(el));
  }
  if (spot?.r) Object.assign(caret.style, { left: `${spot.x - 2}px`, top: `${spot.r.top - 2}px`, height: `${spot.r.height + 4}px` });
}

function edgeScroll() {
  if (drag.scrolling) return;
  drag.scrolling = true;
  const since = new Map(); // when the tile reached an edge: only passing over one must not scroll
  const step = (now) => {
    if (!drag?.active) return;
    for (const [t, edge, speed] of [[$('.table'), 36, 6], [$('.rack'), 18, 3]]) {
      const r = t.getBoundingClientRect();
      const was = t.scrollTop;
      const { y } = aim(drag);
      const way = y > r.top && y < r.top + edge ? -1 : y > r.bottom - edge && (y < r.bottom || t.matches('.rack')) ? 1 : 0;
      if (!way) since.delete(t);
      else if (!since.has(t)) since.set(t, now);
      else if (now - since.get(t) > 300) t.scrollTop += way * speed;
      if (t.scrollTop !== was) follow(); // keep the marker on the tiles as they move
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function endDrag(e, cancelled) {
  if (!drag || e.pointerId !== drag.pointer) return;
  const d = drag;
  drag = null;
  if (!d.active) {
    if (!cancelled) toggle(d.id);
    return render(); // anything that arrived while the finger was down
  }
  if (!cancelled) { d.cx = e.clientX; d.cy = e.clientY; }
  const { x, y } = aim(d);
  const target = cancelled ? null : dropAt(d)?.dataset.drop;
  motion.release(d.ids, [...$('#ghost').children]);
  $('#ghost').replaceChildren();
  showCaret(null);
  const before = target === 'rack' ? rackSpot(x, y, d.ids).before : undefined;
  lastHtml = ''; // force a clean redraw, whatever happened during the drag
  if (target && isMyTurn() && d.ids.every((id) => currentDraft().table.flat().includes(id) || currentDraft().hand.includes(id))) moveTiles(d.ids, target, before);
  else if (target === 'rack' && !isMyTurn() && d.ids.every((id) => state().hands[pid]?.includes(id))) arrange(d.ids, before);
  render();
}
addEventListener('pointerup', (e) => endDrag(e, false));
addEventListener('pointercancel', (e) => endDrag(e, true));

route();
checkForUpdate();
