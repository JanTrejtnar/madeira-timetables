import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, nodeIdsOfKeys } from '../src/lib/network';
import { planRaptor } from '../src/lib/raptorAdapter';

// SAM lines print only their principal stops; the stops of the SIGA planner pattern (scripts/lib-enrich.mjs `fillAutoStops`) are filled in between them,
// so the town of Santa Cruz (which 702 / 703 / 704 pass between Funchal and Machico) can be reached without a transfer. Times there are estimates.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('SAM stops from the planner pattern (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  it('lines 702, 703 and 704 list the stops of Santa Cruz town', () => {
    for (const n of ['702', '703', '704']) {
      const l = data.lines.find((x: any) => x.number === n);
      for (const d of l.directions) {
        expect(d.stopsFrom, `${n} ${d.from}`).toBe('siga-planner');
        expect(d.stops.length).toBeGreaterThan(20);
        expect(d.printedIdx.length).toBeLessThan(d.stops.length);
        expect(d.stops.some((s: any) => /Santa Cruz|STA Cruz/i.test(s.name)), `${n} ${d.from}`).toBe(true);
      }
    }
  });
  it('Funchal -> Santa Cruz town: a direct bus, its time at the town stop is an estimate', () => {
    const from = new Set(nodeIdsOfKeys(net, ['funchal']));
    const to = new Set(net.nodes.filter((n) => /^(Igreja STA Cruz|Tribunal Santa Cruz|Santa Cruz-Pedreira)$/i.test(n.name)).map((n) => n.id));
    expect(to.size).toBeGreaterThan(0);
    const r = planRaptor(net, trips, from, to, 9 * 60);
    const sam = r.direct.filter((it) => ['702', '703', '704'].includes(it.legs[0].trip.line.number));
    expect(sam.length).toBeGreaterThan(0);
    expect(sam[0].legs[0].arriveEstimated).toBe(true);
    expect(sam[0].legs[0].departEstimated).toBe(false);
  });
});
