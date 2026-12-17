import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

// Terminals of the departure-only / extended lines: no invented Fajã das Galinhas on line 3 (SIGA ends at Castelejo / Estreito), the Madeira airport line 500 ends
// at one airport stop of the SIGA planner (not twice, not on the road), and the Porto Santo airport is the same exact point in both directions of line 994.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('terminals (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const line = (n: string) => data.lines.find((l) => l.number === n)!;

  it('line 3 has no Fajã das Galinhas anywhere and no FG note', () => {
    const l = line('3');
    for (const d of l.directions.filter((x) => !x.plannerNumber)) { // the planner's own patterns (203) do end at CZ Faja das Galinhas
      expect(d.to + d.from).not.toMatch(/gal/i);
      expect(d.stops.some((s) => /gal/i.test(s.name))).toBe(false);
    }
    expect(Object.keys(l.notes)).not.toContain('FG');
    expect(l.directions.some((d) => d.trips.some((t) => t.notes?.includes('FG')))).toBe(false);
  });

  it('line 500 ends at a single Aeroporto stop with an exact position of the planner', () => {
    const l = line('500');
    const ends = l.directions.map((d) => d.stops.filter((s) => /^aeroporto$/i.test(s.name)));
    for (const [i, d] of l.directions.entries()) {
      const names = d.stops.map((s) => s.name);
      expect(names.filter((n) => /^aeroporto$/i.test(n)).length, `dir ${i}`).toBe(1);
      const a = ends[i][0];
      expect(a.locationPrecision).toBe('exact');
      expect(a.lat).toBeGreaterThan(32.69);
      expect(a.lat).toBeLessThan(32.695);
      expect(a.lon).toBeGreaterThan(-16.78);
      expect(a.lon).toBeLessThan(-16.775);
    }
  });

  it('line 994: the airport of Porto Santo is one exact point and has one name in both directions', () => {
    const l = line('994');
    const air = l.directions.flatMap((d) => d.stops).filter((s) => /aeroporto/i.test(s.name));
    expect(air.length).toBeGreaterThanOrEqual(2);
    for (const s of air) {
      expect(s.name).toBe('Aeroporto do Porto Santo');
      expect(s.locationPrecision).toBe('exact');
      expect(s.lat).toBeCloseTo(33.07065, 5);
      expect(s.lon).toBeCloseTo(-16.345161, 5);
    }
  });

  it('the line page shows no "formerly Aerobus" for line 500', () => {
    expect(line('500').oldNumber).toBe('Aerobus'); // it is a name: formerNumber() ignores it (tests/line-numbers.test.ts)
  });
});
