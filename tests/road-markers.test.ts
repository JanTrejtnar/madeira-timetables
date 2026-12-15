import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// "VIA RÁPIDA" in the printed tables of 107 and 123 is the expressway across the island, not a stop (scripts/lib-enrich.mjs `dropRoadMarkers`).
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('road markers are no stops (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  it('no direction of 107 / 123 has a stop called just "Via Rápida"', () => {
    for (const n of ['107', '123']) {
      const l = data.lines.find((x: any) => x.number === n);
      for (const d of l.directions) {
        expect(d.stops.map((s: any) => s.name).filter((x: string) => /^via r[aá]pida$/i.test(x.trim())), `${n} ${d.from}`).toEqual([]);
        for (const t of d.trips) expect(t.times.length, `${n} ${d.from}`).toBe(d.stops.length);
      }
    }
  });
});
