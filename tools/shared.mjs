// Rackety and Cribbage each have a copy of this file. Keep them the same: `npm run shared`.
// Usage: npm run shared            says which shared files differ from the other game's
//        npm run shared -- copy    copies this game's over the other game's
// The two projects' folders have to be next to each other.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEY } from '../js/game.js';

const FILES = ['js/net.js', 'js/slack.js', 'js/update.js', 'js/qrcode.js', 'tools/dev-server.mjs', 'tools/shared.mjs', 'tests/shared.test.mjs'];
const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const other = KEY === 'rackety' ? 'cribbage' : 'rackety';
const there = path.join(here, '..', other);
const read = (dir, f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').replaceAll('\r\n', '\n'); } catch { return null; } };

/** The shared files that aren't the same in both games, or null if the other one isn't on this computer. */
export const different = () => (fs.existsSync(path.join(there, 'js/game.js')) ? FILES.filter((f) => read(here, f) !== read(there, f)) : null);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = different();
  if (!files) { console.log(`There is no ${other} folder next to this one.`); process.exit(1); }
  if (!files.length) console.log('The shared files are the same in both games.');
  else if (process.argv[2] !== 'copy') { console.log(`Different in ${other}:\n  ${files.join('\n  ')}`); process.exit(1); }
  else {
    // Work that isn't committed over there may be somebody's unfinished change.
    const unsaved = execFileSync('git', ['status', '--porcelain', '--', ...files], { cwd: there, encoding: 'utf8' });
    if (unsaved) { console.log(`Not copied: ${other} has changes to these that aren't committed.\n${unsaved}`); process.exit(1); }
    for (const f of files) fs.copyFileSync(path.join(here, f), path.join(there, f));
    console.log(`Copied to ${other}:\n  ${files.join('\n  ')}\nNow run its tests too.`);
  }
}
