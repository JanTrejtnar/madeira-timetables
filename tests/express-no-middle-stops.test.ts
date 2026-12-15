import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor } from '../src/lib/network';

// 555: the departures noted "Exp = Expresso (Pela via rápida)" drive on the expressway: only their two ends carry a time.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('express departures of 555 (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const l = data.lines.find((x: any) => x.number === '555');
  it('Exp trips call only at their first and last stop, the others call at all', () => {
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']).filter((t) => t.line.id === l.id);
    const exp = trips.filter((t) => t.notes?.includes('Exp'));
    const other = trips.filter((t) => !t.notes?.includes('Exp'));
    expect(exp.length).toBeGreaterThan(0);
    for (const t of exp) expect(t.times.filter((x) => x !== null).length).toBe(2);
    for (const t of other) expect(t.times.filter((x) => x !== null).length).toBeGreaterThan(10);
  });
});
