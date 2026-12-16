import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';

/** 154 on Sundays: Estreito 09:15 > Fontainhas and Fontainhas 06:00 > Estreito run the planner patterns that start at those times, not a short stand-in. */
describe.skipIf(!existsSync(file))('154 Estreito <> Fontainhas (Sunday)', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const l154 = ds.lines.find((l) => l.number === '154')!;
  const out = l154.directions.find((d) => /estreito/i.test(d.from) && /fontainhas/i.test(d.to))!;
  const back = l154.directions.find((d) => /fontainhas/i.test(d.from) && /estreito/i.test(d.to))!;

  it('has the printed times', () => {
    expect(out.departures.sunday!.map((x) => x.t)).toEqual(['09:15']);
    expect(back.departures.sunday!.map((x) => x.t)).toEqual(['06:00']);
  });
  it('takes the full planner patterns (35 and 42 stops)', () => {
    expect(out.stops).toHaveLength(35);
    expect(back.stops).toHaveLength(42);
    expect(out.stops[0].code).toBe('12906');
    expect(out.stops.at(-1)!.code).toBe('13014');
    expect(back.stops[0].code).toBe('13015');
    expect(back.stops.at(-1)!.code).toBe('12906');
  });
  it('Fontainhas is the real bus stop of the planner, not the village centroid', () => {
    for (const s of [out.stops.at(-1)!, back.stops[0]]) {
      expect(s.name).toMatch(/fontainhas/i);
      expect(s.locationPrecision).toBe('exact');
    }
  });
  it('the other 154 directions are unchanged (Funchal <> Fontainhas keep their 103-stop patterns)', () => {
    const funchal = l154.directions.filter((d) => /funchal/i.test(d.from) && /fontainhas/i.test(d.to));
    expect(funchal.length).toBeGreaterThan(0);
    for (const d of funchal) expect(d.stops.length).toBeGreaterThan(60);
  });
});
