import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest, tripStops } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import { board, isChangeDeparture } from '../src/lib/departures';
import { departuresFrom } from '../src/lib/nearby';
import { fromWire, toWire } from '../src/lib/searchWire';
import { norm } from '../shared/geo.mjs';
import type { Dataset } from '../src/types';

// A printed column that is two buses ("7+142 - Rª Brava + Ponta Pargo, transb. Rª Brava", data/connections.json) is a journey with a change, not a direct line:
// a traveller waiting for the 142 in Funchal at 09:00 would never see it.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('trips that are two buses (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const rules = JSON.parse(readFileSync('data/connections.json', 'utf8')) as { changes: { line: number; dir: number; depart: string; days: string[] }[] };
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  const city = suggest(net, data.lines, 'funchal').find((s) => s.group)!;
  const find = (q: string) => {
    const all = suggest(net, data.lines, q);
    return all.find((s) => s.group) ?? all[0];
  };
  const search = (to: string, at: number, directOnly = false) => {
    const g = find(to);
    return runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: to, key: g.key }, at, directOnly)!;
  };
  const label = (it: ReturnType<typeof search>['plan']['direct'][number]) => it.legs.map((l) => `${l.trip.line.number}@${l.depart}`).join('>');

  it('every rule of data/connections.json marks its trips: a change, a note, a feeder stop that is the hub; no trip keeps the guessed generic "TR"', () => {
    let marked = 0;
    for (const l of data.lines) {
      expect(l.notes?.TR, `${l.number}: generic TR legend`).toBeUndefined();
      for (const d of l.directions) {
        for (const t of d.trips ?? []) {
          expect(t.notes ?? []).not.toContain('TR');
          if (!t.change) continue;
          marked++;
          const c = t.change;
          expect(t.notes).toContain(`T${c.feeder}`);
          expect(l.notes?.[`T${c.feeder}`]).toBeTruthy();
          expect(c.head).toBeLessThan(c.tail);
          expect(t.times[c.head] && t.times[c.tail]).toBeTruthy();
          expect(norm(d.stops[c.head].name)).toBe(norm(d.stops[c.tail].name)); // arrival and departure row of one hub
          expect(t.times.slice(1, c.head).every((x) => x === null || x <= t.times[c.head]!)).toBe(true);
          const feeder = data.lines.find((x) => x.id === c.feederLine)!;
          expect(feeder.number).toBe(c.feeder);
          expect(feeder.directions[c.feederDir].stops[c.feederTo]).toBeTruthy();
        }
      }
    }
    expect(marked).toBeGreaterThanOrEqual(rules.changes.length);
  });

  it('Funchal -> Ponta do Pargo: 09:00 / 15:30 / 18:20 are a change in Ribeira Brava (7 / 7 / 139 + 142), not a direct 142', () => {
    const r = search('Ponta do Pargo', 6 * 60);
    const direct = r.plan.direct.filter((it) => it.legs[0].trip.line.number === '142').map((it) => it.legs[0].depart);
    for (const bad of [9 * 60, 15 * 60 + 30, 18 * 60 + 20]) expect(direct, 'no 142 leaves Funchal at that time').not.toContain(bad);
    expect(direct).toEqual(expect.arrayContaining([8 * 60 + 5, 12 * 60, 15 * 60 + 5, 17 * 60 + 40]));
    const two = new Map(r.plan.transfers.filter((it) => it.legs.length === 2).map((it) => [it.legs[0].depart, it]));
    for (const [at, feeder] of [[9 * 60, '7'], [15 * 60 + 30, '7'], [18 * 60 + 20, '139']] as const) {
      const it = two.get(at);
      expect(it, `Funchal ${at} is a transfer`).toBeTruthy();
      const [a, b] = it!.legs;
      expect([a.trip.line.number, b.trip.line.number]).toEqual([feeder, '142']);
      expect(tripStops(a.trip)[a.toPos].name).toBe(tripStops(b.trip)[b.fromPos].name); // the same stop, changed on the spot
      expect(b.depart).toBeGreaterThanOrEqual(a.arrive);
      expect(a.trip.dir).toBe(a.trip.line.directions[a.trip.dirIndex]);
    }
    // "direct only" does not offer them
    const dOnly = search('Ponta do Pargo', 6 * 60, true);
    expect(dOnly.plan.direct.every((it) => it.legs.length === 1)).toBe(true);
    expect(dOnly.plan.transfers).toEqual([]);
  }, 60_000);

  it('Funchal -> Paúl do Mar 16:30 is 146 + 115 and Funchal -> Carvalhal 18:20 is 139 + 146 (Rodoeste sheets)', () => {
    const pm = search('Paúl do Mar', 15 * 60);
    expect(pm.plan.direct.filter((it) => it.legs[0].depart === 16 * 60 + 30 && it.legs[0].trip.line.number === '115')).toEqual([]);
    expect([...pm.plan.direct, ...pm.plan.transfers].map(label)).toEqual(expect.arrayContaining([expect.stringMatching(/^146@990>115@/)]));
    const cv = search('Carvalhal', 17 * 60);
    expect([...cv.plan.direct, ...cv.plan.transfers].map(label)).toEqual(expect.arrayContaining([expect.stringMatching(/^139@1100>146@/)]));
  }, 60_000);

  it('survives the Web Worker boundary: the legs of a split trip still point at the page\'s own lines and directions', () => {
    const r = search('Ponta do Pargo', 6 * 60);
    const lines = new Map(data.lines.map((l) => [l.id, l]));
    const back = fromWire(structuredClone(toWire(r)), lines);
    for (const it of [...back.plan.direct, ...back.plan.transfers]) {
      for (const l of it.legs) {
        expect(l.trip.line).toBe(lines.get(l.trip.line.id));
        expect(l.trip.dir).toBe(l.trip.line.directions[l.trip.dirIndex]);
        expect(l.trip.nodes.length).toBe(l.trip.times.length);
      }
    }
    expect(back.plan.transfers.map(label)).toEqual(r.plan.transfers.map(label));
  });

  it('departure boards of the terminal do not list the first bus as a departure of the 142 (the next one after 08:30 is 12:00, not 09:00)', () => {
    const l142 = data.lines.find((l) => l.id === 2018)!;
    const at = (minutes: number) => ({ now: { y: 2026, m: 12, d: 14, minutes }, school: true, municipalities: ['Funchal'] as const });
    const funchal = net.nodes.find((n) => norm(n.name) === 'funchal')!;
    const next142 = (minutes: number) =>
      departuresFrom(net, data.lines, { nodeId: funchal.id, key: funchal.key }, at(minutes), 400).find((x) => x.line.id === 2018 && x.dirIndex === 0)?.next.t;
    expect(next142(8 * 60 + 30)).toBe('12:00');
    expect(next142(15 * 60 + 10)).toBe('17:40');
    for (const row of board([l142], at(5 * 60), undefined, 12)) for (const u of row.next) expect(isChangeDeparture(u.notes), `${row.line.number} ${u.t}`).toBe(false);
  });
});
