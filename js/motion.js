// Movement. Every redraw replaces the whole screen, so nothing here is needed for the game to work:
// it notes where the tiles were, lets the redraw happen, then flies a copy of each tile that moved
// from the old place to the new one while the real tile (already in place and tappable) stays hidden.
import { currentPlayer } from './engine.js';

const $ = (s) => document.querySelector(s);
const layer = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'flights', inert: true }));
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => calm.matches || document.hidden;

const MOVE = { duration: 240, easing: 'cubic-bezier(.2, .8, .3, 1)' };
const TRAVEL = { duration: 480, easing: 'cubic-bezier(.3, .7, .2, 1)' };
const REPLAY = { duration: 900, easing: 'ease-in-out' };
const REVIEW = { duration: 1600, easing: 'ease-in-out' };
const DEAL_GAP = 45;

let flights = []; // { id, el, copy, anim, wait, how }
let released = new Map(); // tiles just let go of, by id: where the finger left them
let before = null; // the last game drawn: { code, round, t, pool }
let greeted = false;

const spotOf = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
};
const inView = (el, spot) => {
  const box = el.closest('.table, .rack').getBoundingClientRect();
  return spot.y > box.top && spot.y < box.bottom;
};

/** Finish all movement now. */
export function settle() {
  for (const f of flights) { clearTimeout(f.timer); f.anim.cancel(); f.el.classList.remove('flying'); }
  flights = [];
  layer.replaceChildren();
}

/** Milliseconds until everything has landed. */
export const remaining = () => Math.max(0, ...flights.map((f) => f.wait + f.how.duration - (f.anim.currentTime || 0)));

/** Nothing may move, so a move that is only movement can't be shown. */
export const reduced = () => calm.matches;

/** Tiles are being let go of: they should travel from the finger, not from where they were picked up. */
export function release(ids, ghosts) {
  released = new Map(ids.map((id, i) => [id, ghosts[i] && spotOf(ghosts[i])]).filter(([, spot]) => spot));
}

/** Call just before a redraw. */
export function snapshot() {
  const from = new Map();
  if (!still()) {
    for (const el of document.querySelectorAll('#app .tile[data-tile]')) {
      const spot = spotOf(el);
      from.set(+el.dataset.tile, inView(el, spot) ? spot : null); // null: was there, but scrolled out of sight
    }
    for (const f of flights) { // still in the air: carry on from there
      const wait = Math.max(0, f.wait - (f.anim.currentTime || 0));
      from.set(f.id, { ...spotOf(f.copy), wait, how: f.how, fade: wait > 0 });
    }
    for (const [id, spot] of released) from.set(id, spot);
  }
  released = new Map();
  settle();
  return from;
}

function fly(el, id, from, how = MOVE) {
  const to = spotOf(el);
  if (!inView(el, to)) return;
  const dx = from.x - to.x, dy = from.y - to.y, scale = from.w / to.w;
  if (Math.hypot(dx, dy) < 1 && Math.abs(scale - 1) < 0.02) return;
  const copy = el.cloneNode(true);
  copy.removeAttribute('data-id');
  copy.classList.remove('sel'); // its lift is already part of where it is going
  copy.style.cssText = `--t:${to.w}px; position:absolute; left:${to.x - to.w / 2}px; top:${to.y - to.w * 0.65}px`;
  layer.append(copy);
  el.classList.add('flying');
  const wait = from.wait || 0;
  const start = { transform: `translate(${dx}px, ${dy}px) scale(${scale})` };
  const frames = from.fade
    ? [{ ...start, opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'none', opacity: 1 }]
    : [start, { transform: 'none' }];
  const anim = copy.animate(frames, { ...how, delay: wait, fill: 'both' });
  const flight = { id, el, copy, anim, wait, how };
  flights.push(flight);
  const land = () => {
    clearTimeout(flight.timer);
    el.classList.remove('flying');
    copy.remove();
    flights = flights.filter((f) => f !== flight);
  };
  anim.onfinish = land;
  flight.timer = setTimeout(land, wait + how.duration + 250); // never leave a tile hidden if the browser stops animating
}

