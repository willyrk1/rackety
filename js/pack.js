// Works out an order for the groups on the table that leaves fewer gaps at the ends of the rows.

/** Rows needed when things are laid out in this order. `tail` is the width of something that always comes last. */
function rowsFor(order, widths, max, gap, tail) {
  let rows = 1, x = 0;
  for (const w of [...order.map((i) => widths[i]), ...(tail ? [tail] : [])]) {
    if (x && x + gap + w > max) { rows++; x = w; } else x += (x ? gap : 0) + w;
  }
  return rows;
}

/** The ones out of `rest` that best fill `room`, each needing a gap before it. Earlier ones win ties. */
function fill(rest, widths, room, gap) {
  let sums = new Map([[0, []]]);
  for (const i of rest) {
    const next = new Map(sums);
    for (const [sum, used] of sums) {
      const total = sum + gap + widths[i];
      if (total <= room && !next.has(total)) next.set(total, [...used, i]);
    }
    sums = next;
  }
  return sums.get(Math.max(...sums.keys()));
}

function fillRows(widths, max, gap, pickFirst) {
  const rows = [];
  let rest = widths.map((_, i) => i);
  while (rest.length) {
    const first = pickFirst(rest);
    rest = rest.filter((i) => i !== first);
    const more = fill(rest, widths, max - widths[first], gap);
    rest = rest.filter((i) => !more.includes(i));
    rows.push([first, ...more].sort((a, b) => a - b));
  }
  return rows.sort((a, b) => a[0] - b[0]);
}

/** The order to show things of these widths in. They stay as they are unless moving them saves a row. */
export function pack(widths, max, gap, tail = 0) {
  widths = widths.map(Math.ceil); // whole pixels keep the number of different sums small
  const asIs = widths.map((_, i) => i);
  const used = (row) => row.reduce((sum, i) => sum + widths[i] + gap, 0);
  const options = [asIs];
  for (const pickFirst of [(rest) => rest[0], (rest) => rest.reduce((a, b) => (widths[b] > widths[a] ? b : a))]) {
    const rows = fillRows(widths, max, gap, pickFirst);
    options.push(rows.flat());
    if (!tail || !rows.length) continue;
    const loosest = rows.reduce((a, b) => (used(b) <= used(a) ? b : a)); // most room for the tail
    options.push([...rows.filter((r) => r !== loosest), loosest].flat());
  }
  const count = options.map((o) => rowsFor(o, widths, max, gap, tail));
  return options[count.indexOf(Math.min(...count))];
}
