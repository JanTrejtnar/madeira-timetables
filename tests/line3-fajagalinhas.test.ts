import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('line 3: trips noted FG run to Fajã das Galinhas (derived stop, real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const l = data.lines.find((x) => x.number === '3')!;
  const to = l.directions.find((d) => d.to === 'Fajã das Galinhas')!;
  const from = l.directions.find((d) => d.from === 'Fajã das Galinhas')!;

  it('has a direction each way, the main direction plus one appended stop that is labelled as an estimate', () => {
    expect(to && from).toBeTruthy();
    const main = l.directions.find((d) => d.from === 'Funchal' && d.to === 'Castelejo')!;
    expect(to.stops.slice(0, -1).map((s) => s.name)).toEqual(main.stops.map((s) => s.name));
    for (const s of [to.stops.at(-1)!, from.stops[0]]) {
      expect(s.name).toBe('Fajã das Galinhas');
      expect(s.locationPrecision).toBe('name_match');
      expect(s.approx).toBe(true);
    }
    expect(to.extendedBy?.derived).toBe(true);
  });
  it('the FG trips are only in the extended directions, not in the Castelejo ones', () => {
    const times = (d: typeof to, day: 'weekday') => (d.departures[day] ?? []).map((x) => x.t);
    expect(times(to, 'weekday')).toEqual(expect.arrayContaining(['10:30', '12:45', '16:10']));
    const main = l.directions.find((d) => d.from === 'Funchal' && d.to === 'Castelejo')!;
    expect(times(main, 'weekday')).not.toContain('10:30');
    expect(l.directions.flatMap((d) => Object.values(d.departures).flat()).filter((x) => x.notes?.includes('FG')).length).toBeGreaterThanOrEqual(27);
  });
  it('a trip towards Funchal leaves Fajã das Galinhas earlier than the printed Castelejo time', () => {
    const t = from.departures.weekday!.map((x) => x.t);
    expect(t).toContain('06:41'); // printed 06:45 at Castelejo
    expect(from.extendedBy?.minutes).toBe(4);
  });
});