/** A face-down tile goes from the middle of the table to somebody's name. */
function flyBlank(chip, from) {
  const to = spotOf(chip);
  const copy = Object.assign(document.createElement('span'), { className: 'tile blank' });
  copy.style.cssText = `--t:${from.w}px; position:absolute; left:${from.x - from.w / 2}px; top:${from.y - from.w * 0.65}px`;
  document.body.append(copy); // not in the layer: a redraw should not cut it short
  copy.animate([
    { transform: 'none', opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 },
    { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) scale(.5)`, opacity: 0 },
  ], { duration: 650, easing: 'ease-in-out', fill: 'both' }).onfinish = () => copy.remove();
}

const chipOf = (id) => [...document.querySelectorAll('.chip[data-do="player"]')].find((c) => c.dataset.arg === id);

/** Shows a tile being taken again: into this rack if it is here, otherwise face down to the player's name. */
export function replayDraw(who, id) {
  if (still()) return;
  settle();
  const middle = { ...spotOf($('.table')), w: 34, fade: true };
  const mine = $(`.rack .tile[data-tile="${id}"]`);
  const chip = chipOf(who);
  if (mine) fly(mine, id, middle, REPLAY);
  else if (chip) flyBlank(chip, middle);
}

/** Call just after a redraw, with what snapshot() returned. `replay` is { slow, review } while a move is shown again. */
export function play(from, room, pid, replay = null) {
  const slow = replay?.slow && (replay.review ? REVIEW : REPLAY);
  const s = room?.state;
  const was = before?.code === room?.code ? before : null;
  before = s ? { code: room.code, round: s.round, t: s.t, pool: s.pool.length } : null;
  if (still()) return;

  if (!greeted) {
    greeted = true;
    document.querySelectorAll('.logo .tile').forEach((el, i) => el.animate(
      [{ transform: 'translateY(-26px) rotate(-8deg)', opacity: 0 }, { transform: 'translateY(3px)', opacity: 1, offset: 0.7 }, { transform: 'none' }],
      { duration: 420, delay: i * 60, easing: 'ease-out', fill: 'backwards' }));
  }
  const table = $('.table');
  if (!s || !table || !was) return; // arriving at a game: just show it

  const dealt = s.round > was.round && !replay?.review; // a review still shows the old round
  const turned = s.t !== was.t;
  const tiles = [...document.querySelectorAll('#app .tile[data-tile]')];
  const middle = { ...spotOf(table), w: 34, fade: true };
  let n = 0;
  for (const el of tiles) {
    const id = +el.dataset.tile;
    if (dealt) { fly(el, id, { ...middle, wait: n++ * DEAL_GAP }, TRAVEL); continue; }
    if (from.has(id)) { const f = from.get(id); if (f) fly(el, id, f, f.how || slow || MOVE); continue; }
    if (el.closest('.rack')) { fly(el, id, middle, TRAVEL); continue; }
    const chip = s.last?.type === 'play' && s.at[id] >= s.t - 1 && chipOf(s.last.pid);
    if (chip) fly(el, id, { ...spotOf(chip), w: 20, fade: true, wait: slow ? 500 + n++ * 150 : n++ * 70 }, slow || TRAVEL);
    else fly(el, id, { ...spotOf(el), w: el.offsetWidth * 0.6, fade: true });
  }
  if (!dealt && turned && s.pool.length < was.pool && s.last?.pid !== pid && ['draw', 'skip'].includes(s.last?.type)) {
    const chip = chipOf(s.last.pid);
    if (chip) flyBlank(chip, middle);
  }
  if (turned) {
    const next = currentPlayer(s);
    if (next) chipOf(next.id)?.animate([{ transform: 'none' }, { transform: 'scale(1.09)' }, { transform: 'none' }], { duration: 420, easing: 'ease-in-out' });
  }
}

export function openDialog(dialog) {
  if (!still()) dialog.animate([{ transform: 'translateY(18px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: 'ease-out' });
}

/** Falling suits for the winner. They live in the dialog because nothing outside it can be drawn above it. */
export function celebrate(dialog) {
  if (still()) return;
  const bits = document.createElement('div');
  bits.className = 'confetti';
  bits.setAttribute('aria-hidden', 'true');
  dialog.append(bits);
  let left = 44;
  for (let i = left; i--;) {
    const bit = Object.assign(document.createElement('i'), { className: `c${i % 4}`, textContent: '●■▲★'[i % 4] });
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.fontSize = `${14 + Math.random() * 14}px`;
    bits.append(bit);
    const drift = (Math.random() - 0.5) * 160;
    bit.animate([
      { transform: 'translate(0, -40px)' },
      { transform: `translate(${drift}px, ${innerHeight + 40}px) rotate(${(Math.random() - 0.5) * 1080}deg)` },
    ], { duration: 1900 + Math.random() * 1500, delay: Math.random() * 900, easing: 'cubic-bezier(.3, .2, .7, .9)', fill: 'both' })
      .onfinish = () => { if (!--left) bits.remove(); };
  }
}
