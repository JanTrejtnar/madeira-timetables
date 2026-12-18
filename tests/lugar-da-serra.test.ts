import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('Lugar da Serra (split into 226 / 227 / 232): the position given by the maintainer', () => {
  it('every "Lugar da Serra" stop of line 127 is at 32.6953486, -17.0170274 and labelled as hand-entered, not official', () => {
    const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
    const stops = data.lines.filter((x) => x.oldNumber === '127').flatMap((x) => x.directions).flatMap((d) => d.stops).filter((s) => s.name === 'Lugar da Serra');
    expect(stops.length).toBeGreaterThan(0);
    for (const s of stops) {
      expect(s.lat).toBeCloseTo(32.6953486, 6);
      expect(s.lon).toBeCloseTo(-17.0170274, 6);
      expect(s.locationPrecision).toBe('manual_osm_match');
    }
  });
});
