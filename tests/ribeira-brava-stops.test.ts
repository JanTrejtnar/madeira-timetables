import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const NAMES = new Set(['Rª Brava', 'Ribeira Brava', 'Ribeira Brava (Partida)']);

describe.skipIf(!existsSync(file))('Ribeira Brava: every printed spelling of the stop has the position measured on site (run `npm run build:data` first)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  it('Rª Brava, Ribeira Brava and Ribeira Brava (Partida) share one exact position on every line', () => {
    let n = 0;
    for (const l of data.lines)
      for (const d of l.directions)
        for (const s of d.stops) {
          if (!NAMES.has(s.name)) continue;
          expect(s, `${l.number} ${d.from} > ${d.to}: ${s.name}`).toMatchObject({ lat: 32.67319107416557, lon: -17.06428240057993, locationPrecision: 'exact' });
          n++;
        }
    expect(n).toBeGreaterThanOrEqual(40);
  });
});
