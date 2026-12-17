import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, resolveNodes, servicesFor } from '../src/lib/network';
import { plan } from '../src/lib/router';
import type { Dataset, Direction } from '../src/types';

const file = 'public/data/schedules.json';
const times = (d: Direction, day: 'weekday' | 'weekday_school' | 'weekday_holiday' | 'saturday' | 'sunday') => (d.departures[day] ?? []).map((x) => x.t);

/** Lines 503 and 604 print a note ("De/Até Camacha", "Via Ribeiro Serrão", "Via Bairro Nogueira"): such a trip runs another planner pattern than the main one. */
describe.skipIf(!existsSync(file))('503 and 604: trips with a route note have their own direction', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const line = (n: string) => ds.lines.find((l) => l.number === n)!;
  const byVariant = (n: string, v: string | null, from: RegExp, to: RegExp) =>
    line(n).directions.find((d) => (d.variant ?? null) === v && from.test(d.from) && to.test(d.to))!;
  const net = buildNetwork(ds.lines);
  const trips = servicesFor(net, ds.lines, { y: 2026, m: 10, d: 23 } as never, true, ['Funchal']);
  const direct = (a: string, b: string, at: number) => plan(net, trips, resolveNodes(net, a), resolveNodes(net, b), at).direct;
  const noted = (d: Direction) => Object.values(d.departures).flat().filter((x) => x?.notes?.length);

  it('503: the main directions keep only the plain trips, the noted ones moved to their own directions', () => {
    const main0 = byVariant('503', null, /funchal/i, /fonte/i);
    const main1 = byVariant('503', null, /fonte/i, /funchal/i);
    expect(times(main0, 'weekday_school')).toEqual(['12:30', '15:30']);
    expect(times(main1, 'weekday_school')).toEqual(['07:20', '13:45']);
    expect(noted(main0)).toHaveLength(0);
    expect(noted(main1)).toHaveLength(0);
  });
  it('503: "De/Até Camacha" trips run from / to Camacha, not to Fonte Almocreves', () => {
    const toCamacha = byVariant('503', 'De/Até Camacha', /funchal/i, /camacha/i);
    expect(times(toCamacha, 'weekday_school')).toEqual(['09:45']);
    expect(toCamacha.stops.at(-1)!.name).toBe('Camacha Shopping');
    const viaNogueira = byVariant('503', 'De/Até Camacha, Via Bairro Nogueira', /funchal/i, /camacha/i);
    expect(times(viaNogueira, 'weekday_school')).toEqual(['16:30']);
    expect(viaNogueira.stops.at(-1)!.name).toBe('Camacha Shopping');
    const fromCamacha = byVariant('503', 'De/Até Camacha', /camacha/i, /funchal/i);
    expect(times(fromCamacha, 'weekday_school')).toEqual(['10:30']);
    expect(fromCamacha.stops[0].name).toMatch(/CZ da Padaria|Camacha Shopping/); // the Dec 2026 planner pattern starts at Camacha Shopping
    const fromCamachaN = byVariant('503', 'De/Até Camacha, Via Bairro Nogueira', /camacha/i, /funchal/i);
    expect(times(fromCamachaN, 'weekday_school')).toEqual(['17:15']);
  });
  it('503: "Via Ribeiro Serrão" and "Via Bairro Nogueira" trips have their own stop lists', () => {
    const ribeiro = byVariant('503', 'Via Ribeiro Serrão', /funchal/i, /fonte/i);
    expect(times(ribeiro, 'saturday')).toEqual(['12:30']);
    expect(times(ribeiro, 'sunday')).toEqual(['18:30']);
    const nogueira = byVariant('503', 'Via Bairro Nogueira', /funchal/i, /fonte/i);
    expect(times(nogueira, 'weekday_school')).toEqual(['18:30']);
    const back = byVariant('503', 'Via Ribeiro Serrão', /fonte/i, /funchal/i);
    expect(times(back, 'weekday_school')).toEqual(['08:45']);
    const main = byVariant('503', null, /funchal/i, /fonte/i);
    for (const d of [ribeiro, nogueira]) {
      expect(d.stops.length).toBeGreaterThan(main.stops.length - 5);
      expect(d.stops.at(-1)!.name).toBe('Fonte Almocreves');
      expect(d.stops.map((s) => s.code).join()).not.toBe(main.stops.map((s) => s.code).join());
    }
  });
  it('503: every trip survived the split (counts per day unchanged)', () => {
    const all = (days: 'weekday_school' | 'weekday_holiday' | 'saturday' | 'sunday') => line('503').directions.reduce((n, d) => n + (d.departures[days]?.length ?? 0), 0);
    expect(all('weekday_school')).toBe(10);
    expect(all('weekday_holiday')).toBe(10);
    expect(all('saturday')).toBe(4);
    expect(all('sunday')).toBe(3);
  });
  it('503: Funchal > Fonte Almocreves at 09:00 does not offer the 09:45 bus (it ends in Camacha), the next one is 12:30', () => {
    const d = direct('Fonte Almocreves', 'Funchal', 8 * 60);
    expect(d.length).toBeGreaterThan(0);
    const from = direct('Funchal', 'Fonte Almocreves', 9 * 60);
    expect(from.length).toBeGreaterThan(0);
    expect(from[0].depart).toBeGreaterThanOrEqual(12 * 60 + 30);
  });
  it('503: Funchal > Camacha Shopping at 09:00 takes the 09:45 bus of 503', () => {
    const d = direct('Funchal', 'Camacha Shopping', 9 * 60).filter((x) => x.legs.length === 1 && x.legs[0].trip.line.number === '503');
    expect(d.length).toBeGreaterThan(0);
    expect(d[0].depart).toBeGreaterThanOrEqual(9 * 60 + 45);
    expect(d[0].depart).toBeLessThan(10 * 60);
  });
  it('604: "Via Ribeiro Serrão" trips have their own directions with their own stops', () => {
    const out = byVariant('604', 'Via Ribeiro Serrão', /camacha/i, /santa cruz/i);
    const back = byVariant('604', 'Via Ribeiro Serrão', /santa cruz/i, /camacha/i);
    expect(times(out, 'weekday_school')).toEqual(['08:15', '12:15', '17:30']);
    expect(times(out, 'weekday_holiday')).toEqual(['08:15', '13:00', '17:30']);
    expect(times(back, 'weekday_school')).toEqual(['11:15', '18:50']);
    expect(times(back, 'weekday_holiday')).toEqual(['11:15', '18:15']);
    const main = byVariant('604', null, /camacha/i, /santa cruz/i);
    expect(out.stops.length).toBeGreaterThan(main.stops.length);
    expect(noted(main)).toHaveLength(0);
    expect(noted(byVariant('604', null, /santa cruz/i, /camacha/i))).toHaveLength(0);
  });
  it('604: no trip was lost in the split', () => {
    const all = (day: 'weekday_school' | 'weekday_holiday' | 'saturday' | 'sunday') => line('604').directions.reduce((n, d) => n + (d.departures[day]?.length ?? 0), 0);
    expect(all('weekday_school')).toBe(12);
    expect(all('weekday_holiday')).toBe(7);
    expect(all('saturday')).toBe(2);
    expect(all('sunday')).toBe(2);
  });
  it('the new directions have a road route and are estimated, and their stops lie on Madeira', () => {
    for (const n of ['503', '604']) {
      for (const d of line(n).directions) {
        expect(d.stops.length, `${n} ${d.from} > ${d.to}`).toBeGreaterThanOrEqual(30);
        expect(d.shapeId, `${n} ${d.from} > ${d.to} route`).not.toBeNull();
        for (const s of d.stops) expect(s.lat! > 32.6 && s.lat! < 32.8 && s.lon! > -17.0 && s.lon! < -16.7, `${n} ${s.name}`).toBe(true);
      }
    }
  });
});

