// data/connections.json: a printed trip that is really two buses (the bus of another line to a hub, a change there to this line)
import { norm } from '../shared/geo.mjs';

const noteKey = (feeder) => `T${feeder}`;

/**
 * Marks the trips of `rules.changes` with `Trip.change` (where the two buses meet) and a note `T<feeder number>` whose legend says so, and removes the generic
 * "TR" note that earlier builds put on every trip whose printed head and tail differ in "VIA RÁPIDA" (`rules.sameBus`: one bus that only leaves the expressway).
 * Runs after the stop lists are final (the indexes in `change` are rows of `Direction.stops`). A rule that finds nothing stops the build.
 */
export function applyConnections(lines, rules, fullLegend = new Map()) {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const find = (r) => {
    const line = byId.get(r.line);
    const d = line?.directions[r.dir];
    if (!d?.trips) throw new Error(`connections: line ${r.line} direction ${r.dir} has no trips`);
    const trips = d.trips.filter((t) => t.times.find(Boolean) === r.depart && t.days.some((x) => r.days.includes(x)));
    if (!trips.length) throw new Error(`connections: line ${r.line} direction ${r.dir} has no trip at ${r.depart} on ${r.days.join('/')}`);
    return { line, d, trips };
  };
  const dropTR = (line, d, t) => {
    t.notes = (t.notes ?? []).filter((k) => k !== 'TR');
    if (!t.notes.length) delete t.notes;
    for (const day of t.days) for (const e of d.departures?.[day] ?? []) if (e.t === t.times.find(Boolean)) e.notes = (e.notes ?? []).filter((k) => k !== 'TR');
  };
  let n = 0;
  for (const r of rules.sameBus ?? []) for (const { line, d, trips } of [find(r)]) for (const t of trips) dropTR(line, d, t);
  for (const r of rules.changes ?? []) {
    const { line, d, trips } = find(r);
    const feederLine = byId.get(r.feeder.line);
    const fd = feederLine?.directions[r.feeder.dir];
    if (!fd) throw new Error(`connections: feeder line ${r.feeder.line} direction ${r.feeder.dir} does not exist`);
    const feederTo = fd.stops.findIndex((s, i) => i > 0 && norm(s.name) === norm(r.feeder.stop));
    if (feederTo < 0) throw new Error(`connections: feeder line ${feederLine.number} has no stop "${r.feeder.stop}" in direction ${r.feeder.dir}`);
    const key = r.key ?? noteKey(feederLine.number);
    for (const t of trips) {
      const head = t.times.findIndex((x, k) => k > 0 && x && norm(d.stops[k].name) === norm(r.hub));
      // `tailFrom`: the column is printed only as far as the hub (the bus of the feeder line); the bus that waits there and goes on is another column
      if (head >= 0 && r.tailFrom) {
        const src = find({ ...r, depart: r.tailFrom.depart, days: r.tailFrom.days ?? r.days }).trips[0];
        for (let k = head + 1; k < t.times.length; k++) t.times[k] = src.times[k];
        delete t.covered;
      }
      const tail = head < 0 ? -1 : t.times.findIndex((x, k) => k > head && x);
      if (head < 0 || tail < 0) throw new Error(`connections: line ${line.number} trip ${r.depart} has no arrival and departure row at "${r.hub}"`);
      dropTR(line, d, t);
      t.change = { feeder: feederLine.number, feederLine: feederLine.id, feederDir: r.feeder.dir, feederTo, head, tail, ...((t.notes ?? []).includes('CR') ? { derived: true } : {}) };
      t.notes = [...new Set([...(t.notes ?? []), key])];
      for (const day of t.days) for (const e of d.departures?.[day] ?? []) if (e.t === r.depart) e.notes = [...new Set([...(e.notes ?? []), key])];
      line.notes = { ...line.notes, [key]: r.legend ?? `viagem em duas partes: carreira ${feederLine.number} até à Ribeira Brava e aí transbordo (muda de autocarro) para esta carreira` };
      n++;
    }
  }
  // SIGA note "T" ("Transbordo no Estreito"): the printed bus runs to the hub, the rest is another bus whose time is not printed. The trip itself is the first bus.
  for (const r of rules.self ?? []) {
    const line = byId.get(r.line);
    if (!line) throw new Error(`connections: line ${r.line} does not exist`);
    const key = r.key;
    let found = 0;
    const clones = [];
    for (const [di, d] of line.directions.entries()) {
      for (const t of d.trips ?? []) {
        if (!(t.notes ?? []).includes(r.note)) continue;
        if (r.trips && !r.trips.some((m) => m.dir === di && t.times[0] === m.depart && (m.days ?? t.days).some((x) => t.days.includes(x)))) continue;
        // the last printed time: not the estimated final arrival (`estLast`), not an estimated row between the printed ones
        const printed = d.printedIdx ? new Set(d.printedIdx) : null;
        const head = t.times.findLastIndex((x, k) => x && !(t.estLast && k === t.times.length - 1) && (!printed || printed.has(k)));
        if (head <= 0 || head >= t.times.length - 1) continue; // no printed hub row (a two-stop direction: the change is at a place the table does not list): the note T stays as it is
        // `feeder`: the sheet names another line first ("142 + 96 Corrida"): the first bus is that line's, drawn on the stops of the printed column
        const f = r.feeder ? byId.get(r.feeder.line) : null;
        if (r.feeder && !f?.directions[r.feeder.dir]) throw new Error(`connections: feeder line ${r.feeder.line} direction ${r.feeder.dir} does not exist`);
        t.change = { feeder: f ? f.number : line.number, feederLine: f ? f.id : line.id, feederDir: f ? r.feeder.dir : di, feederTo: head, head, tail: head, self: true };
        t.notes = [...new Set((t.notes ?? []).map((k) => (k === r.note ? key : k)))];
        for (const day of t.days) for (const e of d.departures?.[day] ?? []) if (e.t === t.times.find(Boolean)) e.notes = [...new Set((e.notes ?? []).map((k) => (k === r.note ? key : k)))];
        found++;
        n++;
        // the sheet of the operator has the same column on other days that the SIGA table lacks (Corrida 08:05 on weekdays, "T - 08:05 c)d)" like Saturday): a copy of the trip
        if (r.alsoOn && t.days.includes(r.alsoOn.from)) clones.push({ d, t, days: r.alsoOn.days });
      }
    }
    for (const { d, t, days } of clones.splice(0)) {
      const first = t.times.find(Boolean);
      const copy = { ...structuredClone(t), days };
      const at = (d.trips ?? []).findIndex((x) => x.days.some((day) => days.includes(day)) && x.times.find(Boolean) > first);
      if (at < 0) d.trips.push(copy);
      else d.trips.splice(at, 0, copy);
      for (const day of days) {
        const list = (d.departures[day] ??= []);
        if (list.some((e) => e.t === first)) continue;
        const entry = structuredClone((d.departures[t.days[0]] ?? []).find((e) => e.t === first) ?? { t: first });
        const k = list.findIndex((e) => e.t > first);
        if (k < 0) list.push(entry);
        else list.splice(k, 0, entry);
      }
      n++;
    }
    if (!found) throw new Error(`connections: line ${line.number} has no trip with the note ${r.note}`);
    line.notes = { ...line.notes, [key]: r.legend };
    const used = line.directions.some((d) => (d.trips ?? []).some((t) => (t.notes ?? []).includes(r.note)) || Object.values(d.departures ?? {}).some((list) => list.some((e) => (e.notes ?? []).includes(r.note))));
    if (!used) delete line.notes[r.note];
  }
  // columns of a table that are other lines' buses (SIGA table of line 139): shown in the table, never planned or listed as departures of this line
  for (const r of rules.covered ?? []) {
    const { line, d, trips } = find(r);
    for (const t of trips) {
      t.covered = true;
      t.notes = [...new Set([...(t.notes ?? []), r.key])];
      for (const day of t.days) for (const e of d.departures?.[day] ?? []) if (e.t === r.depart) e.notes = [...new Set([...(e.notes ?? []), r.key])];
      line.notes = { ...line.notes, [r.key]: r.legend };
      n++;
    }
  }
  // a line that prints only departures (27): the column with the note T is the second bus; the first one is the first line the sheet names, up to the hub row of this line,
  // and the printed "CL-hh:mm" note is the departure of this line's bus there (`Departure.change`, read by network.ts)
  for (const r of rules.departures ?? []) {
    const line = byId.get(r.line);
    const d = line?.directions[r.dir];
    if (!d || (d.trips ?? []).length) throw new Error(`connections: line ${r.line} direction ${r.dir} is not a departures-only direction`);
    const hub = d.stops.findIndex((s) => s.name === r.hub);
    if (hub <= 0 || hub >= d.stops.length - 1) throw new Error(`connections: line ${r.line} has no hub stop "${r.hub}"`);
    for (const tr of r.trips) {
      const f = byId.get(tr.feeder.line);
      if (!f?.directions[tr.feeder.dir]) throw new Error(`connections: feeder line ${tr.feeder.line} direction ${tr.feeder.dir} does not exist`);
      const key = noteKey(f.number);
      for (const day of tr.days) {
        const e = (d.departures?.[day] ?? []).find((x) => x.t === tr.depart);
        const cl = e?.notes?.find((k) => /^CL-\d{2}:\d{2}$/.test(k));
        if (!e || !cl) throw new Error(`connections: line ${line.number} has no T departure ${tr.depart} on ${day} with a printed "CL-hh:mm"`);
        e.change = { feeder: f.number, feederLine: f.id, feederDir: tr.feeder.dir, hub, tailAt: cl.slice(3) };
        e.notes = [...new Set(e.notes.map((k) => (k === 'T' ? key : k)))];
        n++;
      }
      line.notes = { ...line.notes, [key]: `viagem em duas partes: carreira ${f.number} de Funchal até Câmara de Lobos e aí transbordo (muda de autocarro) para a carreira ${line.number}, que sai de lá à hora indicada (CL); a hora de chegada do primeiro autocarro é estimada` };
    }
  }
  // a column whose second half is another line's bus: this line's trip ends at the hub (the arrival row stays), the other line's own trip goes on from there
  for (const r of rules.cut ?? []) {
    const { line, d, trips } = find(r);
    for (const t of trips) {
      const head = t.times.findIndex((x, k) => k > 0 && x && norm(d.stops[k].name) === norm(r.hub));
      if (head < 0) throw new Error(`connections: line ${line.number} trip ${r.depart} has no row at "${r.hub}"`);
      for (let k = head + 1; k < t.times.length; k++) t.times[k] = null;
      if (t.rowNotes) t.rowNotes = Object.fromEntries(Object.entries(t.rowNotes).filter(([i]) => +i <= head));
      t.notes = [...new Set([...(t.notes ?? []), r.key])];
      line.notes = { ...line.notes, [r.key]: r.legend };
      n++;
    }
  }
  // marks printed in a cell (legend letter of the line) that the parser did not keep
  for (const r of rules.marks ?? []) {
    const { line, d, trips } = find(r);
    const row = d.stops.map((s, k) => (norm(s.name) === norm(r.row) ? k : -1)).filter((k) => k >= 0).at(-1);
    if (row === undefined) throw new Error(`connections: no row "${r.row}" in line ${r.line} direction ${r.dir}`);
    const letter = r.mark.replace(/\)\s*$/, '').trim();
    const text = fullLegend.get(r.line)?.[letter] ?? line.notes?.[letter];
    if (!text) throw new Error(`connections: line ${line.number} has no legend entry "${letter}" for the mark ${r.mark}`);
    line.notes = { ...line.notes, [letter]: text };
    for (const t of trips) t.rowNotes = { ...(t.rowNotes ?? {}), [row]: r.mark };
  }
  // the generic legend of the old marking goes when no trip uses it any more
  for (const l of lines) {
    if (l.notes?.TR && !l.directions.some((d) => (d.trips ?? []).some((t) => (t.notes ?? []).includes('TR')) || Object.values(d.departures ?? {}).some((list) => list.some((e) => (e.notes ?? []).includes('TR'))))) delete l.notes.TR;
  }
  return n;
}
