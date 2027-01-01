// Rackety and Cribbage each have a copy of this file. Keep them the same: `npm run shared`.
// Finds out whether the site has a newer copy of the game than this one, and fetches it.
import { KEY, WORKER_FILES } from './game.js';
import { VERSION } from './version.js';

const TRIED = `${KEY}.updated`; // the last time this tab updated, in case the new copy hadn't reached us yet
let site = VERSION;

/** The newest version we know of that this copy is behind, or 0. `game` is the version that last changed the game. */
export const newer = (game = 0) => (Math.max(site, game) > VERSION ? Math.max(site, game) : 0);

export async function askSite() {
  try {
    const res = await fetch(new URL(`./version.js?t=${Date.now()}`, import.meta.url), { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (res.ok) site = Math.max(site, Number(/VERSION = (\d+)/.exec(await res.text())?.[1]) || 0);
  } catch { /* offline, or an old browser: ask again later */ }
}

/** Updated less than two minutes ago and still behind: GitHub can take a while to hand out new files everywhere. */
export function justTried() {
  try { return Date.now() - Number(sessionStorage.getItem(TRIED)) < 120_000; } catch { return false; }
}

/** Reloads the page with fresh files. A plain reload can bring back the browser's own copies, up to 10 minutes old. */
export async function update() {
  try { sessionStorage.setItem(TRIED, Date.now()); } catch { /* fine */ }
  const files = new Set([location.pathname, ...['version.js', ...WORKER_FILES].map((f) => new URL(`./${f}`, import.meta.url).href)]);
  for (const { name } of performance.getEntriesByType('resource')) if (/^[^?]+\.(js|css|svg)$/.test(name) && name.startsWith(location.origin)) files.add(name);
  const all = Promise.allSettled([...files].map(async (f) => (await fetch(f, { cache: 'reload' })).arrayBuffer()));
  await Promise.race([all, new Promise((r) => setTimeout(r, 10_000))]);
  location.reload();
}
