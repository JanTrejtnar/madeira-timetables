import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { decodePolyline, fit, passStops, simplify } from '../scripts/fetch-siga-shapes.mjs';
import { metresToSegment } from '../shared/geo.mjs';
import type { Dataset } from '../src/types';

const m = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));

describe('SIGA pattern geometry (fetch:siga-shapes)', () => {
  it('decodes a Google encoded polyline (precision 5)', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  });
  it('simplifies to the given tolerance and keeps the ends', () => {
    const line: [number, number][] = [[32.7, -17], [32.7001, -17.0005], [32.7, -17.001], [32.7, -17.002]];
    const s = simplify(line, 20);
    expect(s[0]).toEqual(line[0]);
    expect(s.at(-1)).toEqual(line.at(-1));
    expect(s.length).toBeLessThan(line.length);
  });

  // a straight road along the latitude: stops A..D every ~1 km, the pattern starts 800 m before A and runs 500 m past D
  const lon = (km: number) => -17 + km / (111.32 * Math.cos((32.7 * Math.PI) / 180));
  const road: [number, number][] = [-0.8, 0, 1, 2, 3, 3.5].map((k) => [32.7, +lon(k).toFixed(5)]);
  const stop = (i: number, km: number, prec = 'exact') => ({ p: [32.7, +lon(km).toFixed(5)] as [number, number], i, prec });
  const pts = [stop(0, 0), stop(1, 1), stop(2, 2), stop(3, 3)];
  it('cuts the pattern to the part between the first and the last stop', () => {
    const r = fit(road, { printedIdx: [0, 3] }, pts);
    expect(r.reason).toBeUndefined();
    expect(m(r.line[0], pts[0].p)).toBeLessThan(15);
    expect(m(r.line.at(-1), pts[3].p)).toBeLessThan(15);
  });
  it('rejects a pattern that misses a printed stop, runs the other way or is much longer', () => {
    const off = [...pts.slice(0, 2), { ...stop(2, 2), p: [32.71, pts[2].p[1]] as [number, number] }, pts[3]];
    expect(fit(road, { printedIdx: [0, 2, 3] }, off).reason).toBe('printed');
    expect(fit([...road].reverse(), { printedIdx: [0, 3] }, pts).reason).toBe('end');
    const loop: [number, number][] = [...road, [32.72, lon(3)], [32.72, lon(0)], [32.7, lon(0)]];
    expect(fit(loop, { printedIdx: [0, 3] }, pts).line).toBeDefined();
    const far: [number, number][] = [[32.7, lon(0)], [32.9, lon(1)], [32.9, lon(2)], [32.7, lon(3)]];
    expect(fit(far, { printedIdx: [0, 3] }, pts).reason).toBeDefined();
  });
  it('passStops needs the stops in the order of the line', () => {
    expect(passStops(road, pts)).toEqual([]);
    expect(passStops(road, [pts[3], pts[0]]).length).toBe(1);
  });
});

const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('directions with a SIGA planner shape (run `npm run build:data` first)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const dirs = data.lines.flatMap((l) => l.directions.map((d, i) => ({ l, d, i }))).filter((x) => x.d.shapeSource === 'siga-otp');
  it('exist, carry the pattern code and run from the first to the last stop', () => {
    expect(dirs.length).toBeGreaterThan(50);
    for (const { l, d, i } of dirs) {
      expect(d.sigaPattern, `${l.number}#${i}`).toBeTruthy();
      const s: [number, number][] = JSON.parse(readFileSync(`public/data/shapes/${d.shapeId}.json`, 'utf8'));
      const placed = d.stops.filter((x) => x.lat !== undefined);
      expect(m(s[0], [placed[0].lat!, placed[0].lon!]), `${l.number}#${i} start`).toBeLessThan(60);
      expect(m(s.at(-1)!, [placed.at(-1)!.lat!, placed.at(-1)!.lon!]), `${l.number}#${i} end`).toBeLessThan(60);
    }
  });
  it('every printed stop lies within 120 m of the shape (200 m for the stops of a planner pattern: Aeroporto stands 150 m off the expressway)', () => {
    for (const { l, d, i } of dirs) {
      const s: [number, number][] = JSON.parse(readFileSync(`public/data/shapes/${d.shapeId}.json`, 'utf8'));
      const idx = d.printedIdx ?? d.stops.map((_, k) => k).filter((k) => d.stops[k].locationPrecision === 'exact');
      for (const k of idx) {
        const st = d.stops[k];
        if (st.lat === undefined) continue;
        const near = Math.min(...s.slice(1).map((p, n) => metresToSegment([st.lat!, st.lon!], s[n], p)));
        expect(near, `${l.number}#${i} ${st.name}`).toBeLessThan(d.plannerNumber || l.family === 'planner' ? 201 : 121);
      }
    }
  });
});
