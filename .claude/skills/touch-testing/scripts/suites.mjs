import { wait } from './browser.mjs';

const TOUCH_LIFT = 14; // a tile under a finger is drawn this much higher (10 for the mouse); see ghostBox in js/app.js

const rack = (w, h) => async (b, ok) => {
  await b.start({ calm: true });
  await b.size(w, h);
  for (const extra of [0, 10, 18]) for (const turn of [1, 0]) {
    await b.deal(turn, `s.hands.pa.push(...s.pool.splice(0,${extra}));`);
    const n = 14 + extra;
    const wrong = [];
    let now = await b.rack();
    for (const [from, to] of [[1, n - 3], [n - 2, 2], [0, 5], [6, 3], [n - 1, 0], [3, n - 1]]) for (const grab of [-14, 0, 14]) {
      const was = now.ids, p = now.at[from], q = now.at[to];
      await b.touch.drag([p[0] + 6, p[1] + grab], [q[0] - 4, q[1] + grab]); // the tile's middle ends 10px left of the other's
      const want = was.filter((i) => i !== was[from]);
      want.splice(want.indexOf(was[to]), 0, was[from]);
      now = await b.rack();
      if (now.ids.join() !== want.join()) wrong.push(`${from}->${to} grabbed at ${grab}`);
    }
    ok(`${n} tiles, ${turn ? 'waiting' : 'my turn'}`, !wrong.length, wrong.join('; '));
  }
};

const seedGroups = (groups, opened = true) => `const G=${JSON.stringify(groups)}, all=G.flat();
  for (const k of ['pa','pb']) s.hands[k]=s.hands[k].filter(i=>!all.includes(i)); s.pool=s.pool.filter(i=>!all.includes(i));
  while (s.hands.pa.length<14) s.hands.pa.push(s.pool.pop()); s.table=G; s.opened={pa:${opened},pb:true};`;

async function table(b, ok) {
  await b.start();
  for (const mode of ['touch', 'mouse']) for (const [w, h] of [[390, 664], [740, 360]]) {
    await b.useTouch(mode === 'touch');
    await b.size(w, h);
    const lift = mode === 'touch' ? TOUCH_LIFT : 10;
    const mid = (r) => (r.t + r.b) / 2 + lift;
    const run = async (name, want, point, { opened = true, from = '.rack .tile', i = 0 } = {}) => {
      await b.deal(0, seedGroups([[3, 4, 5], [18, 19, 20]], opened));
      const to = point(await b.box('.group', 0), await b.box('.group', 1), await b.box('.fresh-spot'));
      await (mode === 'touch' ? b.touch.drag : b.mouseDrag)(await b.at(i, from), to);
      const got = await b.groups();
      ok(`${mode} ${w}x${h}: ${name}`, got === want, `groups ${got}, expected ${want}`);
    };
    await run('inside a group', '4,3', (g) => [(g.l + g.r) / 2, mid(g)]);
    await run('against its right end', '3,4', (_, g) => [g.r + 12, mid(g)]);
    await run('against its left end', '4,3', (g) => [Math.max(6, g.l - 8), mid(g)]);
    await run('just below it', '4,3', (g) => [g.l + 40, g.b + 14]);
    await run('in the new-group box', '3,3,1', (_, __, f) => [(f.l + f.r) / 2 + 20, mid(f)]);
    await run('new group beside a locked one', '3,3,1', (_, g, f) => [Math.max(g.r + 12, f.l + 3), mid(f)], { opened: false });
    await run('from one group to the next', '2,4', (_, g) => [g.l - 4, mid(g)], { from: '.group .tile', i: 2 });
    await run('out of the middle of a run', '1,1,3,1', (_, __, f) => [(f.l + f.r) / 2 + 20, mid(f)], { from: '.group .tile', i: 1 });
  }
  await b.useTouch(true);
  await b.size(390, 664);
  await b.deal(0, seedGroups([[3, 4, 5], [18, 19, 20]]));
  const p = await b.at(0), g = await b.box('.group', 1);
  await b.touch.down(p); await b.touch.move(p, [g.r + 12, (g.t + g.b) / 2 + TOUCH_LIFT]); await wait(1500); // "Your turn!" fades first
  await b.shot('table'); await b.touch.up();
}

