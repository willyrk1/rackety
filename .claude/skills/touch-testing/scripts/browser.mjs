// A private dev server and headless Chrome, driven over the DevTools protocol so that touches are real ones.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const SLOW = Number(process.env.SLOW) || 0; // pretends the computer is busy: each look at the page comes up to this many ms late

function findChrome() {
  const { CHROME, ProgramFiles, LOCALAPPDATA } = process.env;
  const found = [
    CHROME,
    ProgramFiles && `${ProgramFiles}/Google/Chrome/Application/chrome.exe`,
    LOCALAPPDATA && `${LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
    process.env['ProgramFiles(x86)'] && `${process.env['ProgramFiles(x86)']}/Microsoft/Edge/Application/msedge.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find((p) => p && fs.existsSync(p));
  if (!found) throw Error('Chrome not found. Set CHROME to the program.');
  return found;
}

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// Generous, because a busy computer can take this long and it costs nothing when things work.
async function until(what, fn, ms = 45000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(30)) {
    const v = await fn();
    if (v) return v;
  }
  throw Error(`Timed out waiting for ${what}`);
}

export async function open(shots) {
  const port = await freePort();
  const env = { ...process.env, PORT: String(port) };
  delete env.LIVE; // never the real database
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rackety-chrome-'));
  const server = spawn(process.execPath, [path.join(repo, 'tools/dev-server.mjs')], { env, stdio: 'ignore' });
  const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let ws;
  const close = async () => {
    ws?.close();
    const gone = Promise.all([server, chrome].map((p) => p.exitCode !== null || new Promise((r) => p.once('exit', r))));
    server.kill(); chrome.kill();
    await Promise.race([gone, wait(3000)]);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch { /* left in the temp folder */ }
  };
  try {
    const debug = await until('Chrome', () => { try { return fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { return null; } });
    const page = await until('a tab', () => fetch(`http://127.0.0.1:${debug}/json`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page')).catch(() => null));
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
    return { ...helpers(ws, port, shots), close };
  } catch (e) { await close(); throw e; }
}

function helpers(ws, port, shots) {
  const pending = new Map();
  let n = 0, round = 1;
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.method === 'Fetch.requestPaused') return void stale(m.params); pending.get(m.id)?.(m); pending.delete(m.id); };
  const cmd = async (method, params = {}) => {
    const m = await new Promise((r) => { pending.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    if (m.error) throw Error(`${method}: ${m.error.message}`);
    return m.result;
  };
  /** From now on the browser has an older copy of this file, `times` times over: as when it kept one. */
  let oldCopies = 0;
  const keepOld = async (file, times) => { oldCopies = times; await cmd('Fetch.enable', { patterns: [{ urlPattern: `*/js/${file}` }] }); };
  const stale = async ({ requestId, request }) => {
    if (oldCopies-- <= 0) return cmd('Fetch.continueRequest', { requestId });
    const body = (await (await fetch(request.url)).text()).replace(/export const RULES = .*/, '');
    await cmd('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/javascript' }], body: Buffer.from(body).toString('base64') });
  };
  /** Run code in the page. It is a function body, so `return` what you want back. */
  const js = async (code) => {
    if (SLOW) await wait(Math.random() * SLOW);
    const r = await cmd('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (name) => fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await cmd('Page.captureScreenshot')).data, 'base64'));
  const size = (width, height) => cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true });
  const useTouch = (enabled) => cmd('Emulation.setTouchEmulationEnabled', { enabled });

  const finger = (type, p) => cmd('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
  const mouse = (type, p) => cmd('Input.dispatchMouseEvent', { type, x: p[0], y: p[1], button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const path_ = async (a, b, move, steps = 5) => {
    for (let i = 1; i <= steps; i++) { await move([a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps]); await wait(16); }
  };
  const touch = {
    down: (p) => finger('touchStart', p),
    move: (a, b) => path_(a, b, (p) => finger('touchMove', p)),
    up: async () => { await finger('touchEnd'); await wait(40); },
    async drag(a, b) { await touch.down(a); await touch.move(a, b); await touch.up(); },
  };
  const mouseDrag = async (a, b) => {
    await mouse('mousePressed', a); await path_(a, b, (p) => mouse('mouseMoved', p)); await mouse('mouseReleased', b); await wait(40);
  };

  const RACK = '.rack .tile';
  const box = (sel, i = 0) => js(`const b=document.querySelectorAll(${JSON.stringify(sel)})[${i}].getBoundingClientRect();return {l:b.left,r:b.right,t:b.top,b:b.bottom}`);
  const at = async (i, sel = RACK) => { const b = await box(sel, i); return [(b.l + b.r) / 2, (b.t + b.b) / 2]; };
  const ids = () => js(`return [...document.querySelectorAll('${RACK}')].map(e=>+e.dataset.id)`);
  /** The rack's tile ids, and the middle of each tile. */
  const rack = () => js(`const t=[...document.querySelectorAll('${RACK}')];return {ids:t.map(e=>+e.dataset.id),at:t.map(e=>{const b=e.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]})}`);
  const groups = () => js(`return [...document.querySelectorAll('.group')].map(g=>g.querySelectorAll('.tile').length).join()`);

  const deal = async (turn, code = '') => {
    round++; // the round number doubles as Ann's score, which shows when the new round is on screen
    await js(`const E=await import('/js/engine.js');
      let s=E.newGame(); s=E.addPlayer(s,{id:'pa',name:'Ann'}); s=E.addPlayer(s,{id:'pb',name:'Bob'}); s=E.startRound(s,()=>0.42);
      s.turn=${turn}; s.round=${round}; s.t=${round * 10}; s.scores.pa=${round}; ${code}
      const url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json();
      const r=await fetch(url,{method:'PUT',body:JSON.stringify({v:(v?.v||0)+1,app:v?.app,s:JSON.stringify(s)})}); if(!r.ok) throw Error('the server refused the game');
      localStorage.setItem('rackety.games',JSON.stringify({TESTS:{pid:'pa',name:'Ann',at:1}})); localStorage.removeItem('rackety.rack'); location.hash='TESTS'`);
    await until('the new round', () => js(`return !!document.querySelector('.chip small')?.textContent.endsWith(' ${round} pts')`));
  };

  /** True as soon as this is, false if it still isn't after some seconds. For things that are on their way; what comes and goes needs clock or watch. */
  const eventually = (fn) => until('', fn, 30000).then(() => true, () => false);

  /** Holds the page's timers of 1 to 5 seconds, so that a replay stays where it is however late we look at it. */
  const clock = {
    hold: () => js(`if(!window.clock){ const set=setTimeout.bind(window), clear=clearTimeout.bind(window), held=new Map(); let n=1e9;
      window.clock={on:false, take(){ const all=[...held.values()]; held.clear(); return all; }, set};
      window.setTimeout=(f,ms,...a)=>{ if(!window.clock.on||!(ms>=1000&&ms<=5000)) return set(f,ms,...a); held.set(++n,{f,ms,a}); return n; };
      window.clearTimeout=(id)=>{ if(!held.delete(id)) clear(id); }; }
      window.clock.on=true`),
    /** Lets what is held happen now, and runs `look` in the page before anything can have moved on. */
    step: (look) => js(`for(const {f,a} of window.clock.take()) f(...a); ${look}`),
    /** Back to real time. */
    free: () => js(`window.clock.on=false; for(const {f,ms,a} of window.clock.take()) window.clock.set(f,ms,...a)`),
  };
  /** Has the page count these from now on. The function returned says the most there were of each at once. */
  const watch = async (sels) => {
    await js(`const sels=${JSON.stringify(sels)}, most=window.most=sels.map(()=>0); window.counter?.disconnect();
      (window.counter=new MutationObserver(()=>sels.forEach((s,i)=>{most[i]=Math.max(most[i],document.querySelectorAll(s).length)}))).observe(document.body,{childList:true,subtree:true})`);
    return () => js('return window.most');
  };
  /** Waits for a scrolled element to stop gliding. */
  const settled = (sel) => js(`const e=document.querySelector(${JSON.stringify(sel)}); let was, same=0;
    for (const end=Date.now()+5000; same<15 && Date.now()<end; await new Promise(requestAnimationFrame)) { same=e.scrollTop===was?same+1:0; was=e.scrollTop; }`);

  const start = async ({ calm = false } = {}) => {
    await size(390, 664);
    await useTouch(true);
    if (calm) await cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    let asked = 0;
    await until('the start page', async () => {
      // Again only if the server wasn't up yet: asking while the page is loading would start it over.
      if (Date.now() - asked > 8000) { asked = Date.now(); if ((await cmd('Page.navigate', { url: `http://localhost:${port}/` })).errorText) asked = 0; }
      return js(`return !!document.querySelector('.logo')`).catch(() => false); // it can be between pages
    });
  };
  return { cmd, keepOld, js, shot, size, useTouch, touch, mouseDrag, box, at, ids, rack, groups, deal, start, eventually, clock, watch, settled };
}
