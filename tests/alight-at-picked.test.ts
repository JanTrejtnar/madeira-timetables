import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import type { Dataset } from '../src/types';

// A picked stop counts the stops next to it too, but a bus that calls at the picked stop itself takes the traveller to it:
// Funchal > Falca ended at "Igreja da Falca" (25 m before it on the same bus) although Falca has a time.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('the picked stop is where the bus that calls at it lets the traveller off', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  const alight = (it: { legs: { trip: { nodes: number[] }; toPos: number }[] }) => net.nodes[it.legs.at(-1)!.trip.nodes[it.legs.at(-1)!.toPos]].name;

  it('Funchal > Falca: every bus of line 6 that calls at Falca ends at "Falca"', () => {
    const key = net.nodes.find((n) => n.name === 'Falca')!.key;
    const r = runSearch(net, trips, { text: 'Funchal', key: 'funchal' } as never, { text: 'Falca', key } as never, 6 * 60, false)!;
    expect(r.plan.direct.length).toBeGreaterThan(0);
    for (const it of r.plan.direct) {
      const last = it.legs.at(-1)!;
      const callsAtFalca = last.trip.nodes.some((id, k) => k > last.fromPos && net.nodes[id].name === 'Falca' && last.trip.times[k] !== null);
      if (callsAtFalca) expect(alight(it)).toBe('Falca');
      expect(it.arrive).toBe(last.arrive);
    }
  });
});
