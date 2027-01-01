// Rackety and Cribbage each have a copy of this file. Keep them the same: `npm run shared`.
// Local stand-in for GitHub Pages + Firebase: serves the site and mimics the small part of the
// Realtime Database API the game uses, including the version checks from Rackety's database.rules.json.
// Usage: npm run dev      Data is in memory only. The Admin password is "test".
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY, NAME, DEV_PORT } from '../js/game.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || DEV_PORT);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const rooms = {};
const streams = {};
let down = false; // GET /dev/down and /dev/up simulate an outage

const send = (code, event, data) => {
  for (const res of streams[code] || []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

async function signIn(req, res) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const ok = body.password === 'test' || body.refresh_token === 'dev-refresh';
  res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' })
    .end(JSON.stringify(ok ? { idToken: 'dev-admin', refreshToken: 'dev-refresh', id_token: 'dev-admin', refresh_token: 'dev-refresh' } : { error: { message: 'INVALID_LOGIN_CREDENTIALS' } }));
}

async function db(req, res, parts, isAdmin) {
  const [, code, kind, pid] = parts;
  const reply = (status, data) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
  if (req.method === 'GET' && parts.join() === 'rooms' && isAdmin) return reply(200, rooms);
  if (parts[0] !== 'rooms' || !/^[A-Z]{5}$/.test(code || '')) return reply(401, { error: 'Permission denied' });
  const room = rooms[code];
  if (req.method === 'GET' && (req.headers.accept || '').includes('text/event-stream')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(`event: put\ndata: ${JSON.stringify({ path: '/', data: room || null })}\n\n`);
    (streams[code] ||= new Set()).add(res);
    req.on('close', () => streams[code].delete(res));
    return;
  }
  if (req.method === 'GET') return reply(200, (kind ? room?.[kind] : room) ?? null);
  if (req.method !== 'PUT') return reply(405, null);
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  if (kind === 'game') {
    const seen = room?.game.app;
    if ((body.app !== undefined && typeof body.app !== 'number') || (seen !== undefined && !(body.app >= seen))
      || room?.closed || body.v !== (room?.game.v || 0) + 1 || typeof body.s !== 'string' || body.s.length >= 20000) {
      return reply(401, { error: 'Permission denied' });
    }
    (rooms[code] ||= {}).game = body;
    send(code, 'put', { path: '/game', data: body });
    return reply(200, body);
  }
  if (kind === 'closed' && isAdmin && room && typeof body === 'boolean') {
    room.closed = body;
    send(code, 'put', { path: '/closed', data: body });
    return reply(200, body);
  }
  if (kind === 'presence' && pid && pid.length < 20 && room) {
    const now = Date.now();
    (room.presence ||= {})[pid] = now;
    send(code, 'put', { path: `/presence/${pid}`, data: now });
    return reply(200, now);
  }
  reply(401, { error: 'Permission denied' });
}

http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://x');
  const url = decodeURIComponent(pathname);
  if (url === '/dev/down' || url === '/dev/up') {
    down = url === '/dev/down';
    if (down) for (const s of Object.values(streams)) for (const r of s) r.destroy();
    return res.end('ok');
  }
  if (url === '/auth/accounts:signInWithPassword' || url === '/auth/token') return signIn(req, res).catch(() => res.writeHead(400).end());
  if (url.startsWith('/db/')) {
    if (down) return req.socket.destroy();
    return db(req, res, url.slice(4).replace(/\.json$/, '').split('/'), searchParams.get('auth') === 'dev-admin').catch(() => res.writeHead(400).end());
  }
  if (url === '/config.js' && !process.env.LIVE) { // LIVE=1 uses the real database
    const set = `window.${KEY.toUpperCase()}`;
    return res.writeHead(200, { 'content-type': types['.js'] }).end(`${set}_DB = location.origin + '/db'; ${set}_AUTH = location.origin + '/auth'; ${set}_API_KEY = 'dev';`);
  }
  const file = path.join(root, url === '/' ? 'index.html' : url);
  try {
    if (!file.startsWith(root)) throw 0;
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, () => console.log(`${NAME} dev server: http://localhost:${port}`));

setInterval(() => { for (const c in streams) send(c, 'keep-alive', null); }, 30_000);
