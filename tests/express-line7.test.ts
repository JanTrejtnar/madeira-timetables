import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, expressSkips, servicesFor } from '../src/lib/network';
import type { Dataset } from '../src/types';

// Line 7 (Rodoeste, Funchal - Ribeira Brava) prints only departures; the note E = VIA RÁPIDA: such a bus calls at the two ends and in the town of Ribeira Brava
// (data/express-rules.json), not at the ~110 stops of the old road, and the map draws the expressway (data/via-routes.json `skip|` routes).
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('line 7 express departures (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const l7 = data.lines.find((l) => l.id === 2006)!;
  it('the direction is marked express for E and keeps only Funchal + the Ribeira Brava town stops', () => {
    for (const [di, dir] of [...l7.directions.entries()].filter(([, x]) => !x.plannerNumber)) {
      expect(dir.express?.notes, `dir ${di}`).toEqual(['E']);
      const n = dir.stops.length;
      const kept = dir.stops.filter((_, i) => !expressSkips(dir, ['E'], i, n)).length;
      expect(kept, `dir ${di}`).toBe(2);
      
      expect(expressSkips(dir, [], Math.floor(n / 2), n), 'a stopping departure keeps every stop').toBe(false);
      expect(expressSkips(dir, ['E'], Math.floor(n / 2), n), 'an express one skips the middle').toBe(true);
    }
  });
  it('an E trip of the planner calls at few stops, a stopping one at all', () => {
    const net = buildNetwork(data.lines);
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']).filter((t) => t.line.id === 2006 && t.dirIndex === 0);
    const calls = (t: (typeof trips)[number]) => t.times.filter((x) => x !== null).length;
    const e = trips.filter((t) => t.notes?.includes('E'));
    const stopping = trips.filter((t) => !t.notes?.includes('E'));
    expect(e.length).toBeGreaterThan(3);
    for (const t of e) expect(calls(t)).toBe(2);
    expect(Math.max(...stopping.map(calls))).toBeGreaterThan(50);
  });
  it('an E bus takes 35 min Funchal > Ribeira Brava (as printed by Rodoeste), a stopping one clearly longer', () => {
    const net = buildNetwork(data.lines);
    for (const dirIndex of [0, 1]) {
      const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']).filter((t) => t.line.id === 2006 && t.dirIndex === dirIndex);
      const span = (t: (typeof trips)[number]) => { const ts = t.times.filter((x): x is number => x !== null); return ts[ts.length - 1] - ts[0]; };
      const e = trips.filter((t) => t.notes?.includes('E'));
      expect(e.length, `dir ${dirIndex}`).toBeGreaterThan(0);
      for (const t of e) expect(span(t), `dir ${dirIndex}`).toBe(35);
      const stopping = trips.filter((x) => !x.notes?.includes('E')).map(span);
      expect(Math.min(...stopping), `dir ${dirIndex}`).toBeGreaterThan(35);
      expect(Math.max(...stopping), `dir ${dirIndex}`).toBeGreaterThanOrEqual(60);
    }
  });
  it('the expressway road of the skipped stretch is stored for both directions', () => {
    const via = JSON.parse(readFileSync('data/via-routes.json', 'utf8')) as { routes: Record<string, unknown> };
    const keys = Object.keys(via.routes);
    expect(keys.some((k) => /^2006\|skip\|0\|/.test(k))).toBe(true);
    expect(keys.some((k) => /^2006\|skip\|1\|/.test(k))).toBe(true);
  });
});
