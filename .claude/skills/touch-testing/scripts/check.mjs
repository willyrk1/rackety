// Usage: node check.mjs [part of a suite name]      See ../SKILL.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { open } from './browser.mjs';
import { suites } from './suites.mjs';

const wanted = Object.entries(suites).filter(([name]) => name.includes(process.argv[2] || ''));
if (!wanted.length) { console.error(`No such suite. There are: ${Object.keys(suites).join(', ')}`); process.exit(1); }
const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'rackety-shots-'));
const began = Date.now();
let passed = 0, failed = 0;

// Side by side, each with its own server and browser. More than five at once and browsers start failing to open.
const runSuite = async ([name, run]) => {
  const lines = [];
  const ok = (what, good, detail = '') => { if (good) passed++; else failed++; lines.push(`${good ? '  ok  ' : '  FAIL'} ${what}${good || !detail ? '' : ` (${detail})`}`); };
  let b;
  try { b = await open(shots); await run(b, ok); } catch (e) { ok('ran to the end', false, e.message); }
  await b?.close();
  console.log(`${name}\n${lines.join('\n')}`);
};
await Promise.all(Array.from({ length: 5 }, async () => { while (wanted.length) await runSuite(wanted.shift()); }));
console.log(`\n${passed} passed, ${failed} failed in ${Math.round((Date.now() - began) / 1000)}s. Screenshots: ${shots}`);
process.exit(failed ? 1 : 0);
