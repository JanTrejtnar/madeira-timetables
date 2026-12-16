import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const dumpFile = 'data/sources/siga/siga-otp-dump.json';
/** lines the SIGA journey planner knows but SIGA publishes no PDF for (scripts/lib-planner-lines.mjs) */
const NUMBERS = ['222', '229', '230', '231', '233', '249', '251', '252', '256', '257'];

describe.skipIf(!existsSync(file) || !existsSync(dumpFile))('planner-only lines (no SIGA PDF)', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const dump = JSON.parse(readFileSync(dumpFile, 'utf8')) as { routes: { shortName: string; patterns?: { trips: { gtfsId: string }[] }[] }[] };
  const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

  it('all ten lines are in the data, with the planner as their source', () => {
    for (const n of NUMBERS) {
      const l = ds.lines.find((x) => x.number === n);
      expect(l, n).toBeTruthy();
      expect(l!.family).toBe('planner');
      expect(l!.hasParsedSchedule).toBe(true);
      expect(l!.directions.length).toBeGreaterThan(0);
    }
  });
  it('no trip of the planner is lost (a trip of every day type counts once per day)', () => {
    for (const n of NUMBERS) {
      const want = dump.routes.filter((r) => r.shortName === n).flatMap((r) => r.patterns ?? []).flatMap((p) => p.trips).length;
      const l = ds.lines.find((x) => x.number === n)!;
      const got = l.directions.flatMap((d) => d.trips ?? []).reduce((s, t) => s + t.days.length, 0);
      expect(got, n).toBe(want);
    }
  });
  it('every trip has a time at every stop, rising along the stops, and the day comes from the trip id (school term lines run only in term)', () => {
    for (const n of NUMBERS) {
      for (const d of ds.lines.find((x) => x.number === n)!.directions) {
        expect(d.stops.length, `${n} ${d.from}`).toBeGreaterThan(1);
        for (const t of d.trips ?? []) {
          expect(t.times, `${n} ${d.from}`).toHaveLength(d.stops.length);
          for (let i = 1; i < t.times.length; i++) expect(mins(t.times[i]!), `${n} ${d.from} ${t.times[0]}`).toBeGreaterThanOrEqual(mins(t.times[i - 1]!));
        }
      }
    }
    expect(Object.keys(ds.lines.find((x) => x.number === '222')!.directions[0].departures)).toEqual(['weekday_school', 'weekday_holiday']); // the Dec 2026 dump also has the out-of-term (UNE) trips
    expect(Object.keys(ds.lines.find((x) => x.number === '233')!.directions[0].departures)).toEqual(['sunday']);
  });
  it('stops lie on Madeira and every direction has a road route', () => {
    for (const n of NUMBERS) {
      for (const d of ds.lines.find((x) => x.number === n)!.directions) {
        expect(d.shapeId, `${n} ${d.from} > ${d.to}`).not.toBeNull();
        for (const s of d.stops) expect(s.lat! > 32.6 && s.lat! < 32.9 && s.lon! > -17.3 && s.lon! < -16.8, `${n} ${s.name}`).toBe(true);
      }
    }
  });
  it('two directions of a line never have the same ends and the same label', () => {
    for (const n of NUMBERS) {
      const keys = ds.lines.find((x) => x.number === n)!.directions.map((d) => `${d.from}|${d.to}|${d.variant ?? ''}`);
      expect(new Set(keys).size, n).toBe(keys.length);
    }
  });
});
