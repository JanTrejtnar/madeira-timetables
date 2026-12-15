import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import type { Dataset } from '../src/types';

// Rodoeste prints a change at Ribeira Brava as two columns (head to the hub, tail from it); the planner never changes onto the same line,
// so Funchal > Ponta do Pargo found only 08:05, 10:00 (80) and 12:00 although the sheet (locality PDF Ponta do Pargo) has 09:00, 15:05, 15:30, 17:40, 18:20 too.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('Rodoeste connections at Ribeira Brava (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const l142 = data.lines.find((l) => l.id === 2018)!;
  const dir = l142.directions[0];

  it('line 142 has no head or tail pieces left, the connection pieces are joined into whole trips', () => {
    const n = dir.stops.length;
    const P = dir.printedIdx!; // printed rows of the Rodoeste table: line 142 lists every stop of the planner pattern, the printed ones are anchors
    for (const t of dir.trips!) {
      const idx = t.times.flatMap((x, i) => (x ? [i] : []));
      expect(idx.length === 0 || idx[0] === 0 || idx.at(-1)! >= n - 3).toBe(true);
    }
    const t1505 = dir.trips!.find((t) => t.times[0] === '15:05')!;
    expect(t1505.times[P[5]]).toBe('16:20');
    expect(t1505.times[P[6]]).toBe('16:30');
    expect(t1505.times[P.at(-2)!]).toBe('18:20');
    const t1530 = dir.trips!.find((t) => t.times[0] === '15:30')!;
    expect(t1530.notes).toContain('T7'); // two buses: line 7 to Ribeira Brava, a change there (data/connections.json)
    expect(l142.notes?.T7).toBeTruthy();
  });

  it('the 09:00 weekday connection (7+142, transb. Rª Brava) is added, derived and labelled, the times from the hub on are the 08:05 trip\'s', () => {
    const t0900 = dir.trips!.find((t) => t.times[0] === '09:00')!;
    expect(t0900.days).toEqual(['weekday']);
    const P = dir.printedIdx!;
    expect(t0900.times[P[5]]).toBe('09:35');
    const t0805 = dir.trips!.find((t) => t.times[0] === '08:05')!;
    expect(t0900.times.slice(P[6])).toEqual(t0805.times.slice(P[6]));
    expect(t0900.notes).toEqual(expect.arrayContaining(['T7', 'CR']));
    expect(l142.notes?.CR).toMatch(/derivada/);
    expect(dir.departures.weekday.map((e) => e.t)).toEqual(['08:05', '09:00', '12:00', '15:05', '15:30', '17:40', '18:20']);
  });

  it('"Funchal" -> "Ponta do Pargo (all stops)" on a weekday offers the afternoon trips, not only the next morning', () => {
    const net = buildNetwork(data.lines);
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 9 }, true, ['Funchal']);
    const city = suggest(net, data.lines, 'funchal').find((s) => s.group)!;
    const pargo = suggest(net, data.lines, 'ponta do pargo').find((s) => s.group)!;
    const deps = (at: number) => {
      const r = runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Ponta do Pargo', key: pargo.key }, at, false)!;
      return [...r.plan.direct, ...r.plan.transfers].map((it) => it.legs[0].trip.times[it.legs[0].fromPos]);
    };
    expect(deps(6 * 60)).toContain(9 * 60);
    const afternoon = deps(14 * 60 + 30);
    expect(afternoon).toContain(15 * 60 + 30);
    expect(afternoon).toContain(17 * 60 + 40);
    expect(deps(16 * 60 + 30)).toContain(18 * 60 + 20);
  }, 60_000);
});
