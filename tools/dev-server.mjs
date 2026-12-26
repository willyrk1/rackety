// Local stand-in for GitHub Pages + Firebase: serves the site and mimics the small part of the
// Realtime Database API the game uses, including the version check from database.rules.json.
// Usage: npm run dev      Data is in memory only.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || 5178);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const rooms = {};
const streams = {};
let down = false; // GET /dev/down and /dev/up simulate an outage

const send = (code, event, data) => {
  for (const res of streams[code] || []) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

async function db(req, res, parts) {
  const [, code, kind, pid] = parts;
  const reply = (status, data) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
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
    if (body.v !== (room?.game.v || 0) + 1 || typeof body.s !== 'string' || body.s.length >= 20000) {
      return reply(401, { error: 'Permission denied' });
    }
    (rooms[code] ||= {}).game = body;
    send(code, 'put', { path: '/game', data: body });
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
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/dev/down' || url === '/dev/up') {
    down = url === '/dev/down';
    if (down) for (const s of Object.values(streams)) for (const r of s) r.destroy();
    return res.end('ok');
  }
  if (url.startsWith('/db/')) {
    if (down) return req.socket.destroy();
    return db(req, res, url.slice(4).replace(/\.json$/, '').split('/')).catch(() => res.writeHead(400).end());
  }
  if (url === '/config.js' && !process.env.LIVE) { // LIVE=1 uses the real database
    return res.writeHead(200, { 'content-type': types['.js'] }).end("window.RACKETY_DB = location.origin + '/db';");
  }
  const file = path.join(root, url === '/' ? 'index.html' : url);
  try {
    if (!file.startsWith(root)) throw 0;
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, () => console.log(`Rackety dev server: http://localhost:${port}`));

setInterval(() => { for (const c in streams) send(c, 'keep-alive', null); }, 30_000);
