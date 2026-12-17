import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const FROM_FUNCHAL = { lat: 32.8028139, lon: -17.0462483 };
const TO_FUNCHAL = { lat: 32.8033505, lon: -17.0457226 };

// São Vicente has one platform per direction (measured on site). Lines 6, 139 and 250 all pass; the direction is "from Funchal" for a run that
// starts in Funchal and for line 250 São Vicente > Achadas da Cruz, "to Funchal" for the opposite ones.
describe.skipIf(!existsSync(file))('São Vicente: a platform per direction of travel (run `npm run build:data` first)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  it('every São Vicente stop has the measured position of its direction', () => {
    let n = 0;
    for (const l of data.lines) {
      // planner-only lines (family 'planner', e.g. 266) keep the official SIGA position of their stops (10 m from the measured platform)
      if (l.family === 'planner') continue;
      for (const d of l.directions) {
        if (d.plannerNumber) continue; // planner directions keep the official SIGA position
        const idx = d.stops.flatMap((s, i) => (/^São Vicente( \(Partida\))?$/.test(s.name) ? [i] : []));
        if (!idx.length) continue;
        const fromFunchal = l.number === '250' ? d.from === 'São Vicente' : /^Funchal/.test(d.from);
        for (const i of idx) {
          expect(d.stops[i], `${l.number} ${d.from} > ${d.to}`).toMatchObject(fromFunchal ? FROM_FUNCHAL : TO_FUNCHAL);
          expect(d.stops[i]!.locationPrecision).toBe('exact');
          n++;
        }
      }
    }
    expect(n).toBeGreaterThanOrEqual(14);
  });
});
