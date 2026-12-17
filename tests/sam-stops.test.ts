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
      for (const d of l.directions.filter((x: any) => !x.plannerNumber)) {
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

  // Rodoeste "passage" lines (4, 6, 8, 80, 107, 115, 123, 139, 142, 146, 250 ...), the line 137 sheets and the Santana lines without "Via" notes get the planner stops too
  it.each(['4', '6', '8', '107', '115', '123', '137', '139', '142', '146', '250'])('line %s: a direction lists the planner stops between the printed ones, printed times stay', (n) => {
    // two lines can share a number (115: the city feed and the Rodoeste sheet)
    const auto = data.lines.filter((x: any) => x.number === n).flatMap((x: any) => x.directions).filter((d: any) => d.stopsAuto);
    expect(auto.length, n).toBeGreaterThan(0);
    for (const d of auto) {
      expect(d.stops.length).toBeGreaterThan(d.printedIdx.length + 2);
      // the printed rows are ascending in the stop list and each trip's time at them is a printed time (HH:MM) or none
      for (let k = 1; k < d.printedIdx.length; k++) expect(d.printedIdx[k]).toBeGreaterThanOrEqual(d.printedIdx[k - 1]);
      for (const t of d.trips) {
        expect(t.times.length).toBe(d.stops.length);
        // times never run backwards (a trip past midnight wraps once)
        let prev = -1;
        let wraps = 0;
        for (const x of t.times) {
          if (!x) continue;
          const m = +x.slice(0, 2) * 60 + +x.slice(3);
          if (m < prev - 120) wraps++;
          prev = m;
        }
        expect(wraps, `${n} ${d.from}>${d.to}`).toBeLessThanOrEqual(1);
      }
    }
  });
  it('an express trip (Via Rápida) does not call at the stops of the stretch it skips', () => {
    const l = data.lines.find((x: any) => x.number === '142');
    const d = l.directions[0];
    const express = d.trips.find((t: any) => t.notes?.includes('VR') && t.times[0]);
    expect(express).toBeTruthy();
    const called = express.times.filter(Boolean).length;
    expect(called).toBeLessThan(d.stops.length / 2);
  });
  it('the directions with a "Via X" note keep their printed stops (the places are inserted per trip): Santana 56 / 103 / 138 to Arco de São Jorge', () => {
    for (const n of ['801', '802', '803', '804', '850', '860', '875', '885']) {
      const l = data.lines.find((x: any) => x.number === n);
      for (const d of l.directions.filter((x: any) => !x.plannerNumber && /Arco/.test(x.from + x.to) && x.trips.some((t: any) => t.notes?.some((n: string) => /^via/i.test(n))))) expect(d.stopsAuto, `${n} ${d.from}>${d.to}`).toBeUndefined();
    }
  });
});
