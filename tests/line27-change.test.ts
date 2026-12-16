import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import { board } from '../src/lib/departures';
import type { Dataset } from '../src/types';

// Line 27 (Rodoeste, Funchal - Preces e Caldeira) prints only departures. Its columns with the SIGA note T and "CL-20:30" are two buses: the first line the Rodoeste sheet
// names (137 / 7 / 96) runs from Funchal to Câmara de Lobos, the 27 leaves there at the printed CL time (data/connections.json `departures`).
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('line 27: a T departure is a change in Câmara de Lobos (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const l27 = data.lines.find((l) => l.id === 2008)!;
  const net = buildNetwork(data.lines);
  const city = suggest(net, data.lines, 'funchal').find((s) => s.group)!;
  const dest = suggest(net, data.lines, 'preces')[0];
  const at = (h: number, m: number) => h * 60 + m;

  it('every T departure of line 27 with a printed CL time is marked with the feeder, the hub and the printed time', () => {
    const marked = Object.entries(l27.directions[0].departures).flatMap(([day, list]) => (list ?? []).filter((e) => e.change).map((e) => `${day} ${e.t}`));
    expect(marked.sort()).toEqual(['saturday 15:05', 'saturday 21:15', 'sunday 12:05', 'sunday 15:05', 'sunday 21:15', 'weekday 20:00', 'weekday 21:15', 'weekday 22:30']);
    for (const list of Object.values(l27.directions[0].departures)) for (const e of list ?? []) if (e.change) expect(e.notes).toContain(`T${e.change.feeder}`);
  });
  it('Funchal -> Preces at 20:00 on a weekday is 137 to Câmara de Lobos + 27 at 20:30, not a direct 27', () => {
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
    const res = runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Preces - Caldeira', key: dest.key }, at(19, 55), false)!;
    const all = [...res.plan.direct, ...res.plan.transfers];
    const hit = all.find((it) => it.legs.length === 2 && it.legs[0].trip.line.number === '137' && it.legs[1].trip.line.number === '27' && it.legs[0].depart === at(20, 0));
    expect(hit, all.map((it) => it.legs.map((l) => `${l.trip.line.number}@${l.depart}`).join('>')).join(' | ')).toBeTruthy();
    expect(hit!.legs[1].depart).toBe(at(20, 30));
    expect(hit!.legs[1].departEstimated).toBe(false);
    expect(hit!.legs[0].arrive).toBeLessThan(at(20, 30));
    expect(hit!.legs[0].arriveEstimated).toBe(true);
    // "direct only" does not offer the 20:00 as a direct 27
    const direct = runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Preces - Caldeira', key: dest.key }, at(19, 55), true)!;
    expect(direct.plan.direct.some((it) => it.legs[0].depart === at(20, 0) && it.legs.length === 1)).toBe(false);
  });
  it('the board of Funchal does not list the 20:00 as a departure of line 27', () => {
    const ctx = { now: { y: 2026, m: 12, d: 14, minutes: at(19, 50) }, school: true, municipalities: ['Funchal'] as const };
    const next = board([l27], ctx, undefined, 12).flatMap((row) => row.dirIndex === 0 ? row.next.map((u) => u.t) : []);
    expect(next.length).toBeGreaterThan(0);
    expect(next).not.toContain('20:00');
    expect(next).not.toContain('21:15');
  });
});
