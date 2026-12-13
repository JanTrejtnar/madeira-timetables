import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const FROM_FUNCHAL = { lat: 32.6822067, lon: -17.1010497 };
const TO_FUNCHAL = { lat: 32.6823611, lon: -17.1009583 };
const isPS = (n: string) => n === 'Ponta Sol' || n === 'Ponta do Sol';

describe.skipIf(!existsSync(file))('Ponta do Sol: each direction of travel has the stop measured on site (run `npm run build:data` first)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  it('westbound (from Funchal) and eastbound (to Funchal) runs get their own coordinates on every line', () => {
    let west = 0;
    let east = 0;
    for (const l of data.lines)
      for (const d of l.directions) {
        const i = d.stops.findIndex((s) => isPS(s.name));
        if (i < 0) continue;
        const s = d.stops[i]!;
        // every line that calls here runs between Funchal (or Ribeira Brava, on the east side) and the west
        const toFunchal = /^(Funchal|Rª Brava)/.test(d.to);
        expect(/^(Funchal|Rª Brava)/.test(d.from) !== toFunchal, `${l.number} ${d.from} > ${d.to}`).toBe(true);
        expect(s, `${l.number} ${d.from} > ${d.to}`).toMatchObject(toFunchal ? TO_FUNCHAL : FROM_FUNCHAL);
        expect(s.locationPrecision).toBe('exact');
        toFunchal ? east++ : west++;
      }
    expect(west).toBe(east);
    expect(west).toBeGreaterThanOrEqual(8);
  });
});
