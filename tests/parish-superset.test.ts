import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PARISH_PREFIX, buildNetwork, nearbyStopNodes, nodeIdsOfKeys, parishCentre, servicesFor } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import { metres } from '../shared/geo.mjs';
import { direct as allDirect, routeGuard } from '../src/lib/router';

// A whole parish prefers its centre as the start or the destination, but it is still the whole parish: every line that has a bus between Funchal and any
// one of its stops is offered (Funchal > Arco de São Jorge showed lines 103 / 138 to "Cabanas" but not line 6, which Funchal > the stop "Arco São Jorge" shows).
// Only stops near the parish centre count (`PARISH_EXTRA_M`, 1 km): a stop 18 km up the mountain is no connection to "Camacha" (Poiso, Levada dos Tornos).
// The oracle is the exhaustive `direct()` to / from the stops of the parish (the nodes of that parish only: a name shared with a stop of the next parish is another stop).
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('a parish offers every line its stops offer (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  const AT = 9 * 60;
  const numbers = (r: ReturnType<typeof runSearch>) => new Set((r?.plan.direct ?? []).flatMap((it) => [it.legs[0].trip.line.number, ...(it.legs[0].also ?? []).map((x) => x.line.number)]));
  const hub = nodeIdsOfKeys(net, ['funchal']);
  const near = nearbyStopNodes(net, hub, 3);
  const hubWithNear = new Set([...hub, ...near.keys()]);
  const sample = ['Arco de São Jorge', 'Santana', 'Camacha', 'Gaula', 'Caniço', 'Santa Cruz', 'Ribeira Brava', 'Porto Moniz', 'Ponta do Pargo', 'São Vicente', 'Machico', 'Calheta']
    .map((p) => [...new Set(net.nodes.map((n) => n.par).filter(Boolean))].find((x) => x && x.startsWith(p)))
    .filter((x): x is string => !!x);

  it('the sample covers parishes', () => expect(sample.length).toBeGreaterThanOrEqual(8));

  it('the centre of Arco de São Jorge is the stop that bears its name, and line 6 is offered both ways', () => {
    const key = `${PARISH_PREFIX}Arco de São Jorge`;
    const centre = [...parishCentre(net, key)].map((i) => net.nodes[i].name);
    // the planner pattern of line 6 adds the platforms called "Arco S. Jorge": every centre stop bears the parish name
    expect(centre).toEqual(expect.arrayContaining(['Arco São Jorge', 'Arco de S. Jorge']));
    for (const n of centre) expect(n).toMatch(/^Arco (de |d[eo] )?S(\.|ão) Jorge$/);
    const group = { text: 'Arco de São Jorge', key };
    const funchal = { text: 'Funchal', key: 'funchal' };
    expect(numbers(runSearch(net, trips, funchal as any, group as any, AT, true)).has('6')).toBe(true);
    expect(numbers(runSearch(net, trips, group as any, funchal as any, AT, true)).has('6')).toBe(true);
  });

  it.each(['to the parish', 'from the parish'])('every line of every stop of the sampled parishes is listed (%s)', (way) => {
    const toParish = way === 'to the parish';
    const bad: string[] = [];
    for (const par of sample) {
      const group = { text: par, key: `${PARISH_PREFIX}${par}` };
      const funchal = { text: 'Funchal', key: 'funchal' };
      const whole = toParish ? numbers(runSearch(net, trips, funchal as any, group as any, AT, true)) : numbers(runSearch(net, trips, group as any, funchal as any, AT, true));
      const centre = [...parishCentre(net, `${PARISH_PREFIX}${par}`)].map((i) => net.nodes[i]).filter((c) => c.lat !== undefined);
      const nearCentre = (n: (typeof net.nodes)[number]) => !centre.length || n.lat === undefined || centre.some((c) => metres({ lat: n.lat!, lon: n.lon! }, { lat: c.lat!, lon: c.lon! }) <= 1000);
      for (const n of net.nodes.filter((x) => x.par === par && x.muni !== 'Funchal' && nearCentre(x))) {
        // only the platforms near the centre count: a same-named platform 1.5 km away (Aeroporto in Santa Cruz) is another stop for the parish search
        const stop = new Set(net.nodes.filter((x) => x.par === par && x.key === n.key && nearCentre(x)).map((x) => x.id));
        const its = toParish ? allDirect(trips, hubWithNear, stop, AT, new Map(near), undefined, routeGuard(net, hubWithNear, stop)) : allDirect(trips, stop, hub, AT, undefined, undefined, routeGuard(net, stop, hub));
        // a printed column that is two buses (data/connections.json) is a change, no direct line: the search leaves it out of "direct only"
        for (const it of its.filter((x) => !x.legs[0].trip.change || x.legs[0].fromPos >= x.legs[0].trip.change.tail)) if (it.depart <= AT + 1440 && !whole.has(it.legs[0].trip.line.number)) bad.push(`${par}: line ${it.legs[0].trip.line.number} ${toParish ? 'reaches' : 'leaves'} stop ${n.name} but the parish search does not list it`);
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  }, 120000);
});
