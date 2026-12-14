import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { skipDetoursFor, spliceDetours, detoursFor, withVia } from '../src/lib/via';
import { cutSpurs } from '../src/lib/spur';
import { offRoadLinks } from '../src/lib/offRoad';
const file = 'public/data/schedules.json';
// What the line view draws for a trip (shown stops = stops it calls at + its "Via" places, line = direction shape with detours, cut to the served part):
// no stop of the trip may need a dashed link to the line.
it.skipIf(!existsSync(file))('no trip of any line is drawn with a dashed link to one of its stops', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const out: string[] = [];
  for (const l of data.lines) {
    const vf = `public/data/via/${l.id}.json`;
    const via = existsSync(vf) ? JSON.parse(readFileSync(vf, 'utf8')) : undefined;
    l.directions.forEach((d: any, di: number) => {
      if (d.shapeId == null || !existsSync(`public/data/shapes/${d.shapeId}.json`)) return;
      const shape = JSON.parse(readFileSync(`public/data/shapes/${d.shapeId}.json`, 'utf8'));
      const seen = new Set<string>();
      for (const t of d.trips ?? []) {
        const key = (t.notes ?? []).join('#') + '|' + t.times.map((x: any) => (x ? 1 : 0)).join('');
        if (seen.has(key)) continue; seen.add(key);
        const all = withVia(l, di, d, t.notes, t.times);
        const calls = all.srcIdx.map((s: number | null) => s === null || !!t.times[s]);
        const pts = all.stops.flatMap((s: any, i: number) => (s.lat !== undefined && s.lon !== undefined ? [{ at: [s.lat, s.lon] as [number, number], calls: calls[i], name: s.name, via: !!s.via || (s.locationPrecision !== undefined && s.locationPrecision !== 'exact') }] : []));
        const dets = [...detoursFor(via, di, t.notes ?? []), ...skipDetoursFor(via, di, t.times.map((x: any) => !!x))];
        const full = cutSpurs(spliceDetours(shape, dets), pts.some((p: any) => !p.calls) ? pts : undefined);
        const shown = pts.filter((p: any) => p.calls && !p.via);
        // (a "Via" place or a stop with only an estimated position - e.g. village centres on line 123 - is joined by a link by design: the position is not a road point)
        for (const [a, b] of offRoadLinks(full, shown.map((p: any) => p.at))) {
          const p = shown.find((q: any) => q.at === a || q.at === b) ?? shown.find((q: any) => q.at[0] === a[0] && q.at[1] === a[1]);
          out.push(`${l.number} ${d.from}>${d.to} [${t.notes ?? ''}] ${p?.name ?? '?'}`);
        }
      }
    });
  }
  expect([...new Set(out)]).toEqual([]);
});
