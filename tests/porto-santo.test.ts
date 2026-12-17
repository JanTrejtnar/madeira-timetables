import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, resolveNodes, servicesFor } from '../src/lib/network';
import { plan } from '../src/lib/router';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';

describe.skipIf(!existsSync(file))('Porto Santo (lines 991-995, CAM)', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const line = (n: string) => ds.lines.find((l) => l.number === n)!;
  const net = buildNetwork(ds.lines);
  const trips = servicesFor(net, ds.lines, { y: 2026, m: 10, d: 23 } as never, true, ['Porto Santo']);
  const direct = (a: string, b: string) => plan(net, trips, resolveNodes(net, a), resolveNodes(net, b), 7 * 60).direct;

  it('all five lines exist with departures and stops on the island', () => {
    for (const n of ['991', '992', '993', '994', '995']) {
      const l = line(n);
      expect(l, n).toBeDefined();
      for (const d of l.directions) {
        expect(Object.values(d.departures).some((v) => v?.length), `${n} ${d.from}`).toBe(true);
        expect(d.stops.length, `${n} ${d.from} stops`).toBeGreaterThanOrEqual(n === '995' ? 2 : 3); // 995 Centro – Porto de Abrigo: the Dec 2026 planner pattern has just the two terminals
        for (const s of d.stops) {
          expect(s.lat! > 33.0 && s.lat! < 33.15 && s.lon! > -16.45 && s.lon! < -16.25, `${n} ${s.name}`).toBe(true);
        }
      }
    }
  });
  it('line 994 has a road route per direction, passing the Calheta terminus', () => {
    for (const d of line('994').directions) expect(d.shapeId).not.toBeNull();
    expect(line('994').directions.some((d) => d.stops.at(-1)!.name === 'Calheta (Porto Santo)')).toBe(true);
  });
  it('the Porto Santo Calheta does not clash with the Calheta of Madeira', () => {
    const ps = net.nodes.filter((n) => n.muni === 'Porto Santo');
    const names = new Set(ps.map((n) => n.name));
    expect(names.has('Calheta (Porto Santo)')).toBe(true);
    expect(resolveNodes(net, 'Calheta (Porto Santo)').size).toBe(1);
  });
  it('plans Vila Baleira -> Aeroporto directly: the "a" trips (Termino Aeroporto, 07:15 and 18:10 from Calheta) run on to the airport', () => {
    const d994 = line('994').directions.find((d) => d.to === 'AEROPORTO')!;
    expect(d994.stops.at(-1)!.name).toBe('Aeroporto do Porto Santo');
    expect(d994.departures.weekday_school!.map((x) => x.t)).toEqual(['07:15', '18:10']);
    const morning = plan(net, trips, resolveNodes(net, 'Vila Baleira'), resolveNodes(net, 'Aeroporto do Porto Santo'), 7 * 60).direct;
    const evening = plan(net, trips, resolveNodes(net, 'Vila Baleira'), resolveNodes(net, 'Aeroporto do Porto Santo'), 18 * 60).direct;
    for (const found of [morning, evening]) {
      expect(found.length).toBeGreaterThan(0);
      expect(found[0].legs.every((leg) => leg.trip.line.number === '994')).toBe(true);
    }
    expect(morning[0].depart).toBeGreaterThanOrEqual(7 * 60 + 15);
    expect(morning[0].depart).toBeLessThan(8 * 60);
    expect(evening[0].depart).toBeGreaterThanOrEqual(18 * 60 + 10);
    expect(evening[0].depart).toBeLessThan(19 * 60);
  });
  it('plans Vila Baleira -> Calheta (Porto Santo) and the airport -> Calheta directly on line 994', () => {
    for (const [a, b] of [['Vila Baleira', 'Calheta (Porto Santo)'], ['Calheta (Porto Santo)', 'Vila Baleira'], ['Aeroporto do Porto Santo', 'Calheta (Porto Santo)']]) {
      const d = direct(a, b);
      expect(d.length, `${a} > ${b}`).toBeGreaterThan(0);
      expect(d[0].legs.every((leg) => leg.trip.line.number === '994')).toBe(true);
    }
  });
  it('trips noted "a" / "e" run their own planner route: 991 loops via the school, 992 via Sítio Pé do Pico, 993 ends at R da Ponta', () => {
    const times = (d: { departures: Record<string, { t: string }[] | undefined> }) => Object.values(d.departures).flatMap((v) => (v ?? []).map((x) => x.t)).sort();
    const noted = (n: string) => line(n).directions.filter((d) => d.variant);
    const school = (d: { stops: { name: string }[] }) => d.stops.some((s) => s.name === 'Escola');
    // 993: Centro -> R da Ponta (13:15 16:55 17:50 18:35) and back from R da Ponta (07:30 14:50), 29 - 31 stops via the school
    const [out993, back993] = noted('993');
    expect([out993.from, out993.to, times(out993)]).toEqual(['Centro', 'R da Ponta', ['13:15', '16:55', '17:50', '18:35']]);
    expect([back993.from, back993.to, times(back993)]).toEqual(['R da Ponta', 'Centro', ['07:30', '14:50']]);
    expect(school(out993) && school(back993) && out993.stops.length > 25 && back993.stops.length > 25).toBe(true);
    for (const d of line('993').directions.filter((x) => !x.variant)) expect(times(d)).not.toEqual(expect.arrayContaining(['13:15']));
    expect(line('993').directions.filter((d) => !d.variant).every((d) => !school(d))).toBe(true);
    // 991: two loops that start at the centre
    const loops = noted('991');
    expect(loops.length).toBe(2);
    expect(loops.map(times).sort()).toEqual([['07:50', '15:00'], ['13:15', '16:55', '17:50', '18:35']]);
    expect(loops.every((d) => d.stops[0].name === d.stops.at(-1)!.name)).toBe(true);
    // 992: the "e" trips go to Porto dos Frades and come back from there; the regular direction keeps only its own trips
    const [out992, back992] = noted('992');
    expect([out992.to, times(out992)]).toEqual(['Porto dos Frades', ['13:40', '17:15', '18:15', '18:55']]);
    expect([back992.from, times(back992)]).toEqual(['Porto dos Frades', ['07:30', '14:35']]);
    const regular = line('992').directions.filter((d) => !d.variant);
    expect(regular.flatMap(times)).not.toContain('13:40');
    // the planner finds the school stop only on the "a" trips
    expect(direct('Vila Baleira', 'Pavilhão Multiusos').some((r) => r.legs.some((leg) => leg.trip.line.number === '993' || leg.trip.line.number === '991'))).toBe(true);
  });
});