/** Groups are reordered on screen to fill the rows, but never in the middle of a turn. */
async function tidy(b, ok) {
  const G = [[46, 47, 48, 49], [14, 27, 40], [12, 25, 38, 51], [91, 92, 93, 94], [0, 13, 26], [61, 62, 63, 64], [1, 2, 3, 4], [19, 20, 21, 22, 23],
    [65, 78, 39], [33, 34, 35, 36], [17, 30, 43], [86, 87, 88], [53, 54, 55], [80, 81, 82, 83], [100, 101, 102], [74, 75, 900, 77], [11, 37, 50], [5, 18, 31], [68, 69, 70], [59, 72, 85]].sort((x, y) => y.length - x.length); // longest first wastes the most space
  const shown = () => b.js(`return [...document.querySelectorAll('.group')].map(g=>[...g.querySelectorAll('.tile')].map(t=>+t.dataset.tile).sort((a,b)=>a-b).join('-'))`);
  /** Rows now, and rows if the same groups were in the order they were played. */
  const rows = () => b.js(`const el=document.querySelector('.table'), now=[...el.querySelectorAll('.group')], spot=el.querySelector('.fresh-spot');
    const count=()=>new Set([...el.children].map(g=>g.offsetTop)).size, put=(l)=>l.forEach(g=>el.insertBefore(g,spot));
    const at=(g)=>${JSON.stringify(G)}.findIndex(x=>x.includes(+g.querySelector('.tile').dataset.tile));
    const tidied=count(); put([...now].sort((a,b)=>at(a)-at(b))); const plain=count(); put(now); return [tidied,plain]`);
  const all = G.map((g) => [...g].sort((x, y) => x - y).join('-')).sort().join();
  await b.start();
  for (const [w, h] of [[411, 640], [360, 560], [740, 360]]) for (const turn of [1, 0]) {
    await b.size(w, h);
    await b.deal(turn, seedGroups(G));
    const [now, plain] = await rows();
    const name = `${w}x${h} ${turn ? 'waiting' : 'my turn'}`;
    ok(`${name}: no more rows than before, and every group is there`, now <= plain && (await shown()).sort().join() === all, `${now} rows, ${plain} untidied`);
    if (w === 411) ok(`${name}: saves rows`, now < plain, `${now} rows, ${plain} untidied`);
    await wait(1500); await b.shot(`tidy-${w}-${turn ? 'waiting' : 'mine'}`);
  }
  await b.size(390, 664);
  await b.deal(0, seedGroups(G)); await wait(400);
  let was = await shown();
  await b.touch.down(await b.at(0)); await b.touch.up();
  ok('selecting a tile moves nothing', (await shown()).join() === was.join());
  await b.touch.down(await b.at(0)); await b.touch.up();
  for (const i of [1, 2]) {
    was = await shown();
    const id = (await b.ids())[0], g = await b.box('.group', i);
    await b.touch.drag(await b.at(0), [(g.l + g.r) / 2, (g.t + g.b) / 2 + TOUCH_LIFT]); await wait(400);
    const got = await shown();
    ok(`a tile lands in the group it is dropped on (${i}), and the others stay`, got[i].split('-').includes(String(id)) && got.length === was.length && got.every((x, k) => k === i || x === was[k]), got.join(' '));
  }
}

async function gestures(b, ok) {
  const { touch } = b;
  await b.start();
  await b.deal(0);
  let p = await b.at(1), q = await b.at(10);
  await touch.down(p); await touch.move(p, [q[0] - 10, q[1]]); await wait(1500); await b.shot('rack');
  const drawn = await b.box('#ghost .tile'), marker = await b.box('#caret');
  const middle = (drawn.t + drawn.b) / 2;
  ok('the tile is drawn in the row it will land in', middle > marker.t && middle < marker.b, `tile at ${middle}, marker ${marker.t} to ${marker.b}`);
  await touch.up();
  let was = await b.ids();
  p = await b.at(12);
  await touch.drag(p, [p[0] - 60, p[1] + 45]);
  ok('letting go below the rack still counts', (await b.ids()).join() !== was.join());
  await touch.drag(await b.at(2), await b.at(0, '.fresh-spot'));
  ok('rack to table', (await b.ids()).length === 13);
  await touch.drag(await b.at(0, '.table .tile'), await b.at(4));
  ok('table back to rack', (await b.ids()).length === 14);
  await touch.down(await b.at(0)); await touch.up();
  ok('a tap selects', await b.js(`return document.querySelectorAll('.tile.sel').length === 1`));

  await b.deal(1);
  was = await b.ids(); p = await b.at(1); q = await b.at(6);
  await touch.down(p);
  await b.js(`const E=await import('/js/engine.js'), url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json();
    await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,app:v.app,s:JSON.stringify(E.drawTile(JSON.parse(v.s),'pb'))})}); await new Promise(r=>setTimeout(r,400))`);
  await touch.move(p, [q[0] - 10, q[1]]); await touch.up();
  ok('a move arriving mid-touch keeps the drag', (await b.ids()).join() !== was.join() && await b.js(`return document.querySelector('.status').innerText.includes('Your turn')`));

  // A table with more than fits: tiles drag even when pulled straight down, the strip on the right scrolls.
  const runs = [];
  for (let c = 0; c < 4; c++) for (let k = 0; k < 2; k++) for (const n of [0, 3, 6, 9]) runs.push([0, 1, 2].map((i) => c * 13 + n + i + k * 1000));
  await b.size(360, 480);
  await b.deal(0, `const E2=await import('/js/engine.js'); const seen={}; const real={};
    for (const id of [...s.hands.pa,...s.hands.pb,...s.pool]) if (!E2.isJoker(id)) { const t=E2.tileOf(id), k=t.c*13+t.n-1; (real[k] ||= []).push(id); }
    const G=${JSON.stringify(runs)}.map(g=>g.map(x=>real[x%1000][x>=1000?1:0])); const all=G.flat();
    s.hands.pa=s.hands.pa.filter(i=>!all.includes(i)); s.hands.pb=s.hands.pb.filter(i=>!all.includes(i)); s.pool=s.pool.filter(i=>!all.includes(i));
    if (!s.hands.pb.length) s.hands.pb.push(s.pool.pop()); while (s.hands.pa.length<2) s.hands.pa.push(s.pool.pop()); s.table=G; s.opened={pa:true,pb:true};`);
  const top = () => b.js(`return document.querySelector('.table').scrollTop`);
  ok('an overfull table offers a scroll strip', await b.js(`return document.querySelector('.table').matches('.scrolls')`));
  const t = await b.box('.table');
  const strip = [t.r - 18, t.b - 20];
  await touch.drag(strip, [strip[0], t.t + 10]); await wait(300);
  ok('swiping the strip scrolls', await top() > 20, `scrollTop ${await top()}`);
  await b.shot('overfull');
  await b.settled('.table'); // the swipe's glide would undo this
  await b.js(`document.querySelector('.table').scrollTop = 0`);
  p = await b.at(0, '.table .tile');
  await touch.down(p); await touch.move(p, [p[0], p[1] + 40]);
  ok('pulling a table tile downwards drags it', await top() === 0 && await b.js(`return document.querySelectorAll('#ghost .tile').length === 1`));
  const held = [p[0], p[1] + 40], edge = [p[0], t.b - 10], beyond = [p[0], t.b + 30];
  await touch.move(held, beyond); await wait(500);
  ok('carrying a tile over the bottom edge does not scroll', await top() === 0, `scrollTop ${await top()}`);
  await touch.move(beyond, edge);
  ok('holding a tile at the bottom edge scrolls', await b.eventually(async () => await top() > 20), `scrollTop ${await top()}`);
  await touch.up();

  await b.useTouch(false);
  await b.size(390, 664);
  await b.deal(1);
  was = await b.ids(); p = await b.at(0); q = await b.at(5);
  await b.mouseDrag(p, [q[0] - 8, q[1]]);
  const want = was.slice(1); want.splice(want.indexOf(was[5]), 0, was[0]);
  ok('mouse on the rack', (await b.ids()).join() === want.join());
}

