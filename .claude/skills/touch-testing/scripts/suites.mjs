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
  }
  await b.useTouch(true);
  await b.size(390, 664);
  await b.deal(0, seedGroups([[3, 4, 5], [18, 19, 20]]));
  const p = await b.at(0), g = await b.box('.group', 1);
  await b.touch.down(p); await b.touch.move(p, [g.r + 12, (g.t + g.b) / 2 + TOUCH_LIFT]); await wait(1500); // "Your turn!" fades first
  await b.shot('table'); await b.touch.up();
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
    await fetch(url,{method:'PUT',body:JSON.stringify({v:v.v+1,s:JSON.stringify(E.drawTile(JSON.parse(v.s),'pb'))})}); await new Promise(r=>setTimeout(r,400))`);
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
  await b.js(`document.querySelector('.table').scrollTop = 0`);
  p = await b.at(0, '.table .tile');
  await touch.down(p); await touch.move(p, [p[0], p[1] + 40]);
  ok('pulling a table tile downwards drags it', await top() === 0 && await b.js(`return document.querySelectorAll('#ghost .tile').length === 1`));
  const held = [p[0], p[1] + 40], edge = [p[0], t.b - 10], beyond = [p[0], t.b + 30];
  await touch.move(held, beyond); await wait(500);
  ok('carrying a tile over the bottom edge does not scroll', await top() === 0, `scrollTop ${await top()}`);
  await touch.move(beyond, edge); await wait(800);
  ok('holding a tile at the bottom edge scrolls', await top() > 20, `scrollTop ${await top()}`);
  await touch.up();

  await b.useTouch(false);
  await b.size(390, 664);
  await b.deal(1);
  was = await b.ids(); p = await b.at(0); q = await b.at(5);
  await b.mouseDrag(p, [q[0] - 8, q[1]]);
  const want = was.slice(1); want.splice(want.indexOf(was[5]), 0, was[0]);
  ok('mouse on the rack', (await b.ids()).join() === want.join());
}

export const suites = {
  table, gestures, 'rack 390x664': rack(390, 664), 'rack 360x560': rack(360, 560), 'rack 740x360': rack(740, 360),
};
