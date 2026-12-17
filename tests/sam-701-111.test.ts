import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const ds = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Dataset) : null;

/** 701 Machico > Funchal: the notes name the planner's patterns (b = via Bemposta: all stops, a = via Aeroporto, "Até St. Cruz" = Machico - Santa Cruz). */
describe.skipIf(!ds)('701 Machico > Funchal follows the planner patterns of its notes', () => {
  const l = ds!.lines.find((x) => x.number === '701')!;
  const times = (d: (typeof l.directions)[number]) => Object.fromEntries(Object.entries(d.departures).map(([k, v]) => [k, v.map((x) => x.t)]));
  it('has the all-stops main direction and two note directions', () => {
    const [main, aero, cruz] = l.directions.filter((d) => !/rápida/i.test(d.variant ?? ''));
    expect(l.directions.filter((d) => !/rápida/i.test(d.variant ?? ''))).toHaveLength(3);
    expect(main.stops.length).toBeGreaterThan(70);
    expect(times(main)).toEqual({ weekday: ['07:30', '09:30'], saturday: ['15:45', '18:45'] });
    expect(aero.variant).toMatch(/aeroporto/i);
    expect(aero.stops.some((s) => /aeroporto/i.test(s.name))).toBe(true);
    expect(times(aero)).toEqual({ weekday: ['15:20'], saturday: ['08:00', '16:30'] });
    expect(cruz.to).toBe('Santa Cruz');
    expect(times(cruz)).toEqual({ saturday: ['14:25'] });
    expect(cruz.stops.at(-1)!.name).toMatch(/25 Junho/);
  });
});

/** "Via Rápida" (the express Machico <-> Funchal) is part of 701 since the renumbering: the PDF times stay, the planner adds the trips the PDF lacks. */
describe.skipIf(!ds)('701 Via Rápida', () => {
  const l = ds!.lines.find((x) => x.number === '701')!;
  const dirs = l.directions.filter((d) => /rápida/i.test(d.variant ?? ''));
  const all = (to: string) => dirs.filter((d) => d.to === to).flatMap((d) => Object.entries(d.departures).flatMap(([day, v]) => v.map((x) => `${day} ${x.t}`)));
  it('is no line of its own any more', () => {
    expect(ds!.lines.find((x) => x.number === 'Via Rápida')).toBeUndefined();
  });
  it('has both directions with the printed (PDF) times and the planner-only extras, without duplicates', () => {
    const toF = all('Funchal');
    const toM = all('Machico');
    expect(toF).toContain('weekday 07:05');
    expect(toM).toContain('weekday 07:00');
    expect(toM).toContain('weekday_school 16:15'); // planner only
    expect(toM.filter((x) => x === 'weekday_school 16:15')).toHaveLength(1);
    expect(toF.filter((x) => x === 'weekday 07:05')).toHaveLength(1);
  });
});

/** 111 Salão - Achada: the Achada is the one in Santa Cruz parish (end of the planner pattern 504), not São Gonçalo in Funchal. */
describe.skipIf(!ds)('111 runs to Achada in Santa Cruz', () => {
  it('has the planner stops and ends near the Achada of lines 525 / 526', () => {
    const d = ds!.lines.find((x) => x.number === '111')!.directions[0];
    expect(d.stops.length).toBeGreaterThan(60);
    const end = d.stops.at(-1)!;
    expect(end.name).toBe('Achada');
    expect(Math.abs(end.lat! - 32.6828)).toBeLessThan(0.005);
    expect(Math.abs(end.lon! + 16.827)).toBeLessThan(0.005);
    expect(d.stops.some((s) => /aeroporto/i.test(s.name))).toBe(true);
  });
});