/** Waits for at least `n` of these tiles to be moving (played ones are marked .recent), and says how many are. Looking at one fixed moment misses them on a busy computer. */
const moving = (b, n, which = '') => b.js(`let most=0; for (const end=Date.now()+4000; Date.now()<end && most<${n}; await new Promise(requestAnimationFrame)) most=Math.max(most,document.querySelectorAll('#flights .tile${which}').length); return most`);

const replay = (sizes, moves) => async (b, ok) => {
  await b.start();
  const tap = async (sel) => { await b.touch.down(await b.at(0, sel)); await b.touch.up(); };
  const move = async (code) => { await b.js(`const E=await import('/js/engine.js'), url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json(), s=JSON.parse(v.s);
    const r=await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,app:v.app,s:JSON.stringify(${code})})}); if(!r.ok) throw Error('refused')`); await wait(1300); }; // not a wait in the page, which clock.hold() would hold
  const status = () => b.js(`return document.querySelector('.status').innerText.replace(/\\s+/g,' ')`);
  const onRack = () => b.js(`return [...document.querySelectorAll('.rack .tile')].map(e=>e.dataset.tile).join()`); // tiles have no data-id while they can't be moved
  const fits = () => b.js(`return document.documentElement.scrollWidth <= innerWidth`);
  const has = (sel) => b.js(`return !!document.querySelector(${JSON.stringify(sel)})`);
  // Red 4-5-6-7 on the table. Bob takes the 7 for a set with his own blue and green 7.
  const seed = seedGroups([[3, 4, 5, 6]]) + 'for (const id of [19,32]) { for (const k of ["pa","pb"]) s.hands[k]=s.hands[k].filter(i=>i!==id); s.pool=s.pool.filter(i=>i!==id); s.hands.pb.push(id); }';
  const bobPlays = `E.playTiles(s,'pb',[[3,4,5],[6,19,32]])`;

  for (const [w, h] of sizes) {
    const at = `${w}x${h}: `;
    await b.size(w, h);
    await b.deal(1, seed);
    ok(at + 'nothing to replay at the start', !await has('.replay'));
    await move(bobPlays);
    ok(at + 'offered after a move', await has('.replay') && await fits(), await status());
    await wait(1500); await b.shot(`replay-offer-${w}`);
    const spot = await b.at(0, '.fresh-spot');
    await b.touch.drag(await b.at(0), [spot[0] + 20, spot[1] + 24]); await wait(400);
    const draft = await b.groups(), rack = (await b.ids()).join();
    ok(at + 'an unfinished turn is on the table', draft === '3,3,1', draft);
    // The page notes every table it shows and how many played tiles are moving, so a busy computer can't make us look too late.
    await b.js(`window.seen=[]; window.watcher?.disconnect(); (window.watcher=new MutationObserver(()=>seen.push([...document.querySelectorAll('.group')].map(g=>g.querySelectorAll('.tile').length).join()+':'+document.querySelectorAll('#flights .tile.recent').length))).observe(document.body,{childList:true,subtree:true})`);
    await tap('.replay'); await wait(500);
    await b.shot(`replay-before-${w}`);
    await moving(b, 2, '.recent');
    const seen = await b.js('return seen'), first = seen.indexOf('4:0');
    ok(at + 'starts from the old table', first >= 0, seen.join(' '));
    ok(at + 'then the tiles travel', first >= 0 && seen.indexOf('3,3:2') > first, seen.join(' '));
    await b.shot(`replay-moving-${w}`);
    ok(at + 'the unfinished turn comes back', await b.eventually(async () => await has('.replay') && await b.groups() === draft && (await b.ids()).join() === rack), `${await b.groups()}, ${await status()}, rack ${(await b.ids()).join() === rack ? 'the same' : 'different'}`);
  }

  if (!moves) return;

  await b.size(390, 664);
  await b.deal(1, seed); await move(bobPlays);
  await b.clock.hold();
  await tap('.replay'); await wait(300); await tap('[data-do="stopReplay"]'); await wait(400);
  ok('Stop ends it at once', await b.groups() === '3,3' && !await has('[data-do="stopReplay"]'));

  await b.clock.free();

  await b.deal(0, seed);
  await move(`E.drawTile(s,'pa')`);
  let most = await b.watch(['#flights .tile']);
  await tap('.replay');
  ok('my own taken tile flies to my rack', await b.eventually(async () => (await most())[0] === 1));
  await wait(900);
  await move(bobPlays);
  await move(`E.drawTile(s,'pa')`);
  await move(`E.drawTile(s,'pb')`);
  await wait(1000); // let its own flight finish first
  most = await b.watch(['.tile.blank', '#flights .tile']);
  await tap('.replay');
  ok('somebody else’s taken tile stays face down', await b.eventually(async () => (await most())[0] === 1) && (await most())[1] === 0, String(await most()));

  await b.deal(1, seed); await move(bobPlays);
  await b.clock.hold();
  await tap('.replay'); await wait(300); await move(`E.drawTile(s,'pa')`);
  ok('a move arriving ends the replay', !await has('[data-do="stopReplay"]') && await b.groups() === '3,3' && (await b.ids()).length === 15, await status());
  await b.clock.free();

  await b.deal(0, seed + 's.hands.pa=[7,8];');
  await move(`E.playTiles(s,'pa',[[3,4,5,6,7,8]])`);
  await b.js(`document.querySelector('#dialog').close()`); await wait(300);
  await b.shot('replay-over');
  await b.clock.hold();
  await tap('.replay'); await wait(500);
  ok('my winning tiles start on my rack', await onRack() === '7,8' && await b.groups() === '4', `rack ${await onRack()}, groups ${await b.groups()}, ${await status()}`);
  await b.clock.free();
  ok('and end on the table, with the scores still closed', await b.eventually(async () => !await has('[data-do="stopReplay"]')) && (await b.ids()).length === 0 && await b.groups() === '6' && !await has('#dialog[open]'));

  await b.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await b.deal(1, seed); await move(bobPlays);
  await b.clock.hold();
  await tap('.replay'); await wait(500);
  const first = await b.groups();
  const [then, flew] = await b.clock.step(`return [[...document.querySelectorAll('.group')].map(g=>g.querySelectorAll('.tile').length).join(), document.querySelectorAll('#flights .tile').length]`);
  ok('reduced motion shows before and after without movement', first === '4' && then === '3,3' && flew === 0, `${first}, then ${then}, ${flew} flying`);
  await b.clock.free();
};

