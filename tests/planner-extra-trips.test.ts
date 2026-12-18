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

/** The rest of the lines the planner knows more about: 3, 6, 7, 127, 154, 220, 263 get the trips the PDF lacks as directions of their own. */
describe.skipIf(!ds)('planner-only trips added to 3, 6, 7, 127, 154, 220, 263', () => {
  const planner = (n: string) => (n === '127' ? ds!.lines.filter((l) => l.oldNumber === '127') : [ds!.lines.find((l) => l.number === n)!]).flatMap((l) => l.directions).filter((d) => d.plannerNumber);
  const all = (n: string) => planner(n).flatMap((d) => Object.entries(d.departures).flatMap(([day, v]) => v.map((x) => `${day} ${x.t}`)));
  it('adds directions with stops and a drawn route to every one of them', () => {
    for (const n of ['3', '6', '7', '127', '154', '220', '263']) {
      expect(planner(n).length, n).toBeGreaterThan(0);
      for (const d of planner(n)) { expect(d.stops.length, n).toBeGreaterThan(1); expect(d.shapeId, n).not.toBeNull(); }
    }
  });
  it('has the known extra trips', () => {
    expect(all('263')).toContain('weekday_school 08:45');
    expect(all('220')).toContain('sunday 05:35');
    expect(all('7')).toContain('weekday_school 10:00');
    expect(all('6')).toContain('weekday_school 13:00');
    expect(all('3')).toContain('sunday 12:15');
  });
  it('does not repeat the midnight trip of line 3 that the PDF prints as 00:00', () => {
    expect(all('3')).not.toContain('weekday_school 24:00');
  });
  it('line 6 keeps a position for Qª Grande in the PDF directions', () => {
    for (const d of ds!.lines.find((l) => l.number === '6')!.directions.filter((x) => !x.plannerNumber)) for (const s of d.stops.filter((x) => x.name === 'Qª Grande')) expect(s.lat).toBeTypeOf('number');
  });
});
