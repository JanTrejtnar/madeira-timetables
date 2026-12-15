import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, nearbyStopNodes, nodeIdsOfKeys } from '../src/lib/network';
import { planRaptor } from '../src/lib/raptorAdapter';

// Invariants of every offered connection (real data, random queries):
//  - nothing leaves before the asked time (the first bus no earlier than `at` minus the walk to it),
//  - every leg boards after the previous one arrived (a transfer never goes back in time),
//  - times inside a leg never run backwards,
//  - the connection starts where it was asked to start and ends in the destination set,
//  - a connection is not listed twice.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('planner invariants (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  it.each([[14, 'weekday'], [12, 'saturday'], [13, 'sunday']])('day %i (%s)', (d) => {
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d }, true, ['Funchal']);
    let seed = 77 + d;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const bad: string[] = [];
    for (let q = 0; q < 120; q++) {
      const t = trips[Math.floor(rnd() * trips.length)];
      const u = trips[Math.floor(rnd() * trips.length)];
      const A = net.nodes[t.nodes[Math.floor(rnd() * t.nodes.length)]];
      const B = net.nodes[u.nodes[Math.floor(rnd() * u.nodes.length)]];
      if (A.key === B.key) continue;
      const at = Math.floor(rnd() * 1380);
      const a = nodeIdsOfKeys(net, [A.key]);
      const near = nearbyStopNodes(net, a, 3);
      const from = new Set([...a, ...near.keys()]);
      const to = new Set(nodeIdsOfKeys(net, [B.key]));
      const plan = planRaptor(net, trips, from, to, at, new Map(near), undefined);
      const tag = `${A.name} > ${B.name} @${at}`;
      const seen = new Set<string>();
      for (const it of [...plan.direct, ...plan.transfers]) {
        const l0 = it.legs[0];
        if (!from.has(l0.trip.nodes[l0.fromPos])) bad.push(`${tag}: starts outside the start set`);
        const lastL = it.legs[it.legs.length - 1];
        if (!to.has(lastL.trip.nodes[lastL.toPos])) bad.push(`${tag}: ends outside the destination set`);
        if (it.depart < at - 1) bad.push(`${tag}: departs ${it.depart} before ${at}`);
        it.legs.forEach((lg, i) => {
          if (lg.arrive < lg.depart) bad.push(`${tag}: leg ${i} arrives before it departs`);
          if (i > 0 && lg.depart < it.legs[i - 1].arrive) bad.push(`${tag}: leg ${i} boards at ${lg.depart} before the previous arrived at ${it.legs[i - 1].arrive}`);
        });
        const key = it.legs.map((lg) => `${lg.trip.line.id}@${lg.depart}-${lg.fromPos}-${lg.toPos}`).join('>');
        if (seen.has(key)) bad.push(`${tag}: listed twice ${key}`);
        seen.add(key);
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  }, 180000);
});
