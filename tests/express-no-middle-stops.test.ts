import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor } from '../src/lib/network';

// 555: the departures noted "Exp = Expresso (Pela via rápida)" drive on the expressway: only their two ends carry a time. 129 (id 84): "E) Expresso": the Funchal terminal, then
// non-stop to Camacha Shopping (and back from the village to Funchal); the other departures call everywhere (data/express-rules.json).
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
  it('129 Camacha: E departures leave Funchal non-stop to Camacha Shopping, the others call at the stops of Boa Nova', () => {
    const c = data.lines.find((x: any) => x.id === 84);
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']).filter((t) => t.line.id === c.id);
    const names = (t: any) => (t.stops ?? t.dir.stops).filter((_: any, i: number) => t.times[i] !== null).map((s: any) => s.name);
    const e = trips.filter((t) => t.notes?.includes('E'));
    expect(e.length).toBeGreaterThan(0);
    for (const t of e) {
      const n = names(t);
      const bound = t.dirIndex === 0 ? n : [...n].reverse();
      expect(bound[0], 'first stop').toMatch(/Teleférico|Camacha Shopping/);
      expect(n.some((x: string) => /Boa Nova|Palheiro|Vale Paraíso/.test(x)), `${t.dirIndex} ${n.join(',')}`).toBe(false);
      expect(n.some((x: string) => /Camacha Shopping/.test(x))).toBe(true);
    }
    for (const t of trips.filter((t) => !t.notes?.includes('E') && t.times[0] !== null)) expect(names(t).some((x: string) => /Boa Nova/.test(x)), `dir ${t.dirIndex} notes ${t.notes} ${names(t).length}/${(t.stops ?? t.dir.stops).length}`).toBe(true);
  });
});
