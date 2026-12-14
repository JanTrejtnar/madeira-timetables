import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { skipDetoursFor, spliceDetours, detoursFor, withVia } from '../src/lib/via';
import { cutSpurs } from '../src/lib/spur';
import { metres } from '../shared/geo.mjs';
const data = JSON.parse(readFileSync('public/data/schedules.json', 'utf8'));
// A trip with a "Via X" note drives through the places (OSRM road through all of them, also when it carries several notes or skips stops): no dashed link to a via place.
it('the map line of a trip passes the "Via" places of its notes (within 200 m)', () => {
  const out: string[] = [];
  for (const l of data.lines) {
    if (!l.via) continue;
    const vf = `public/data/via/${l.id}.json`;
    const via = existsSync(vf) ? JSON.parse(readFileSync(vf, 'utf8')) : undefined;
    l.directions.forEach((d: any, di: number) => {
      const shape = d.shapeId != null ? JSON.parse(readFileSync(`public/data/shapes/${d.shapeId}.json`, 'utf8')) : null;
      if (!shape) return;
      const seen = new Set<string>();
      for (const t of d.trips ?? []) {
        if (!t.notes?.length) continue;
        const key = t.notes.join('#') + '|' + t.times.map((x: any) => (x ? 1 : 0)).join('');
        if (seen.has(key)) continue; seen.add(key);
        const sh = withVia(l, di, d, t.notes, t.times);
        const called = sh.stops.map((s: any, i: number) => (sh.srcIdx[i] === null ? true : !!t.times[sh.srcIdx[i]!]));
        const dets = [...detoursFor(via, di, t.notes), ...skipDetoursFor(via, di, t.times.map((x: any) => !!x))];
        const line = cutSpurs(spliceDetours(shape, dets), sh.stops.map((s: any, i: number) => ({ at: [s.lat, s.lon], calls: called[i] })).filter((x: any) => x.at[0] !== undefined));
        sh.stops.forEach((s: any, i: number) => {
          if (sh.srcIdx[i] !== null || s.lat === undefined) return;
          const m = Math.min(...line.map((q: any) => metres([s.lat, s.lon], q)));
          if (m > 200) out.push(`${l.number} d${di} ${d.from}>${d.to} [${t.notes}] ${s.name} ${Math.round(m)} m dets=${dets.length}`);
        });
      }
    });
  }
  expect([...new Set(out)]).toEqual([]);
});
