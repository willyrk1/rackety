// Rackety and Cribbage each have a copy of this file. Keep them the same: `npm run shared`.
// Shared game storage on Firebase Realtime Database, using its plain REST + event-stream API.
//
// The whole game is one JSON string with a version number. The database rules only accept
// version + 1, so two people acting at once can never overwrite each other: the loser is
// refused, re-reads the game, and its action is applied again (or refused by the rules engine).
//
// Each write also says which version of the site made it (`app`). The rules refuse one from an older version than
// the game has already seen, so a copy that somebody left open can't undo what a newer one keeps track of.
//
// Both games keep their rooms side by side in one database.

import { KEY, TELLS_LEAVING } from './game.js';
import { VERSION } from './version.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEARTBEAT = 25_000;
const ONLINE_WINDOW = 75_000;
const SILENCE_LIMIT = 50_000; // the server sends a keep-alive every 30s
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes never spell anything

/** Something from config.js, such as RACKETY_DB. */
const setting = (name) => window[`${KEY.toUpperCase()}_${name}`] || '';
export const dbUrl = () => setting('DB').trim().replace(/\/+$/, '');
export const cleanCode = (c) => (c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(5)), (x) => LETTERS[x % LETTERS.length]).join('');

async function request(path, method = 'GET', body, { token, keepalive = false } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(`${dbUrl()}/${path}.json${token ? `?auth=${encodeURIComponent(token)}` : ''}`, { method, body, keepalive, signal: ctl.signal, cache: 'no-store' });
    if (res.ok) return { ok: true, data: await res.json() };
    if (res.status >= 500 || res.status === 429) throw new Error(`server ${res.status}`);
    return { ok: false, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

// Rules from before versions existed refuse `app`. When a write is refused, every other try leaves it out (or puts it back).
let bare = false;
const pack = (v, state, plain) => JSON.stringify({ v, s: JSON.stringify(state), ...(!plain && { app: VERSION }) });

export async function createRoom(state) {
  for (let i = 0; i < 4; i++) {
    const code = newCode();
    const plain = bare !== (i % 2 === 1);
    if ((await request(`rooms/${code}/game`, 'PUT', pack(1, state, plain))).ok) { bare = plain; return code; }
  }
  throw new Error('The game server refused to start a game. Its rules may not be set up yet (see the README).');
}

/** The parts of a stored game that lists show. Anyone can write to a game, so its contents may be nonsense. */
function summary(r) {
  const g = { closed: r?.closed === true, players: [], phase: '', round: 0 };
  try {
    const s = JSON.parse(r.game.s);
    Object.assign(g, { players: s.players.map((p) => ({ id: String(p.id), name: String(p.name) })), phase: s.phase, round: s.round });
  } catch { /* still listed, so it can be deactivated */ }
  return g;
}

/** Who is in this game, and has the admin deactivated it? Undefined when we can't tell. */
export async function peekGame(code) {
  try {
    const res = await request(`rooms/${code}`);
    return res.ok ? summary(res.data) : undefined;
  } catch { return undefined; }
}

// ---------- admin ----------
// Only Rackety has the page for this. It lists both games.
// The password is checked by Firebase Authentication, and the database rules only obey its token,
// so nothing here needs to be secret. The email is just the name of that one account.
const ADMIN_EMAIL = 'admin@rackety.example';
export const adminReady = () => !!(dbUrl() && setting('API_KEY'));

async function authRequest(host, path, body) {
  try {
    const res = await fetch(`${setting('AUTH') || `https://${host}.googleapis.com/v1`}/${path}?key=${encodeURIComponent(setting('API_KEY'))}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    if (res.status >= 500) throw 0;
    return await res.json();
  } catch { throw new Error('Couldn’t sign in. Check your internet and try again.'); }
}

// Firebase's tokens last an hour. The refresh token lasts until the account is changed, and gets new ones.
const session = (token, refresh) => ({ token, refresh, until: Date.now() + 50 * 60_000 });

export async function adminRenew(refresh) {
  const data = await authRequest('securetoken', 'token', { grant_type: 'refresh_token', refresh_token: refresh });
  if (data.id_token) return session(data.id_token, data.refresh_token);
  throw Object.assign(new Error('Please sign in again.'), { signedOut: true });
}

export async function adminSignIn(password) {
  const data = await authRequest('identitytoolkit', 'accounts:signInWithPassword', { email: ADMIN_EMAIL, password, returnSecureToken: true });
  if (data.idToken) return session(data.idToken, data.refreshToken);
  const why = data.error?.message || '';
  if (/^(INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND)/.test(why)) throw new Error('That password isn’t right.');
  if (why.startsWith('TOO_MANY_ATTEMPTS')) throw new Error('Too many wrong passwords. Wait a while and try again.');
  throw new Error('Admin sign-in isn’t set up properly yet (README, step 3).');
}

async function adminRequest(...args) {
  let res;
  try { res = await request(...args); }
  catch { throw new Error('Couldn’t reach the game server. Check your internet and try again.'); }
  if (!res.ok) throw new Error('The game server refused. Check its rules are up to date (README, step 3).');
  return res.data;
}

/** Every game, most recently used first. */
export async function listGames(token) {
  const rooms = (await adminRequest('rooms', 'GET', undefined, { token })) || {};
  return Object.entries(rooms).filter(([code]) => /^[A-Z]{5}$/.test(code)).map(([code, r]) => (
    { code, ...summary(r), seen: Math.max(0, ...Object.values(r.presence || {})) }
  )).sort((a, b) => b.seen - a.seen);
}

export const setDeactivated = (token, code, closed) => adminRequest(`rooms/${code}/closed`, 'PUT', String(closed), { token });

export class Room {
  constructor(code, onChange) {
    this.code = code;
    this.onChange = onChange;
    this.v = 0;
    this.state = null;
    this.app = 0; // the version of the site that last changed the game
    this.loaded = false; // have we heard from the server at all?
    this.connected = false;
    this.ended = false; // deactivated by the admin
    this.presence = {};
    this.clockSkew = 0;
    this.pid = null;
    this.retry = 0;
    this.wake = () => {
      if (document.visibilityState === 'hidden') return this.leave();
      this.beat();
      this.open(); // phones silently kill streams while asleep, so always start a fresh one
    };
    document.addEventListener('visibilitychange', this.wake);
    window.addEventListener('online', this.wake);
    window.addEventListener('pageshow', this.wake);
    this.beatTimer = setInterval(() => this.beat(), HEARTBEAT);
    this.watchTimer = setInterval(() => {
      if (Date.now() - this.heard > SILENCE_LIMIT) this.open();
      this.onChange(); // lets "away" markers appear without any traffic
    }, 10_000);
    this.open();
  }

  close() {
    this.closed = true;
    this.source?.close();
    clearInterval(this.beatTimer);
    clearInterval(this.watchTimer);
    clearTimeout(this.reopenTimer);
    document.removeEventListener('visibilitychange', this.wake);
    window.removeEventListener('online', this.wake);
    window.removeEventListener('pageshow', this.wake);
  }

  open() {
    if (this.closed) return;
    clearTimeout(this.reopenTimer);
    this.source?.close();
    this.heard = Date.now();
    const es = (this.source = new EventSource(`${dbUrl()}/rooms/${this.code}.json`));
    const mine = (fn) => (e) => { if (this.source === es && !this.closed) { this.heard = Date.now(); fn(e); } };
    const data = mine((e) => {
      this.connected = true;
      this.retry = 0;
      const { path, data: value } = JSON.parse(e.data);
      this.receive(path.split('/').filter(Boolean), value, e.type === 'patch');
    });
    es.addEventListener('put', data);
    es.addEventListener('patch', data);
    es.addEventListener('keep-alive', mine(() => {}));
    const lost = mine(() => {
      this.connected = false;
      es.close();
      this.reopenTimer = setTimeout(() => this.open(), Math.min(15_000, 1000 * 2 ** this.retry++));
      this.onChange();
    });
    es.addEventListener('cancel', lost);
    es.addEventListener('error', lost);
  }

  receive(path, value, patch) {
    if (patch) {
      for (const [k, v] of Object.entries(value || {})) this.receive([...path, ...k.split('/')], v, false);
      return;
    }
    const [top, child] = path;
    if (!top) {
      this.accept(value?.game);
      this.ended = value?.closed === true;
      this.presence = value?.presence || {};
      this.loaded = true;
    } else if (top === 'game' && !child) {
      this.accept(value);
    } else if (top === 'game') {
      this.refresh().catch(() => {});
    } else if (top === 'closed') {
      this.ended = value === true;
    } else if (top === 'presence') {
      if (child) this.presence[child] = value;
      else this.presence = value || {};
    }
    this.onChange();
  }

  accept(game) {
    if (!game || game.v <= this.v) return;
    this.v = game.v;
    this.state = JSON.parse(game.s);
    this.app = Number(game.app) || 0;
  }

  async refresh() {
    const res = await request(`rooms/${this.code}/game`);
    if (res.ok) { this.accept(res.data); this.onChange(); }
    return res.data;
  }

  /** Apply `action(state) -> state` to the shared game. Survives flaky connections and races. */
  async commit(action) {
    const giveUp = Date.now() + 60_000;
    let base = -1;
    let body, next, plain;
    let refused = 0;
    for (let wait = 500; ; wait = Math.min(wait * 2, 5000)) {
      if (this.app > VERSION) throw new Error('There’s a newer version of the game. Update first, then try again.');
      if (base !== this.v) {
        base = this.v;
        next = { ...action(this.state), nonce: Math.random().toString(36).slice(2, 8) };
      }
      plain = bare !== (refused % 2 === 1);
      body = pack(base + 1, next, plain);
      try {
        const res = await request(`rooms/${this.code}/game`, 'PUT', body);
        if (res.ok) { bare = plain; this.accept(JSON.parse(body)); this.onChange(); return; }
        // Refused: somebody else got in first, or an earlier try of ours did land after all.
        const now = await this.refresh();
        if (now && now.s === JSON.parse(body).s) return;
        if (this.v === base && ++refused > 3) throw Object.assign(new Error('The game server refused that move.'), { fatal: true });
      } catch (e) {
        if (e.fatal || e.constructor.name === 'RuleError') throw e;
        this.connected = false;
        this.onChange();
        if (Date.now() > giveUp) throw new Error('No connection. Check your internet and try again.');
        await sleep(wait);
      }
    }
  }

  identify(pid) {
    if (this.pid === pid) return;
    this.pid = pid;
    this.beat();
  }

  async beat() {
    if (!this.pid || this.ended || document.visibilityState === 'hidden') return;
    try {
      const res = await request(`rooms/${this.code}/presence/${this.pid}`, 'PUT', '{".sv":"timestamp"}');
      if (typeof res.data === 'number') {
        this.clockSkew = res.data - Date.now();
        this.presence[this.pid] = res.data;
      }
    } catch { /* the stream watchdog deals with outages */ }
  }

  /** Says straight away that this screen was put down, in a game that wants to know. */
  leave() {
    if (TELLS_LEAVING && this.pid && !this.ended) request(`rooms/${this.code}/presence/${this.pid}-off`, 'PUT', '{".sv":"timestamp"}', { keepalive: true }).catch(() => {});
  }

  isOnline(pid) {
    if ((this.presence[pid + '-off'] || 0) > (this.presence[pid] || 0)) return false;
    return Date.now() + this.clockSkew - (this.presence[pid] || 0) < ONLINE_WINDOW;
  }
}
