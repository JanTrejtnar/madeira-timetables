import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_END_WALK_MIN, nearestEndPt, runSearch } from '../src/lib/plannerSearch';
import { buildNetwork, servicesFor, suggest, tripStops } from '../src/lib/network';
import type { Itinerary } from '../src/lib/router';
import { walkTo } from '../src/lib/walk';
import type { Picked } from '../src/lib/plannerForm';

// The walk at either end of a connection (picked place / stop -> bus stop) is never absurd, whichever way the place is picked: found by Funchal -> the place "Camacha Shopping",
// which offered line 80 to "Depois da Padaria" near Porto Moniz (same name as a stop in Camacha) with a 66 km walk (950 min).
const file = 'public/data/schedules.json';
const placesFile = 'public/data/pois.json';
describe.skipIf(!existsSync(file) || !existsSync(placesFile))('end walks stay short (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const places: [string, string, number, number][] = JSON.parse(readFileSync(placesFile, 'utf8')).places;
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  const AT = 10 * 60;
  const funchal: Picked = { text: 'Funchal', key: '@muni:Funchal' };
  const poi = (p: [string, string, number, number]): Picked => ({ text: p[0], key: `@poi:${p[0].toLowerCase()}`, pt: { lat: p[2], lon: p[3] } });

  /** the walks the page shows for an itinerary: to the first stop from the start, from the last stop to the destination */
  const walks = (r: NonNullable<ReturnType<typeof runSearch>>, it: Itinerary, from: Picked, to: Picked) => {
    const first = it.legs[0];
    const last = it.legs.at(-1)!;
    const inStop = tripStops(first.trip)[first.fromPos];
    const outStop = tripStops(last.trip)[last.toPos];
    const fromPt = from.pt ?? (r.ext.from && !r.ext.from.base.has(first.trip.nodes[first.fromPos]) ? nearestEndPt(r.ext.from, inStop) : undefined);
    const toPt = to.pt ?? (r.ext.to && !r.ext.to.base.has(last.trip.nodes[last.toPos]) ? nearestEndPt(r.ext.to, outStop) : undefined);
    return { inMin: walkTo(fromPt, inStop)?.min ?? 0, outMin: walkTo(toPt, outStop)?.min ?? 0 };
  };
  const check = (from: Picked, to: Picked) => {
    const r = runSearch(net, trips, from, to, AT, false);
    const bad: string[] = [];
    for (const it of [...(r?.plan.direct ?? []), ...(r?.plan.transfers ?? [])]) {
      const w = walks(r!, it, from, to);
      if (w.inMin > MAX_END_WALK_MIN || w.outMin > MAX_END_WALK_MIN) bad.push(`${from.text} > ${to.text}: line ${it.legs.map((l) => l.trip.line.number).join('+')} walks ${w.inMin} / ${w.outMin} min`);
    }
    return bad;
  };

  it('Funchal -> the place Camacha Shopping: no line 80 to Porto Moniz, every walk short', () => {
    const to = poi(places.find((p) => p[0] === 'Camacha Shopping')!);
    const r = runSearch(net, trips, funchal, to, AT, false)!;
    const lines = new Set([...r.plan.direct, ...r.plan.transfers].map((it) => it.legs.at(-1)!.trip.line.number));
    expect(lines.has('80')).toBe(false);
    expect(check(funchal, to)).toEqual([]);
  });

  it('a sample of 70 places as the destination and as the start, and the whole parishes, keep every walk short', () => {
    const bad: string[] = [];
    const sample = places.filter((_, i) => i % Math.ceil(places.length / 70) === 0);
    for (const p of sample) {
      bad.push(...check(funchal, poi(p)));
      bad.push(...check(poi(p), funchal));
    }
    for (const name of ['Camacha', 'Santana', 'Ribeira Brava', 'Porto Moniz', 'Calheta', 'Machico']) {
      const g = suggest(net, data.lines, name).find((x) => x.group);
      if (!g) continue;
      bad.push(...check(funchal, { text: name, key: g.key }));
      bad.push(...check({ text: name, key: g.key }, funchal));
    }
    expect([...new Set(bad)]).toEqual([]);
  }, 240000);

  it('a stop picked by name that exists twice far apart (Depois da Padaria) walks from the nearer one', () => {
    const stop: Picked = { text: 'Depois da Padaria', key: 'depois da padaria' };
    expect(check(funchal, stop)).toEqual([]);
    expect(check(stop, funchal)).toEqual([]);
  });
});
