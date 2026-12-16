import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import type { Dataset } from '../src/types';

// "Aeroporto da Madeira" as the destination: the curated point lies at the terminal and its bus stops, not at the runway, so the walk from the airport stops
// of lines 702, 20, 53, 500 … is a few minutes (it was 10-38 min with the point 600 m away at the runway).
const file = 'public/data/schedules.json';
const pois = 'public/data/pois.json';
describe.skipIf(!existsSync(file) || !existsSync(pois))('Funchal > Aeroporto da Madeira: the walk from the airport stops is short', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const raw = JSON.parse(readFileSync(pois, 'utf8'));
  const place = (raw.places ?? raw).find((x: unknown[]) => x[0] === 'Aeroporto da Madeira') as [string, string, number, number];
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);

  it('the point is within 300 m of an airport bus stop of line 500 and of line 702', () => {
    for (const num of ['500', '702']) {
      const l = data.lines.find((x) => x.number === num)!;
      const stops = l.directions.flatMap((d) => d.stops).filter((s) => /aeroporto/i.test(s.name) && s.lat !== undefined && s.lat > 32.69 && s.lon! > -16.78);
      expect(stops.length, num).toBeGreaterThan(0);
      const m = Math.min(...stops.map((s) => Math.hypot((s.lat! - place[2]) * 111320, (s.lon! - place[3]) * 93500)));
      expect(m, num).toBeLessThan(300);
    }
  });

  it('no result needs more than 10 minutes of walking at the airport', () => {
    const r = runSearch(net, trips, { text: 'Funchal', key: 'funchal' } as never, { text: place[0], key: null, pt: { lat: place[2], lon: place[3] } } as never, 9 * 60, false)!;
    const all = [...r.plan.direct, ...(r.rest?.itins ?? [])];
    expect(all.length).toBeGreaterThan(0);
    for (const it of all) expect(it.finish - it.arrive, `line ${it.legs[0].trip.line.number}`).toBeLessThanOrEqual(10);
  });
});