/** Slack is replaced inside the page, so nothing is ever posted for real. */
const slackSuite = async (b, ok) => {
  await b.start({ calm: true });
  await b.js(`window.posts=[]; window.reply=200; const real=window.fetch;
    window.fetch=(u,o)=>String(u).includes('slack.com')?(posts.push({u,text:JSON.parse(o.body.get('payload')).text}),Promise.resolve(new Response('',{status:reply}))):real(u,o)`);
  const click = async (sel) => { await b.js(`document.querySelector(${JSON.stringify(sel)}).click()`); await wait(500); };
  const posts = () => b.js('return posts.splice(0)');
  const fill = (url, ...who) => b.js(`document.querySelector('[name=url]').value=${JSON.stringify(url)}; const w=${JSON.stringify(who)}; document.querySelectorAll('[name=who]').forEach((e,i)=>{e.value=w[i]})`);
  const note = () => b.js(`return document.querySelector('#dialog .note').textContent`);
  const game = () => b.js(`return JSON.parse((await (await fetch('/db/rooms/TESTS/game.json')).json()).s)`);
  const URL = 'https://hooks.slack.com/services/T0/B0/fake';

  await b.deal(0);
  await click('[data-do=draw]');
  ok('says nothing until it is set up', (await posts()).length === 0);

  await b.deal(0);
  await click('[data-do=menu]'); await click('[data-do=slack]');
  await b.shot('slack-form');
  await fill('https://example.com/x', '', ''); await click('#dialog .btn.main');
  ok('refuses other addresses', /isn’t a webhook/.test(await note()) && !(await game()).slack);
  await fill(URL, '', 'bob'); await click('#dialog .btn.main');
  ok('refuses a name as a member ID', /Bob’s member ID/.test(await note()), await note());
  await fill(URL, '', '<@u0bob1234>'); await click('[data-do=testSlack]');
  const test = await posts();
  ok('test message', test.length === 1 && test[0].u === URL && test[0].text.includes('*Ann*, <@U0BOB1234>') && /^Sent/.test(await note()), JSON.stringify(test));
  await b.js('reply=404'); await click('[data-do=testSlack]');
  ok('says so when Slack refuses', /didn’t take it/.test(await note())); await posts(); await b.js('reply=200');
  await click('#dialog .btn.main');
  ok('saved with the game', (await game()).slack?.who.bob === 'U0BOB1234' && (await posts()).length === 0);

  await click('[data-do=draw]');
  const turn = await posts();
  ok('tells the next player once', turn.length === 1 && turn[0].text.startsWith('<@U0BOB1234>, it’s your turn') && turn[0].text.includes('Ann took a tile.') && turn[0].text.includes('#TESTS|'), JSON.stringify(turn));
  await b.js(`const E=await import('/js/engine.js'), url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json();
    await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,app:v.app,s:JSON.stringify(E.drawTile(JSON.parse(v.s),'pb'))})})`); await wait(400);
  ok('stays quiet about other people’s moves', (await posts()).length === 0 && !!(await game()).slack);
  await b.js('reply=404'); await click('[data-do=draw]');
  ok('warns when Slack refuses, and the move still counts', /Slack didn’t take/.test(await b.js(`return document.querySelector('#toast').textContent`)) && (await game()).last.pid === 'pa');
  await b.js('reply=200'); await posts();

  await b.js(`location.hash=''`); await wait(300); await click('[data-do=create]'); await wait(500);
  ok('a new game starts with the same settings', await b.js(`const c=location.hash.slice(1); return JSON.parse((await (await fetch('/db/rooms/'+c+'/game.json')).json()).s).slack?.who.bob==='U0BOB1234'`));
  await b.js(`location.hash='TESTS'`); await wait(500);
  await click('[data-do=menu]'); await click('[data-do=slack]'); await click('[data-do=slackOff]');
  ok('can be turned off', !(await game()).slack && await b.js(`return JSON.parse(localStorage.getItem('rackety.slack'))===null`));
};

