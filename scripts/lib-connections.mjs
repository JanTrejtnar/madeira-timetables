// data/connections.json: a printed trip that is really two buses (the bus of another line to a hub, a change there to this line)
import { norm } from '../shared/geo.mjs';

const noteKey = (feeder) => `T${feeder}`;

/**
 * Marks the trips of `rules.changes` with `Trip.change` (where the two buses meet) and a note `T<feeder number>` whose legend says so, and removes the generic
 * "TR" note that earlier builds put on every trip whose printed head and tail differ in "VIA RÁPIDA" (`rules.sameBus`: one bus that only leaves the expressway).
 * Runs after the stop lists are final (the indexes in `change` are rows of `Direction.stops`). A rule that finds nothing stops the build.
 */
export function applyConnections(lines, rules) {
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
    const key = noteKey(feederLine.number);
    for (const t of trips) {
      const head = t.times.findIndex((x, k) => k > 0 && x && norm(d.stops[k].name) === norm(r.hub));
      const tail = head < 0 ? -1 : t.times.findIndex((x, k) => k > head && x);
      if (head < 0 || tail < 0) throw new Error(`connections: line ${line.number} trip ${r.depart} has no arrival and departure row at "${r.hub}"`);
      dropTR(line, d, t);
      t.change = { feeder: feederLine.number, feederLine: feederLine.id, feederDir: r.feeder.dir, feederTo, head, tail, ...((t.notes ?? []).includes('CR') ? { derived: true } : {}) };
      t.notes = [...new Set([...(t.notes ?? []), key])];
      for (const day of t.days) for (const e of d.departures?.[day] ?? []) if (e.t === r.depart) e.notes = [...new Set([...(e.notes ?? []), key])];
      line.notes = { ...line.notes, [key]: `viagem em duas partes: carreira ${feederLine.number} até à Ribeira Brava e aí transbordo (muda de autocarro) para esta carreira` };
      n++;
    }
  }
  // the generic legend of the old marking goes when no trip uses it any more
  for (const l of lines) {
    if (l.notes?.TR && !l.directions.some((d) => (d.trips ?? []).some((t) => (t.notes ?? []).includes('TR')) || Object.values(d.departures ?? {}).some((list) => list.some((e) => (e.notes ?? []).includes('TR'))))) delete l.notes.TR;
  }
  return n;
}
