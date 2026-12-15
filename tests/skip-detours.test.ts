import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { skipDetoursFor, spliceDetours } from '../src/lib/via';
import type { ViaRoute, ViaRoutes } from '../src/types';
// @ts-expect-error plain .mjs build script
import { skipPairs } from '../scripts/lib-via.mjs';

const r = (tag: number): ViaRoute => ({ a: [tag, 0], b: [tag, 1], pts: [[tag, 0], [tag, 0.5], [tag, 1]] });

describe('skipDetoursFor: a trip that skips a whole stretch drives the road between its two calls', () => {
  const routes: ViaRoutes = { 'skip|0|0|3': r(1), 'skip|1|0|3': r(2), 'skip|0|3|5': r(3), '80|c|0|2': r(9) };
  it('is used only when the trip calls at both ends and at no stop between them', () => {
    expect(skipDetoursFor(routes, 0, [true, false, false, true, false, true])).toEqual([routes['skip|0|0|3'], routes['skip|0|3|5']]);
    expect(skipDetoursFor(routes, 0, [true, false, true, true, false, true])).toEqual([routes['skip|0|3|5']]); // a call at stop 2: the stopping way
    expect(skipDetoursFor(routes, 0, [true, false, false, false, false, true])).toEqual([]); // the end of a stretch is not called
    expect(skipDetoursFor(routes, 1, [true, false, false, true])).toEqual([routes['skip|1|0|3']]); // only its own direction
    expect(skipDetoursFor(undefined, 0, [true])).toEqual([]);
  });
  it('the detour replaces the stretch of the shape between its anchors', () => {
    const shape: [number, number][] = [[1, 0], [1, 0.1], [1, 0.2], [1, 1], [1, 2]];
    expect(spliceDetours(shape, [r(1)])).toEqual([[1, 0], [1, 0.5], [1, 1], [1, 2]]);
  });
  it('skipPairs finds the stretches that some trip skips (both ends need a position)', () => {
    const at = (name: string, lat?: number) => ({ name, code: null, ...(lat !== undefined ? { lat, lon: 0 } : {}) });
    const d = { stops: [at('A', 1), at('B', 2), at('C', 3), at('D'), at('E', 5)], trips: [{ times: ['1', '2', '3', '4', '5'] }, { times: ['1', null, null, '4', '5'] }, { times: ['1', null, '3', null, '5'] }] };
    expect(skipPairs(d)).toEqual([[0, 2], [2, 4]]);
  });
});

const via = 'public/data/via/2018.json';
describe.skipIf(!existsSync(via))('line 142: the express trip from Funchal to Ribeira Brava is drawn on the expressway (run `npm run build:data` and `fetch:via-routes` first)', () => {
  it('the road between Funchal and Rª Brava keeps away from Câmara de Lobos and Estreito', () => {
    const routes: ViaRoutes = JSON.parse(readFileSync(via, 'utf8'));
    // line 142 lists the stops of the planner pattern now: Rª Brava is the sixth printed stop, not stop 5
    const l142 = JSON.parse(readFileSync('public/data/schedules.json', 'utf8')).lines.find((l: { id: number }) => l.id === 2018);
    const key = `skip|0|0|${l142.directions[0].printedIdx?.[5] ?? 5}`;
    const e = routes[key];
    expect(e, key).toBeDefined();
    const m = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 93500);
    for (const place of [[32.648027, -16.973986], [32.671286, -16.980626]] as [number, number][]) expect(Math.min(...e!.pts.map((p) => m(p, place)))).toBeGreaterThan(500);
  });
});