/** A finished round in which Ann (this device) took a tile, played 3 and played 6, when she could have played 6, 9 and 6. */
const review = (w, h) => async (b, ok) => {
  await b.start();
  await b.size(w, h);
  const state = (code) => b.js(`const E=await import('/js/engine.js'), url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json(); let s=JSON.parse(v.s); ${code};
    const r=await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,app:v.app,s:JSON.stringify(s)})}); if(!r.ok) throw Error('refused'); await new Promise(r=>setTimeout(r,900))`);
  const has = (sel) => b.js(`return !!document.querySelector(${JSON.stringify(sel)})`);
  const text = (sel) => b.js(`return (document.querySelector(${JSON.stringify(sel)})?.innerText||'').replace(/\\s+/g,' ')`);
  const tap = async (sel) => {
    if (!await b.eventually(() => has(sel))) throw Error(`${sel} never appeared`);
    await b.js(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center'})`);
    await b.touch.down(await b.at(0, sel)); await b.touch.up(); await wait(300);
  };
  const onRack = () => b.js(`return [...document.querySelectorAll('.rack .tile')].map(e=>+e.dataset.tile).sort((a,b)=>a-b).join()`);
  /** Goes on to the second half of a replay. Says how many of these tiles are flying, the groups on the table and the rack. */
  const land = (which) => b.clock.step(`return [document.querySelectorAll('#flights .tile${which}').length, [...document.querySelectorAll('.group')].map(g=>g.querySelectorAll('.tile').length).join(), [...document.querySelectorAll('.rack .tile')].map(e=>+e.dataset.tile).sort((a,b)=>a-b).join()]`);
  const open = '#dialog[open][data-kind=review]';
  // Red 10-11-12, blue 1-2-3, green 5 and 7; the first tile taken is green 6.
  await b.deal(0, `s.hands.pa=[9,10,11,13,14,15,30,32]; s.hands.pb=[39,41]; s.pool=[1,3,5,60,31]; s.log=(await import('/js/history.js')).startLog(s);`);
  ok('nothing to review during the first round', !await b.js(`document.querySelector('[data-do=menu]').click(); return !!document.querySelector('#dialog [data-do=review]')`));
  await b.js(`document.querySelector('#dialog').close()`);
  await state(`s=E.drawTile(s,'pa'); s=E.drawTile(s,'pb'); s=E.playTiles(s,'pa',[[9,10,11]]); s=E.drawTile(s,'pb')`);
  await state(`s=E.playTiles(s,'pa',[...s.table,[13,14,15],[30,31,32]])`);
  ok('offered with the scores', await has('#dialog[data-kind=results] [data-do=review]'));
  await b.shot(`review-offer-${w}`);
  ok('no excuse when it can be reviewed', !await has('#dialog .note'));
  await tap('#dialog [data-do=close]'); await wait(300);
  const fits = () => b.js(`return [...document.querySelectorAll('.actions .btn')].every(e=>{const r=e.getBoundingClientRect(); return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&e.scrollWidth<=e.clientWidth&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})`);
  ok('offered on the table too', await has('.actions [data-do=review]') && await fits());
  await b.shot(`review-table-${w}`);
  await tap('.actions [data-do=review]');
  await b.eventually(async () => (await text('.review')).includes('best move on'));
  const all = await text('.review');
  ok('counts what was missed', all.includes('best move on 1 of 3 turns') && all.includes('12 more tiles in all'), all);
  ok('says what each turn missed', /Turn 1 6 more tiles possible .*Turn 2 6 more tiles possible .*Turn 3 ✓ Best move/.test(all) && !await has('[data-arg="2:best"]'), all);
  ok('nothing sticks out sideways', await b.js(`const d=document.querySelector('#dialog'); return d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().right<=innerWidth`));
  await b.shot(`review-${w}`);

  await b.clock.hold(); // each replay waits for us, so a busy computer can't make us look too late
  await tap('[data-arg="1:best"]');
  const scroll = await b.js(`return document.querySelector('#dialog').open`);
  ok('a tapped move shows on the table', !scroll && await b.groups() === '' && await onRack() === '9,10,11,13,14,15,30,31,32' && /Turn 2: the best move plays 9/.test(await text('.status')), `${await b.groups()} | ${await onRack()} | ${await text('.status')}`);
  let now = await land('.recent');
  ok('its tiles travel from the rack', now.join('|') === '9|3,3,3|', now.join('|'));
  await b.shot(`review-moving-${w}`);
  await b.clock.free();
  await wait(5000);
  ok('the result stays until I leave it', !await has('#dialog[open]') && await b.groups() === '3,3,3' && await fits(), await b.groups());
  await b.shot(`review-stays-${w}`);

  await b.clock.hold();
  await tap('.actions [data-arg="1:best"]');
  const again = await b.groups(); now = await land('.recent');
  ok('it can be watched again', again === '' && now.join('|') === '9|3,3,3|', `${again}, then ${now.join('|')}`);
  await tap('.actions [data-arg="1:mine"]'); now = await land('.recent');
  ok('switching shows my own move the same way', now[0] >= 3 && now[1] === '3' && now[2] === '13,14,15,30,31,32', now.join('|'));
  await tap('[data-do=stopReplay]');
  ok('Back goes to the review', await has(open));
  await tap('[data-arg="2:mine"]');
  ok('no other move to switch to when mine was the best', !await has('.actions [data-arg="2:best"]') && await has('.actions [data-arg="2:mine"]'));
  await tap('[data-do=stopReplay]');
  await tap('[data-arg="0:mine"]');
  const before = await onRack(); now = await land('[data-tile="31"]');
  ok('taking a tile is shown too', before === '9,10,11,13,14,15,30,32' && now[0] >= 1 && now[2] === '9,10,11,13,14,15,30,31,32', `${before}, then ${now.join('|')}`);
  await tap('[data-do=stopReplay]');

  await tap('[data-arg="1:best"]');
  await state(`s=E.startRound(s,()=>0.42); s.turn=0`);
  ok('a new round does not interrupt it', await has('[data-do=stopReplay]') && await b.groups() === '', await b.groups());
  await tap('[data-do=stopReplay]');
  await b.clock.free();
  ok('but the review says so', await has(open) && /it’s your turn/.test(await text('.review')), await text('.review'));
  await tap('.review .foot .btn');
  ok('back to the new round', !await has('#dialog[open]') && (await b.ids()).length === 14);
  await tap('[data-do=menu]'); await tap('#dialog [data-do=review]');
  ok('still there from the menu', await has(open) && (await text('.review')).includes('1 of 3 turns'));

  // Bob's older version takes a tile without writing it down.
  await b.js(`document.querySelector('#dialog').close()`);
  await b.deal(0, `s.hands.pa=[9,10,11]; s.hands.pb=[39,41]; s.pool=[1,3,5]; s.log=(await import('/js/history.js')).startLog(s);`);
  await state(`s=E.drawTile(s,'pa'); const l=JSON.stringify(s.log); s=E.drawTile(s,'pb'); s.log=JSON.parse(l); s.hands.pa=[9,10,11]; s=E.playTiles(s,'pa',[[9,10,11]])`);
  ok('says why there is no review', /can’t be reviewed/.test(await text('#dialog[data-kind=results] .note')) && !await has('[data-do=review]'), await text('#dialog'));
  await b.shot(`review-none-${w}`);
  await tap('#dialog [data-do=close]'); await wait(300);
  ok('and on the table', /No review this time/.test(await text('.hint')) && await fits(), await text('.hint'));
  await b.shot(`review-none-table-${w}`);
};

/** Being asked to update when the site or the game has a newer version than this page. */
const updates = async (b, ok) => {
  await b.start();
  const has = (sel) => b.js(`return !!document.querySelector(${JSON.stringify(sel)})`);
  const click = async (sel) => { await b.js(`document.querySelector(${JSON.stringify(sel)}).click()`); await wait(300); };
  const text = (sel) => b.js(`return document.querySelector(${JSON.stringify(sel)})?.innerText||''`);
  const saved = () => b.js(`return (await fetch('/db/rooms/TESTS/game.json')).json()`);
  const VERSION = await b.js(`return (await import('/js/version.js')).VERSION`);
  const open = '#dialog[open][data-kind=update]';
  /** Bob takes a tile with this version of the site. */
  const bob = (app) => b.js(`const E=await import('/js/engine.js'), url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json(), s=JSON.parse(v.s); s.turn=1;
    const r=await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,app:${app},s:JSON.stringify(E.drawTile(s,'pb'))})}); await new Promise(r=>setTimeout(r,400)); return r.ok`);
  const site = (v) => b.js(`const real=window.real||=window.fetch; window.fetch=(u,o)=>/version\\.js\\?/.test(u)?Promise.resolve(new Response('export const VERSION = ${v};')):real(u,o);
    document.dispatchEvent(new Event('visibilitychange')); await new Promise(r=>setTimeout(r,400))`);

  await b.deal(0);
  ok('says nothing when up to date', !await has(open));
  await click('[data-do=draw]');
  ok('moves carry the version', (await saved()).app === VERSION);
  ok('a copy without a version is refused', !await bob('undefined'));
  ok('so is an older one', !await bob(VERSION - 1));
  ok('the same version is not', await bob(VERSION) && !await has(open));

  // The site has a newer version, but nobody has played with it.
  const ids = await b.ids();
  await b.touch.drag(await b.at(ids.length - 1), await b.at(0, '.fresh-spot'));
  await site(VERSION + 1);
  ok('waits while tiles are being arranged', await has('[data-do=undo]:enabled') && !await has(open));
  await click('[data-do=undo]');
  ok('then asks', await has(open));
  await b.shot('update');
  await b.js(`document.querySelector('#dialog').click()`);
  await b.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await wait(200);
  ok('cannot be brushed aside', await has(open));

  // Updating, then somebody plays with a newer version still.
  await b.js(`window.old=true`); await click('[data-do=update]');
  for (let i = 0; i < 40 && await b.js(`return !!window.old||!document.querySelector('.rack .tile')`).catch(() => true); i++) await wait(150);
  ok('the button reloads into the same game', !await b.js(`return !!window.old`) && (await b.ids()).length === ids.length && !await has(open));
  await site(VERSION + 1);
  ok('does not nag straight after updating', !await has(open));
  await b.js(`sessionStorage.clear()`);
  await b.touch.drag(await b.at(ids.length - 1), await b.at(0, '.fresh-spot'));
  ok('a newer version can play', await bob(VERSION + 1));
  await wait(400);
  ok('and then everybody else is asked at once', await has(open));
  const v = (await saved()).v;
  await b.js(`document.querySelector('#dialog').close()`); await click('.actions .main');
  ok('an old copy cannot move', (await saved()).v === v && await has(open));
  await b.js(`window.old=true`); await click('[data-do=update]');
  for (let i = 0; i < 40 && await b.js(`return !!window.old||!document.querySelector('#dialog[open]')`).catch(() => true); i++) await wait(150);
  ok('says so if the new version has not arrived', /still on its way/.test(await text(open)), await text('#dialog'));
  await b.shot('update-waiting');

  // The browser kept an older file: it is fetched again without asking, and nobody can play until it arrives.
  const page = await b.js('return location.origin');
  for (const file of ['engine.js', 'history.js']) {
    await b.js('sessionStorage.clear()'); await b.keepOld(file, 1);
    await b.cmd('Page.navigate', { url: `${page}/?${file}` });
    ok(`an old ${file} left in the browser is replaced`, await b.eventually(() => b.js(`return (await import('/js/${file}')).RULES===${VERSION} && !!document.querySelector('.logo') && performance.getEntriesByType('navigation')[0].type==='reload'`).catch(() => false)));
  }
  await b.js('sessionStorage.clear()'); await b.keepOld('engine.js', 99);
  await b.cmd('Page.navigate', { url: `${page}/?still` });
  ok('or says so if it cannot be yet', await b.eventually(async () => /Almost there/.test(await text(open).catch(() => ''))));
  await b.shot('update-mixed');
  await b.keepOld('engine.js', 0); await b.js('sessionStorage.clear()'); await b.cmd('Page.navigate', { url: `${page}/?fine` });
  await b.eventually(() => b.js(`return location.search==='?fine' && !!document.querySelector('.logo')`).catch(() => false));

  // Database rules from before versions existed refuse the extra field.
  await b.js(`location.hash=''`); await wait(400);
  await b.js(`const real=window.real||=window.fetch; window.fetch=(u,o)=>o?.method==='PUT'&&/"app":/.test(o.body)?Promise.resolve(new Response('{}',{status:401})):real(u,o)`);
  await click('[data-do=create]'); await wait(700);
  ok('still starts games with the old rules', await b.js(`return location.hash.length===6`));
  await b.js(`document.querySelector('[name=name]').value='Ann'`); await click('[data-submit=name] .btn'); await wait(700);
  ok('and plays with them', await has('[data-do=start]') && (await b.js(`return (await fetch('/db/rooms/'+location.hash.slice(1)+'/game.json')).json()`)).v === 2);
};

// Longest first, so that they don't end up running alone at the end.
/** Taking a tile can't be undone, so its button must never turn up where another one was just tapped. */
const buttons = (w, h) => async (b, ok) => {
  await b.start({ calm: true });
  await b.size(w, h);
  const tap = async (p) => { await b.touch.down(p); await b.touch.up(); };
  const on = (what) => b.at(0, `.actions [data-do=${what}]`);
  const has = (sel) => b.js(`return !!document.querySelector(${JSON.stringify(sel)})`);
  const play = async () => { await b.touch.drag(await b.at(2), await b.at(0, '.fresh-spot')); await wait(100); };
  const still = async () => { await wait(300); return await b.js(`return document.querySelector('.status').innerText.includes('Your turn')`) && (await b.ids()).length === 14; };
  const fit = async (when) => {
    const bad = await b.js(`return [...document.querySelectorAll('.actions .btn')].filter(e=>{const r=e.getBoundingClientRect(); return !(r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&e.scrollWidth<=e.clientWidth&&e.scrollHeight<=e.clientHeight)}).map(e=>e.textContent).join()`);
    ok(`the buttons fit ${when}`, !bad, bad);
    await b.shot(`buttons ${w} ${when}`);
  };

  await b.deal(0); await fit('before playing');
  await play(); await fit('while playing');
  let p = await on('reset');
  await tap(p); await tap(p);
  ok('Start over twice only starts over', await still());

  await b.deal(0); await play(); await play();
  p = await on('reset');
  const q = await on('undo');
  await tap(q); await tap(q); await tap(p); await tap(q);
  ok('Start over after undoing everything does nothing', await still());

  await b.deal(0); await play();
  await tap(await b.at(0, '.table .tile'));
  await fit('with a tile picked');
  p = await on('reset');
  await tap(p); await tap(p);
  ok('the same with a tile picked', await still());

  await b.deal(0);
  await b.touch.drag(await b.at(1), await b.at(5)); // an order of their own, which Sort would forget
  await play();
  await tap(await b.at(0, '.table .tile'));
  p = await b.at(0, '.actions [data-arg=rack]');
  await tap(p); await tap(p);
  ok('Back to rack twice only takes it back', await still() && await has('.actions [data-do=reset]:enabled') && await b.js(`return !!localStorage.getItem('rackety.rack')`));

  // Bob plays a set of sevens, which can be replayed.
  await b.deal(1, seedGroups([[3, 4, 5, 6]]) + 'for (const id of [19,32]) { for (const k of ["pa","pb"]) s.hands[k]=s.hands[k].filter(i=>i!==id); s.pool=s.pool.filter(i=>i!==id); s.hands.pb.push(id); } while (s.hands.pa.length<14) s.hands.pa.push(s.pool.pop());');
  await b.js(`const E=await import('/js/engine.js'), url='/db/rooms/TESTS/game.json', v=await (await fetch(url)).json();
    await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,app:v.app,s:JSON.stringify(E.playTiles(JSON.parse(v.s),'pb',[[3,4,5],[6,19,32]]))})})`);
  await b.eventually(() => has('.replay'));
  await b.clock.hold();
  await tap(await b.at(0, '.replay')); await wait(100);
  p = await on('stopReplay');
  await tap(p); await tap(p);
  ok('Stop replay twice only stops it', await still() && !await has('[data-do=stopReplay]'));
  await b.clock.free();

  if (await has('.actions [data-do=draw]')) await tap(await on('draw'));
  ok('Take a tile still takes one', await b.eventually(async () => (await b.ids()).length === 15));
};

export const suites = {
  'buttons 390x664': buttons(390, 664), 'buttons 360x560': buttons(360, 560), 'buttons 740x360': buttons(740, 360), 'buttons 1000x800': buttons(1000, 800),
  'rack 390x664': rack(390, 664), 'rack 360x560': rack(360, 560), 'rack 740x360': rack(740, 360), table, tidy, gestures,
  'review 390x664': review(390, 664), 'review 360x560': review(360, 560), 'review 740x360': review(740, 360),
  'replay 390x664': replay([[390, 664]]), 'replay 360x560': replay([[360, 560]]), 'replay 740x360': replay([[740, 360]]), 'replay moves': replay([], true), slack: slackSuite, updates,
};
