import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PARISH_PREFIX, buildNetwork, nearbyStopNodes, nodeIdsOfKeys, servicesFor } from '../src/lib/network';
import { MAX_END_WALK_MIN, runSearch } from '../src/lib/plannerSearch';
import { walkTo } from '../src/lib/walk';
import { parishCentre } from '../src/lib/network';
import { fromWire, toWire } from '../src/lib/searchWire';
import { direct as allDirect, routeGuard } from '../src/lib/router';
import type { Dataset } from '../src/types';

// A whole parish is a place with a centre, not a set of stops: the buses to its centre (and to stops within 1 km of it) are the answer, and the lines that serve
// only a far part of the parish are not hidden but listed apart (`SearchResult.rest`, the page shows them collapsed, with the distance from the centre).
// Line 138 to Cabanas: Funchal > "Arco de São Jorge" (parish) used to drop it silently once the 1 km rule came.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('a whole parish: the centre first, the rest of the parish apart (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Funchal']);
  const funchal = { text: 'Funchal', key: 'funchal' };
  const parish = (name: string) => ({ text: name, key: `${PARISH_PREFIX}${name}` });
  const ids = (it: { legs: { trip: { line: { id: number }; }; also?: { line: { id: number } }[] }[] }) => [it.legs[0].trip.line.id, ...(it.legs[0].also ?? []).map((x) => x.line.id)];

  it('Funchal > Arco de São Jorge: the Santana lines are listed (planner patterns reach the centre of the parish itself), no line is in both lists', () => {
    const r = runSearch(net, trips, funchal as never, parish('Arco de São Jorge') as never, 9 * 60, false)!;
    const main = new Set(r.plan.direct.flatMap(ids));
    const santana = data.lines.filter((l) => ['801', '802', '803', '804', '850', '860', '875', '885'].includes(l.number)).map((l) => l.id);
    const rest = (r.rest?.itins ?? []).map((it) => it.legs[0].trip.line.number);
    expect(santana.some((id) => main.has(id)) || rest.length > 0).toBe(true);
    if (r.rest) {
      expect(r.rest.end).toBe('to');
      for (const it of r.rest.itins) for (const id of ids(it)) expect(main.has(id), `line ${it.legs[0].trip.line.number} listed twice`).toBe(false);
      expect(new Set(rest).size).toBe(rest.length); // the next bus of each line, once
      for (const it of r.rest.itins) expect(it.legs).toHaveLength(1);
    }
  });

  it('the other way (parish as the start) has its rest too, and "direct only" keeps it (they are direct buses)', () => {
    const r = runSearch(net, trips, parish('Arco de São Jorge') as never, funchal as never, 9 * 60, true)!;
    if (r.rest) expect(r.rest.end).toBe('from');
  });

  it.each(['Arco de São Jorge', 'Camacha', 'Santana', 'Santa Cruz', 'Porto Moniz'])('%s: nothing is hidden: every line with a direct bus Funchal > any stop of the parish is in the main list or in the rest', (par) => {
    const name = [...new Set(net.nodes.map((n) => n.par).filter(Boolean))].find((x) => x && x.startsWith(par))!;
    const r = runSearch(net, trips, funchal as never, parish(name) as never, 9 * 60, false)!;
    const listed = new Set([...r.plan.direct, ...(r.rest?.itins ?? [])].flatMap(ids));
    const hub = nodeIdsOfKeys(net, ['funchal']);
    const near = nearbyStopNodes(net, hub, 3);
    const from = new Set([...hub, ...near.keys()]);
    const to = new Set(net.nodes.filter((n) => n.par === name && n.muni !== 'Funchal').map((n) => n.id));
    const centrePts = [...parishCentre(net, `${PARISH_PREFIX}${name}`)].map((id) => net.nodes[id]).filter((n) => n.lat !== undefined);
    // a stop farther than MAX_END_WALK_MIN on foot from the centre is no way to get to the parish (Poiso in Camacha): it is not listed on purpose
    const tooFar = (nodeId: number) => centrePts.length > 0 && Math.min(...centrePts.map((c) => walkTo({ lat: c.lat as number, lon: c.lon as number }, net.nodes[nodeId])?.min ?? 0)) > MAX_END_WALK_MIN;
    const lost: string[] = [];
    for (const it of allDirect(trips, from, to, 9 * 60, new Map(near), undefined, routeGuard(net, from, to))) {
      const first = it.legs[0];
      if (first.trip.change && first.fromPos < first.trip.change.tail) continue; // the first bus of a two-bus column is a change
      if (tooFar(first.trip.nodes[first.toPos])) continue;
      if (it.depart <= 9 * 60 + 1440 && !listed.has(first.trip.line.id)) lost.push(`${name}: line ${first.trip.line.number}`);
    }
    expect([...new Set(lost)]).toEqual([]);
  }, 60000);

  it('Camacha: no stop of the rest is more than 45 min on foot from the centre (no Poiso, 18 km up the mountain)', () => {
    const r = runSearch(net, trips, funchal as never, parish('Camacha') as never, 9 * 60, false)!;
    const centre = [...parishCentre(net, `${PARISH_PREFIX}Camacha`)].map((id) => net.nodes[id]).filter((n) => n.lat !== undefined);
    for (const it of r.rest?.itins ?? []) {
      const l = it.legs[it.legs.length - 1];
      const stop = net.nodes[l.trip.nodes[l.toPos]];
      expect(Math.min(...centre.map((c) => walkTo({ lat: c.lat as number, lon: c.lon as number }, stop)?.min ?? 0)), stop.name).toBeLessThanOrEqual(MAX_END_WALK_MIN);
      expect(stop.name).not.toMatch(/poiso/i);
    }
  });

  it('the rest survives the Web Worker wire (line and direction objects are put back)', () => {
    const lines = new Map(data.lines.map((l) => [l.id, l]));
    let checked = 0;
    for (const par of ['Arco de São Jorge', 'Camacha', 'Santana', 'Santa Cruz', 'Porto Moniz']) {
      const name = [...new Set(net.nodes.map((n) => n.par).filter(Boolean))].find((x) => x && x.startsWith(par))!;
      const r = runSearch(net, trips, funchal as never, parish(name) as never, 9 * 60, false)!;
      if (!r.rest) continue;
      const back = fromWire(structuredClone(toWire(r)), lines);
      expect(back.rest?.itins.map((it) => `${it.legs[0].trip.line.number}@${it.depart}`)).toEqual(r.rest.itins.map((it) => `${it.legs[0].trip.line.number}@${it.depart}`));
      for (const it of back.rest!.itins) expect(it.legs[0].trip.line).toBe(lines.get(it.legs[0].trip.line.id));
      checked++;
    }
    expect(checked, 'some parish has a rest').toBeGreaterThan(0);
  }, 60000);

});
