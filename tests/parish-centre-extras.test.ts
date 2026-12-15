import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runSearch } from '../src/lib/plannerSearch';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';

// "Funchal -> Camacha (all stops)": buses to the village; lines that touch the parish only far away (Poiso 18 km, Levada dos Tornos 2.6 km) are no connection to "Camacha".
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('whole parish as the destination: only stops near its centre (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  it('Funchal -> Camacha ends at no stop farther than 2 km from the village', () => {
    const g = suggest(net, data.lines, 'Camacha').find((x) => x.group)!;
    const r = runSearch(net, trips, { text: 'Funchal', key: null }, { text: 'Camacha', key: g.key }, 9 * 60, false)!;
    const ends = r.plan.direct.map((it) => { const l = it.legs.at(-1)!; return (l.trip.stops ?? l.trip.dir.stops)[l.toPos].name; });
    expect(ends.length).toBeGreaterThan(0);
    expect(ends.filter((n) => /Poiso|Levada dos Tornos/.test(n))).toEqual([]);
    expect(ends.some((n: string) => /^Camacha Shopping/.test(n)), 'Camacha Shopping is the centre').toBe(true);
    // the centre first: a line that reaches only another stop of the parish comes with its walk, never as the main result
    expect(ends[0]).toMatch(/^Camacha Shopping/);
  });
  it('Funchal -> Santa Cruz: the direct buses 702 / 703 / 208 end at the town centre (Tribunal, Igreja), no transfer is needed first', () => {
    const g = suggest(net, data.lines, 'Santa Cruz').find((x) => x.group)!;
    const r = runSearch(net, trips, { text: 'Funchal', key: null }, { text: 'Santa Cruz', key: g.key }, 8 * 60, false)!;
    const ends = r.plan.direct.map((it) => { const l = it.legs.at(-1)!; return [l.trip.line.number, (l.trip.stops ?? l.trip.dir.stops)[l.toPos].name]; });
    const centreEnds = ends.filter(([, n]) => /Tribunal Santa Cruz|Igreja STA Cruz|^Santa Cruz$/.test(n)).map(([ln]) => ln);
    expect(centreEnds).toEqual(expect.arrayContaining(['702', '703', '208']));
  });
});
