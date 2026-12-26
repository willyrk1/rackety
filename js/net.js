// Shared game storage on Firebase Realtime Database, using its plain REST + event-stream API.
//
// The whole game is one JSON string with a version number. The database rules only accept
// version + 1, so two people acting at once can never overwrite each other: the loser is
// refused, re-reads the game, and its action is applied again (or refused by the rules engine).

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEARTBEAT = 25_000;
const ONLINE_WINDOW = 75_000;
const SILENCE_LIMIT = 50_000; // the server sends a keep-alive every 30s
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes never spell anything

export const dbUrl = () => (window.RACKETY_DB || '').trim().replace(/\/+$/, '');
export const cleanCode = (c) => (c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
const newCode = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(5)), (x) => LETTERS[x % LETTERS.length]).join('');

async function request(path, method = 'GET', body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(`${dbUrl()}/${path}.json`, { method, body, signal: ctl.signal, cache: 'no-store' });
    if (res.ok) return { ok: true, data: await res.json() };
    if (res.status >= 500 || res.status === 429) throw new Error(`server ${res.status}`);
    return { ok: false, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

const pack = (v, state) => JSON.stringify({ v, s: JSON.stringify(state) });

export async function createRoom(state) {
  for (let i = 0; i < 4; i++) {
    const code = newCode();
    if ((await request(`rooms/${code}/game`, 'PUT', pack(1, state))).ok) return code;
  }
  throw new Error('The game server refused to start a game. Its rules may not be set up yet (README, step 1).');
}

export class Room {
  constructor(code, onChange) {
    this.code = code;
    this.onChange = onChange;
    this.v = 0;
    this.state = null;
    this.loaded = false; // have we heard from the server at all?
    this.connected = false;
    this.presence = {};
    this.clockSkew = 0;
    this.pid = null;
    this.retry = 0;
    this.wake = () => {
      if (document.visibilityState === 'hidden') return;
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
      this.presence = value?.presence || {};
      this.loaded = true;
    } else if (top === 'game' && !child) {
      this.accept(value);
    } else if (top === 'game') {
      this.refresh().catch(() => {});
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
    let body;
    let refused = 0;
    for (let wait = 500; ; wait = Math.min(wait * 2, 5000)) {
      if (base !== this.v) {
        base = this.v;
        body = pack(base + 1, { ...action(this.state), nonce: Math.random().toString(36).slice(2, 8) });
      }
      try {
        const res = await request(`rooms/${this.code}/game`, 'PUT', body);
        if (res.ok) { this.accept(JSON.parse(body)); this.onChange(); return; }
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
    if (!this.pid || document.visibilityState === 'hidden') return;
    try {
      const res = await request(`rooms/${this.code}/presence/${this.pid}`, 'PUT', '{".sv":"timestamp"}');
      if (typeof res.data === 'number') {
        this.clockSkew = res.data - Date.now();
        this.presence[this.pid] = res.data;
      }
    } catch { /* the stream watchdog deals with outages */ }
  }

  isOnline(pid) {
    return Date.now() + this.clockSkew - (this.presence[pid] || 0) < ONLINE_WINDOW;
  }
}
