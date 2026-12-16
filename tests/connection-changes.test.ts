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
          if (c.self) {
            // SIGA note T: the trip is the first bus, printed to the hub (a printed time, the stop is not the last), the legend says so
            const sk = t.notes!.find((k) => /^S\d+(-\d+)?$/.test(k))!;
            expect(sk, `${l.number} ${t.times.find(Boolean)}`).toBeTruthy();
            expect(l.notes?.[sk]).toBeTruthy();
            expect(c.head).toBe(c.tail);
            expect(t.times[c.head]).toBeTruthy();
            expect(c.head).toBeLessThan(d.stops.length - 1);
            expect(t.notes).not.toContain('T');
            continue;
          }
          const key = t.notes!.find((k) => /^T\d+[a-z]?$/.test(k))!;
          expect(key).toMatch(new RegExp(`^T${c.feeder}`));
          expect(l.notes?.[key]).toBeTruthy();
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

  // page 2 of the SIGA table of line 139 is a connection table: the header row of each column names the line that runs it
  describe('line 139: columns that are other lines (data/connections.json covered / cut / marks)', () => {
    const l139 = data.lines.find((l) => l.id === 2017)!;
    const sat = servicesFor(net, data.lines, { y: 2026, m: 12, d: 12 }, true, ['Funchal']);
    const via = (day: typeof trips, to: string, at: number) => {
      const g = find(to);
      return runSearch(net, day, { text: 'Funchal', key: city.key }, { text: to, key: g.key }, at, false)!;
    };
    const first = (t: { times: (string | null)[] }) => t.times.find(Boolean);

    it('the columns of lines 6 / 7 are `covered`: kept in the table of line 139, never a departure of it', () => {
      const dir = l139.directions[2];
      for (const [depart, day] of [['07:35', 'weekday'], ['13:30', 'weekday'], ['14:10', 'weekday']] as const) {
        const t = dir.trips!.find((x) => first(x) === depart && x.days.includes(day))!;
        expect(t.covered, depart).toBe(true);
        expect(isChangeDeparture(t.notes), depart).toBe(true);
      }
      const t1820 = dir.trips!.find((x) => first(x) === '18:20')!;
      expect(t1820.covered).toBeUndefined(); // the one real 139 bus
      const t0735 = dir.trips!.find((x) => first(x) === '07:35')!;
      expect(t0735.rowNotes).toMatchObject({ 14: 'a)', 22: 'c)' }); // São Vicente: change to 150 / 250; Achadas da Cruz: Sundays end at 11:30
      for (const k of 'abcdef') expect(l139.notes[k], k).toBeTruthy();
    });

    it('Funchal -> Achadas da Cruz: 07:35 is 6 + 250 (a change), only the 18:20 is a direct 139', () => {
      const r = via(trips, 'Achadas da Cruz', 6 * 60);
      const d139 = r.plan.direct.filter((it) => it.legs[0].trip.line.number === '139').map((it) => it.legs[0].depart);
      expect(d139).toContain(18 * 60 + 20);
      for (const bad of [7 * 60 + 35, 13 * 60 + 30, 14 * 60 + 10, 19 * 60 + 5]) expect(d139).not.toContain(bad);
      // the 07:35 bus of line 6 + 250 (or, since the express 7 takes 35 min, 7 + 6 + 250 that leaves later for the same arrival: the planner keeps the better one)
      const six = r.plan.transfers.find((it) => it.legs.map((l) => l.trip.line.number).join('+').endsWith('6+250') && it.legs[0].depart >= 7 * 60 + 35 && it.legs[0].depart < 9 * 60);
      expect(six).toBeTruthy();
    });

    it('weekday 19:05: line 6 to São Vicente (20:00) and the 139 that leaves at the same minute is one journey (no waiting time), not two separate buses', () => {
      const r = via(trips, 'Porto Moniz', 19 * 60);
      const two = r.plan.transfers.find((it) => it.legs.map((l) => l.trip.line.number).join('+') === '6+139' && it.legs[0].depart === 19 * 60 + 5);
      expect(two, '19:05 Funchal').toBeTruthy();
      expect(two!.legs[0].arrive).toBe(20 * 60);
      expect(two!.legs[1].depart).toBe(20 * 60);
      expect(two!.legs[1].arrive).toBe(20 * 60 + 45);
    });

    it('a change onto another bus of the same line is offered when it is not the bus one stayed on: Funchal -> Falca at 07:35 (6 to São Vicente, the local 6 at 10:50)', () => {
      const falca = suggest(net, data.lines, 'falca')[0];
      const r = runSearch(net, servicesFor(net, data.lines, { y: 2026, m: 10, d: 23 }, true, ['Funchal']), { text: 'Funchal', key: city.key }, { text: 'Falca', key: falca.key }, 5 * 60, false)!;
      const six = r.plan.transfers.find((it) => it.legs.length >= 2 && it.legs.at(-1)!.trip.line.number === '6' && it.legs.at(-1)!.depart === 10 * 60 + 50 && it.legs[0].depart >= 7 * 60 + 35 && it.legs[0].depart < 9 * 60);
      expect(six, 'a bus to São Vicente + the local 6 at 10:50').toBeTruthy();
    });

    it('Saturday 17:35: line 6 to Ribeira Brava and a change there to 139 (139 / 352), the sheet says so (b)', () => {
      const r = via(sat, 'Achadas da Cruz', 17 * 60);
      expect(r.plan.direct.filter((it) => it.legs[0].trip.line.number === '139' && it.legs[0].depart === 17 * 60 + 35)).toEqual([]);
      const two = r.plan.transfers.find((it) => it.legs.map((l) => l.trip.line.number).join('+') === '6+139' && it.legs[0].depart === 17 * 60 + 35);
      expect(two, 'the printed column 17:35 -> Rª Brava 18:25 -> 139 / 352 at 19:00').toBeTruthy();
      expect(tripStops(two!.legs[0].trip)[two!.legs[0].toPos].name).toMatch(/Rª Brava|Ribeira Brava/);
      expect(two!.legs[1].depart).toBe(19 * 60);
    });

    it('Achadas da Cruz -> Funchal: no "direct 139" at 06:00 (ends in Ribeira Brava, the 7 goes on) or 06:20 (250 + 6)', () => {
      const g = find('Achadas da Cruz');
      const r = runSearch(net, trips, { text: 'Achadas da Cruz', key: g.key }, { text: 'Funchal', key: city.key }, 5 * 60, false)!;
      const d139 = r.plan.direct.filter((it) => it.legs[0].trip.line.number === '139');
      expect(d139.map((it) => it.legs[0].depart)).not.toContain(6 * 60);
      expect(d139.map((it) => it.legs[0].depart)).not.toContain(6 * 60 + 20);
      const cut = l139.directions[3].trips!.find((x) => first(x) === '06:00')!;
      expect(cut.times.filter(Boolean).at(-1)).toBe('07:00');
    });
  });

  describe('lines 96 / 137: SIGA note T = the printed bus goes to the hub, a change there (data/connections.json self)', () => {
    const l96 = data.lines.find((l) => l.id === 2010)!;
    const l137 = data.lines.find((l) => l.id === 2016)!;
    it('every trip of 96 that had the note T is a self change at Estreito (not at the last stop); the plain T is gone from 96', () => {
      const t = l96.directions[0].trips!.find((x) => x.times[0] === '09:45')!;
      expect(t.change).toMatchObject({ self: true, head: expect.any(Number) });
      expect(l96.directions[0].stops[t.change!.head].name).toMatch(/Estreito/);
      expect(t.times[t.change!.head]).toBe('10:25');
      expect(l96.notes.T).toBeUndefined();
      for (const d of l96.directions) for (const x of d.trips ?? []) expect(x.notes ?? []).not.toContain('T');
      expect(l137.directions[1].trips!.find((x) => x.times[0] === '08:00' && x.days.includes('weekday'))!.change?.self).toBe(true);
    });

    it('Funchal -> Jardim da Serra: 09:45 is a change at Estreito (96 + 96, the second departure estimated), 09:00 and 10:45 stay direct; "direct only" has no 09:45', () => {
      const group = suggest(net, data.lines, 'jardim da serra').find((s) => s.group)!;
      const go = (directOnly: boolean) => runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Jardim da Serra', key: group.key }, 8 * 60 + 30, directOnly)!;
      const r = go(false);
      const dep = (its: typeof r.plan.direct) => its.map((it) => it.legs[0].depart);
      expect(dep(r.plan.direct)).not.toContain(9 * 60 + 45);
      expect(dep(r.plan.direct)).toEqual(expect.arrayContaining([9 * 60, 10 * 60 + 45]));
      const two = r.plan.transfers.find((it) => it.legs[0].depart === 9 * 60 + 45);
      expect(two, 'the 09:45 as a change').toBeTruthy();
      expect(two!.legs).toHaveLength(2);
      expect(two!.legs[0].trip.line.number).toBe('96');
      expect(tripStops(two!.legs[0].trip)[two!.legs[0].toPos].name).toMatch(/Estreito/);
      expect(two!.legs[0].arrive).toBe(10 * 60 + 25);
      expect(two!.legs[1].departEstimated).toBe(true); // the second bus's departure is not printed
      expect(dep(go(true).plan.direct)).not.toContain(9 * 60 + 45);
    });

    it('the bus to the hub itself is still a direct bus: Funchal -> Estreito de Câmara de Lobos lists the 09:45 as printed; the terminal board of 96 keeps its departure', () => {
      const est = suggest(net, data.lines, 'estreito de câmara de lobos').find((s) => s.group) ?? suggest(net, data.lines, 'estreito de câmara de lobos')[0];
      const r = runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Estreito de Câmara de Lobos', key: est.key }, 9 * 60 + 30, false)!;
      const hit = r.plan.direct.find((it) => it.legs[0].trip.line.number === '96' && it.legs[0].depart === 9 * 60 + 45);
      expect(hit, '96 09:45 to Estreito').toBeTruthy();
      expect(hit!.legs).toHaveLength(1);
      const at = { now: { y: 2026, m: 12, d: 14, minutes: 9 * 60 + 30 }, school: true, municipalities: ['Funchal'] as const };
      const next = board([l96], at, undefined, 12).flatMap((row) => row.next.map((u) => u.t));
      expect(next).toContain('09:45');
    });
    it('the sheet names another line first ("142 + 96", "7 + 27 + 96", "3 + 96", "27 + 137"): the first bus is that line, the second is 96 / 137 (rules self + feeder)', () => {
      const t = (l: typeof l96, dir: number, depart: string, day: string) => l.directions[dir].trips!.find((x) => x.times[0] === depart && x.days.includes(day as never))!;
      expect(t(l96, 1, '08:05', 'saturday').change).toMatchObject({ self: true, feeder: '142', feederLine: 2018 });
      expect(t(l96, 1, '08:05', 'sunday').change).toMatchObject({ self: true, feeder: '142' });
      expect(t(l96, 1, '08:05', 'weekday').change).toMatchObject({ self: true, feeder: '142' }); // the Rodoeste sheet of Corrida prints "T - 08:05" on weekdays too
      expect(t(l96, 0, '21:15', 'weekday').change).toMatchObject({ self: true, feeder: '7', feederLine: 2006 });
      expect(t(l96, 3, '17:30', 'weekday').change).toMatchObject({ self: true, feeder: '3', feederLine: 2001 });
      expect(t(l137, 1, '08:00', 'weekday').change).toMatchObject({ self: true, feeder: '27', feederLine: 2008 });
      expect(t(l137, 1, '08:00', 'saturday').change).toMatchObject({ self: true, feeder: '27' });
      // the plain 96 09:45 and 137 19:15 keep their own line as the first bus
      expect(t(l96, 0, '09:45', 'weekday').change).toMatchObject({ self: true, feeder: '96' });
    });

    it('Funchal -> Jardim da Serra 21:15: bus 7 to Estreito, then 96 (departure estimated); "direct only" does not offer it; the ride to Estreito is bus 7, not 96', () => {
      const group = suggest(net, data.lines, 'jardim da serra').find((s) => s.group)!;
      const r = runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Jardim da Serra', key: group.key }, 21 * 60, false)!;
      const two = [...r.plan.transfers, ...r.plan.direct].find((it) => it.legs[0].depart === 21 * 60 + 15);
      expect(two, '21:15').toBeTruthy();
      expect(two!.legs.map((l) => l.trip.line.number)).toEqual(['7', '96']);
      expect(two!.legs[1].departEstimated).toBe(true);
      expect(r.plan.direct.some((it) => it.legs[0].depart === 21 * 60 + 15)).toBe(false);
      const est = suggest(net, data.lines, 'estreito de câmara de lobos').find((s) => s.group) ?? suggest(net, data.lines, 'estreito de câmara de lobos')[0];
      const toHub = runSearch(net, trips, { text: 'Funchal', key: city.key }, { text: 'Estreito de Câmara de Lobos', key: est.key }, 21 * 60, false)!;
      const hit = toHub.plan.direct.find((it) => it.legs[0].depart === 21 * 60 + 15);
      expect(hit?.legs.map((l) => l.trip.line.number)).toEqual(['7']);
    });
  });
});
