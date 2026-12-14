import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, nearbyStopNodes, nodeIdsOfKeys } from '../src/lib/network';
import { direct as allDirect, routeGuard } from '../src/lib/router';
import { planRaptor } from '../src/lib/raptorAdapter';

// The list of direct buses must name every line that has a bus between two stops in the next 24 hours (the exhaustive `direct()` is the oracle):
// a line is missing only when its bus is the same bus as a listed one (then it is shown beside that line's number, `Leg.also`).
// Before: two different buses of two lines that arrive at the same minute (3 and 228 at Marina, 702 and 703 at Funchal) were taken for one bus.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('every line with a direct bus is listed (real data)', () => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const fmt = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  it.each([[14, 'weekday'], [12, 'saturday'], [13, 'sunday']])('day %i (%s)', (d) => {
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d }, true, ['Funchal']);
    let seed = 11 + d;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const bad: string[] = [];
    for (let q = 0; q < 200; q++) {
      const t = trips[Math.floor(rnd() * trips.length)];
      if (t.nodes.length < 3) continue;
      const i = Math.floor(rnd() * (t.nodes.length - 1));
      const j = i + 1 + Math.floor(rnd() * (t.nodes.length - 1 - i));
      const A = net.nodes[t.nodes[i]];
      const B = net.nodes[t.nodes[j]];
      if (A.key === B.key) continue;
      const at = Math.floor(rnd() * 1440);
      const a = nodeIdsOfKeys(net, [A.key]);
      const near = nearbyStopNodes(net, a, 3);
      const from = new Set([...a, ...near.keys()]);
      const to = new Set(nodeIdsOfKeys(net, [B.key]));
      const every = allDirect(trips, from, to, at, new Map(near), undefined, routeGuard(net, from, to)).filter((it) => it.depart <= at + 1440);
      const got = planRaptor(net, trips, from, to, at, new Map(near), undefined);
      const listed = new Set(got.direct.flatMap((it) => [it.legs[0].trip.line.id, ...(it.legs[0].also ?? []).map((x) => x.line.id)]));
      for (const it of every) if (!listed.has(it.legs[0].trip.line.id)) bad.push(`${A.name} > ${B.name} @${fmt(at)}: line ${it.legs[0].trip.line.number} at ${fmt(it.depart)}`);
    }
    expect([...new Set(bad)]).toEqual([]);
  }, 120000);
});
