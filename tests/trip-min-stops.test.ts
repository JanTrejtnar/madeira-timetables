import { existsSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
// A trip that calls at a single stop is no trip: it has no destination (525 "Até Achada" printed only the departure at Santa Cruz and showed one stop).
// Every trip of a direction with a stop list must have a time at two stops at least; a trip that only has its departure gets estimated times
// from the planner pattern (`estLast`).
it.skipIf(!existsSync(file))('every trip of a direction with stops calls at two stops at least', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const bad: string[] = [];
  // Known, older gaps (printed data has only the departure, no matching planner pattern to estimate from); to be fixed one by one, never to grow.
  const KNOWN = new Set(['701', '675', '527', 'Via Rápida']);
  for (const l of data.lines) {
    l.directions.forEach((d, i) => {
      if (d.stops.length < 2 || KNOWN.has(l.number)) return;
      for (const t of d.trips ?? []) {
        const n = t.times.filter(Boolean).length;
        if (n < 2) bad.push(`${l.number}#${i} ${d.from}>${d.to} ${t.days?.join('/')} ${t.times.find(Boolean)} [${t.notes ?? ''}]: ${n} time(s)`);
      }
    });
  }
  expect(bad).toEqual([]);
});

it.skipIf(!existsSync(file))('525: the trips "Até Achada" run from Santa Cruz to Achada with times on the way and an estimated arrival', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const l = data.lines.find((x) => x.number === '525')!;
  const d = l.directions.find((x) => x.from === 'Santa Cruz' && x.to === 'Achada')!;
  const trip = (hhmm: string) => d.trips!.find((t) => t.times[0] === hhmm && t.notes?.includes('A'))!;
  for (const hhmm of ['10:45', '16:15']) {
    const t = trip(hhmm);
    expect(t, hhmm).toBeTruthy();
    expect(t.times.filter(Boolean).length).toBeGreaterThan(20);
    expect(t.times.at(-1)).toBeTruthy();
    expect(t.estLast).toBe(true);
  }
  const back = l.directions.find((x) => x.from === 'Achada' && x.to === 'Santa Cruz')!;
  const t1835 = back.trips!.find((t) => t.times[0] === '18:35')!;
  expect(t1835.times.filter(Boolean).length).toBeGreaterThan(20);
});
