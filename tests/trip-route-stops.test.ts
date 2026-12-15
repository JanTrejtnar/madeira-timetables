import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { skipDetoursFor, spliceDetours } from '../src/lib/via';
import { cutSpurs } from '../src/lib/spur';
import { metres } from '../shared/geo.mjs';
import type { Dataset, ViaRoutes } from '../src/types';

// The map line of a trip is its direction's polyline with the trip's own detours (skipped stretches, spurs the polyline does not enter) and without the
// excursions to stops it does not call at. Every stop the trip calls at must lie on that line - else the map draws a dashed link (Jardim do Mar on 142 / 80 was
// 1.9 km off, the villages Maiata Baixo / Cruz Guarda / Achada of 208 up to 1 km) - and a stop it does not call at must not be driven to (Terra Chã on 139).
const file = 'public/data/schedules.json';
const FAR_M = 300;
const PRINTED_FAR_M = 120;

const via = (id: number): ViaRoutes | undefined => {
  const f = `public/data/via/${id}.json`;
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : undefined;
};
const shapeOf = (id: number | null | undefined) => (id != null && existsSync(`public/data/shapes/${id}.json`) ? (JSON.parse(readFileSync(`public/data/shapes/${id}.json`, 'utf8')) as [number, number][]) : null);
const nearestM = (line: [number, number][], p: [number, number]) => line.reduce((best, q) => Math.min(best, metres(p, q)), Infinity);

describe.skipIf(!existsSync(file))('the map line of a trip passes the stops it calls at (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));

  const lineOf = (l: Dataset['lines'][number], di: number, called: boolean[]) => {
    const d = l.directions[di];
    const shape = shapeOf(d.shapeId);
    if (!shape) return null;
    const stops = d.stops.flatMap((s, k) => (s.lat !== undefined && s.lon !== undefined ? [{ at: [s.lat, s.lon] as [number, number], calls: called[k] }] : []));
    return cutSpurs(spliceDetours(shape, skipDetoursFor(via(l.id), di, called)), stops);
  };

  it(`every called stop lies within ${FAR_M} m of the line drawn for its trip`, { timeout: 60000 }, () => {
    const bad: string[] = [];
    for (const l of data.lines) {
      l.directions.forEach((d, di) => {
        const seen = new Set<string>();
        for (const t of d.trips ?? []) {
          const called = t.times.map((x) => x !== null && x !== '');
          const key = called.map(Number).join('');
          if (seen.has(key)) continue;
          seen.add(key);
          const line = lineOf(l, di, called);
          if (!line) continue;
          d.stops.forEach((s, k) => {
            if (!called[k] || s.lat === undefined || s.lon === undefined) return;
            const m = nearestM(line, [s.lat, s.lon]);
            if (m > FAR_M) bad.push(`${l.number} ${d.from}>${d.to}: ${s.name} ${Math.round(m)} m (${key})`);
          });
        }
      });
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  // a stop printed in the PDF is a real call even where the planner pattern (SIGA dump) drives another way: the line of a trip that calls at it must pass it closely
  // (Lugar Baixo on 146: the 16:30 trip calls there, the pattern keeps to the main road). The planner stops added around it are estimates and may be looser.
  it('every printed stop a trip calls at lies close to the line drawn for its trip', { timeout: 120000 }, () => {
    const bad: string[] = [];
    for (const l of data.lines) {
      l.directions.forEach((d, di) => {
        const printed = d.printedIdx ?? d.stops.map((_, k) => k);
        const seen = new Set<string>();
        for (const t of d.trips ?? []) {
          const called = t.times.map((x) => x !== null && x !== '');
          const key = printed.map((k) => Number(called[k])).join('');
          if (seen.has(key)) continue;
          seen.add(key);
          const line = lineOf(l, di, called);
          if (!line) continue;
          for (const k of printed) {
            const s = d.stops[k];
            if (!called[k] || s.lat === undefined || s.lon === undefined) continue;
            const m = nearestM(line, [s.lat, s.lon]);
            if (m > PRINTED_FAR_M) bad.push(`${l.number} ${d.from}>${d.to}: ${s.name} ${Math.round(m)} m`);
          }
        }
      });
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('a trip of line 139 that does not call at Terra Chã does not drive up to it', () => {
    const l = data.lines.find((x) => x.number === '139')!;
    const di = l.directions.findIndex((d) => d.stops.some((s) => s.name === 'Terra Chã') && d.from.startsWith('Achadas'));
    const d = l.directions[di];
    const k = d.stops.findIndex((s) => s.name === 'Terra Chã');
    const skipping = (d.trips ?? []).filter((t) => t.times[k] === null || t.times[k] === '');
    expect(skipping.length).toBeGreaterThan(0);
    for (const t of skipping) {
      const line = lineOf(l, di, t.times.map((x) => x !== null && x !== ''))!;
      expect(nearestM(line, [d.stops[k].lat!, d.stops[k].lon!])).toBeGreaterThan(150);
    }
  });
});
