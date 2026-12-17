import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const ds = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Dataset) : null;

/** Lines whose PDF prints only some trips: the trips the SIGA planner adds are separate directions marked "SIGA planner", the printed ones are not repeated. */
describe.skipIf(!ds)('planner-only trips added to 221, 258, 260, 261, 262, 527', () => {
  const extra = (n: string) => ds!.lines.find((l) => l.number === n)!.directions.filter((d) => /SIGA planner/.test(d.variant ?? ''));
  const times = (n: string, day: string) => extra(n).flatMap((d) => (d.departures[day as keyof typeof d.departures] ?? []).map((x) => x.t));
  it('has the weekend trips the PDF of 260 lacks', () => {
    expect(times('260', 'saturday')).toEqual(expect.arrayContaining(['07:45', '18:15', '19:25', '20:25']));
    expect(times('260', 'sunday')).toEqual(expect.arrayContaining(['17:45', '19:25', '20:25']));
  });
  it('adds the early school trips of 258 and the school trips of 221 / 262', () => {
    expect(times('258', 'weekday_school')).toEqual(expect.arrayContaining(['06:05', '06:55', '07:20']));
    expect(times('221', 'weekday_school')).toEqual(expect.arrayContaining(['19:20', '19:40']));
    expect(times('262', 'weekday_school')).toContain('16:20');
    expect(times('261', 'weekday_school')).toContain('20:00');
  });
  it('does not repeat a trip the PDF prints', () => {
    for (const n of ['221', '258', '260', '261', '262', '527']) {
      const printed = ds!.lines.find((l) => l.number === n)!.directions.filter((d) => !/SIGA planner/.test(d.variant ?? '')).flatMap((d) => Object.entries(d.departures).flatMap(([day, v]) => v.map((x) => `${day === 'weekday' ? 'weekday_school' : day} ${x.t}`)));
      const added = extra(n).flatMap((d) => Object.entries(d.departures).flatMap(([day, v]) => v.map((x) => `${day} ${x.t}`)));
      expect(added.filter((x) => printed.includes(x)), n).toEqual([]);
    }
  });
  it('every added direction has stops and a drawn route', () => {
    for (const n of ['221', '258', '260', '261', '262', '527']) for (const d of extra(n)) { expect(d.stops.length, n).toBeGreaterThan(2); expect(d.shapeId, n).not.toBeNull(); }
  });
});