/** 553 Moinhos, 552 Eiras, 555 Ponta da Oliveira: the printed route notes (b "Via Figueirinhas" / "Via Zona Industrial", c / d "only between ...") are patterns of their own. */
describe.skipIf(!existsSync(file))('553, 552 and 555: trips with a route note have their own direction', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const line = (n: string) => ds.lines.find((l) => l.number === n)!;
  const pick = (n: string, v: string | null, from: RegExp) => line(n).directions.find((d) => (d.variant ?? null) === v && from.test(d.from))!;
  const count = (n: string, day: 'weekday_school' | 'weekday_holiday' | 'saturday' | 'sunday' | 'weekday') => line(n).directions.reduce((c, d) => c + ((d.departures as Record<string, unknown[]>)[day]?.length ?? 0), 0);

  it('553: "Via Figueirinhas" has its own direction each way, the main direction is the Garajau route', () => {
    const outB = pick('553', 'Via Figueirinhas', /funchal/i);
    const backB = pick('553', 'Via Figueirinhas', /moinhos/i);
    expect(times(outB, 'weekday')).toEqual(['12:15', '16:40', '19:15']);
    expect(times(backB, 'weekday')).toEqual(['06:40', '13:15']);
    expect(outB.stops.length).toBeLessThan(pick('553', null, /funchal/i).stops.length);
    expect(pick('553', null, /moinhos/i).stops.length).toBeGreaterThan(backB.stops.length);
  });
  it('553: "c" (Vargem - Fontes) and "d" (Fontes - Vargem) are short trips that do not go to Funchal', () => {
    const c = pick('553', 'Entre a Vargem e as Fontes', /vargem/i);
    const d = pick('553', 'Entre as Fontes e a Vargem', /fontes/i);
    expect(times(c, 'weekday')).toEqual(['09:15']);
    expect(times(d, 'weekday')).toEqual(['09:30']);
    expect(c.stops.length).toBeLessThan(30);
    expect(d.stops.length).toBeLessThan(30);
  });
  it('553: no trip is lost (14 + 15 printed trips per week-day type)', () => {
    expect(count('553', 'weekday')).toBe(16);
    expect(count('553', 'saturday')).toBe(8);
    expect(count('553', 'sunday')).toBe(5);
  });
  it('552: "Via Zona Industrial" trips have their own direction; the plain trips keep the main one', () => {
    expect(times(pick('552', 'Via Zona Industrial', /funchal/i), 'weekday')).toEqual(['07:30', '11:50', '19:20']);
    expect(times(pick('552', 'Via Zona Industrial', /eiras/i), 'weekday')).toEqual(['08:00', '12:20']);
    expect(times(pick('552', null, /funchal/i), 'weekday')).not.toContain('07:30');
    expect(count('552', 'weekday')).toBe(23);
  });
  it('555: "Via Figueirinhas" and the Caniço Shopping trip have their own directions; the express trips stay on the main one', () => {
    expect(times(pick('555', 'Via Figueirinhas', /funchal/i), 'weekday')).toEqual(['11:30', '13:30', '17:15']);
    expect(times(pick('555', 'Via Figueirinhas', /ponta/i), 'weekday')).toEqual(['07:45', '08:55', '14:15', '18:10']);
    const c = pick('555', 'Entre a Ponta da Oliveira e a Vargem', /ponta/i);
    expect(times(c, 'saturday')).toEqual(['08:10']);
    expect(c.stops.at(-1)!.name).toMatch(/Caniço Shopping/);
    for (const d of line('555').directions.filter((x) => !x.variant)) {
      expect(d.express, `${d.from}`).toBeDefined();
      expect(Object.values(d.departures).flat().some((x) => x?.notes?.includes('Exp'))).toBe(true);
    }
    expect(count('555', 'weekday')).toBe(24 + 26);
  });
  it('551: the one trip noted "a" (Sunday 07:40) is a short Portinho - Caniço Shopping direction, the rest keeps the Funchal one', () => {
    const short = pick('551', 'Entre o Portinho e a Vargem', /assomada/i);
    expect(times(short, 'sunday')).toEqual(['07:40']);
    expect(short.stops.at(-1)!.name).toMatch(/Caniço Shopping/);
    expect(short.stops.length).toBeLessThan(30);
    expect(times(pick('551', null, /assomada/i), 'sunday')).not.toContain('07:40');
    expect(count('551', 'sunday')).toBe(28);
  });
  it('525: the trips "Até Achada" / "A" run in the Santa Cruz - Achada directions, the "B" trip in the Boqueirão one, "f" has its own direction', () => {
    const toAchada = pick('525', null, /santa cruz/i).stops.length; // the Boqueirão direction, for the comparison below
    const out = line('525').directions.find((d) => /santa cruz/i.test(d.from) && /achada/i.test(d.to))!;
    const back = line('525').directions.find((d) => /achada/i.test(d.from) && /santa cruz/i.test(d.to))!;
    const toBoq = line('525').directions.find((d) => !d.variant && /santa cruz/i.test(d.from) && /boqueir/i.test(d.to))!;
    const fromBoq = line('525').directions.find((d) => !d.variant && /boqueir/i.test(d.from) && /santa cruz/i.test(d.to))!;
    expect(toAchada).toBeGreaterThan(0);
    expect(times(out, 'weekday')).toEqual(['10:45', '16:15']);
    expect(times(out, 'saturday')).toEqual(['14:30', '16:45', '19:00']);
    expect(times(out, 'sunday')).toEqual(['08:30', '16:30', '19:00']);
    expect(times(back, 'weekday')).toEqual(['18:35']);
    expect(times(back, 'saturday')).toEqual(['08:30']);
    expect(times(fromBoq, 'sunday')).toEqual(['13:00']);
    expect(times(toBoq, 'weekday')).not.toContain('10:45');
    expect(times(fromBoq, 'weekday')).not.toContain('18:35');
    const noted = (d: Direction) => Object.values(d.departures).flat().flatMap((x) => x?.notes ?? []);
    expect(noted(out).filter((c) => /ach/i.test(c) && c.length > 1)).toEqual([]); // the PDF parser's text notes became the legend code "A"
    const fazenda = pick('525', 'Via Fazenda', /boqueir/i);
    expect(times(fazenda, 'weekday')).toEqual(['06:45', '12:00', '13:45']);
    expect(fazenda.stops.length).toBeGreaterThan(toBoq.stops.length);
  });
  it('525: no trip is lost', () => {
    expect(count('525', 'weekday')).toBe(22);
    expect(count('525', 'saturday')).toBe(6);
    expect(count('525', 'sunday')).toBe(6);
  });
  it('the new directions have a road route and their stops lie on Madeira', () => {
    for (const n of ['553', '552', '555', '551', '525']) {
      for (const d of line(n).directions) {
        expect(d.shapeId, `${n} ${d.from} > ${d.to}`).not.toBeNull();
        for (const s of d.stops) expect(s.lat! > 32.6 && s.lat! < 32.8 && s.lon! > -17.0 && s.lon! < -16.6, `${n} ${s.name}`).toBe(true);
      }
    }
  });
});

/** 220: the planner runs the 18:25 trip on a longer pattern (to Volta do Riquinho) than 12:00 and 13:30 (to Ribeira do Poço); the PDF prints them in one column */
describe.skipIf(!existsSync(file))('220: the 18:25 trip has its own direction', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const line = ds.lines.find((l) => l.number === '220')!;
  it('18:25 runs to Volta do Riquinho, the other trips keep Ribeira do Poço', () => {
    const main = line.directions.find((d) => !d.variant && /brava/i.test(d.from))!;
    const long = line.directions.find((d) => d.variant === 'Até Volta do Riquinho')!;
    expect(times(main, 'weekday')).toEqual(['12:00', '13:30']);
    expect(times(long, 'weekday')).toEqual(['18:25']);
    expect(long.shapeId).not.toBeNull();
    expect(long.stops.at(-1)!.name).toBe('Volta do Riquinho');
    expect(long.stops.length).toBeGreaterThan(main.stops.length);
    expect(Object.values(long.departures).flat()).toHaveLength(1);
  });
});
