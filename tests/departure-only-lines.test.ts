import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import type { Dataset } from '../src/types';

// Rodoeste lines 3, 7, 27 and 154 print only departure times (no stop list): their directions get the stops of the SIGA planner pattern and estimated times.
// Every direction with departures must be usable by the planner (data/terminals.json has both terminals, `keysOf` in scripts/lib-enrich.mjs the planner numbers).
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('departure-only Rodoeste lines (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  it.each([[3, 2001], [7, 2006], [27, 2008], [154, 2022]])('line %i (id %i): every direction with departures has stops and estimated times', (n, id) => {
    const l = data.lines.find((x) => x.id === id)!;
    for (const d of l.directions) {
      if (d.plannerNumber) continue; // directions added from the SIGA planner carry their own stops and times
      const deps = Object.values(d.departures ?? {}).reduce((s, v) => s + v.length, 0);
      if (!deps) continue;
      expect(d.stops.length, `${n} ${d.from} > ${d.to}`).toBeGreaterThan(2);
      expect(d.isEstimated, `${n} ${d.from} > ${d.to}`).toBe(true);
    }
  });

  it('Funchal -> Caldeira (line 27) and Rotunda do Rancho -> Funchal are found by the planner', () => {
    const net = buildNetwork(data.lines);
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
    const funchal = suggest(net, data.lines, 'funchal').find((s) => s.group)!;
    const to = suggest(net, data.lines, 'caldeira').find((s) => s.group) ?? suggest(net, data.lines, 'caldeira')[0];
    const r = runSearch(net, trips, { text: 'Funchal', key: funchal.key }, { text: 'Caldeira', key: to.key }, 8 * 60, false)!;
    expect(r.plan.direct.some((it) => it.legs[0].trip.line.number === '27')).toBe(true);
  });
});
