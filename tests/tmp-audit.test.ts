import { readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { buildNetwork, servicesFor, nodeIdsOfKeys, nearbyStopNodes } from '../src/lib/network';
import { direct as allDirect, routeGuard } from '../src/lib/router';
import { planRaptor } from '../src/lib/raptorAdapter';
it('audit', () => {
  const data = JSON.parse(readFileSync('public/data/schedules.json', 'utf8'));
  const net = buildNetwork(data.lines);
  const out: string[] = [];
  let seed = 11; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const fmt = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  for (const [d, label] of [[14, 'weekday'], [12, 'sat'], [13, 'sun']] as any) {
    const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d }, true, ['Funchal']);
    let bad = 0, n = 0;
    for (let q = 0; q < 500; q++) {
      const t = trips[Math.floor(rnd() * trips.length)];
      if (t.nodes.length < 3) continue;
      const i = Math.floor(rnd() * (t.nodes.length - 1)); const j = i + 1 + Math.floor(rnd() * (t.nodes.length - 1 - i));
      const A = net.nodes[t.nodes[i]], B = net.nodes[t.nodes[j]];
      if (A.key === B.key) continue;
      const at = Math.floor(rnd() * 1440);
      const a = nodeIdsOfKeys(net, [A.key]); const b = nodeIdsOfKeys(net, [B.key]);
      const ea = nearbyStopNodes(net, a, 3), eb = new Map<number, number>();
      const from = new Set([...a, ...ea.keys()]); const to = new Set(b);
      const walkIn = new Map(ea);
      const guard = routeGuard(net, from, to);
      const every = allDirect(trips, from, to, at, walkIn, undefined, guard).filter((it) => it.depart <= at + 1440);
      const got = planRaptor(net, trips, from, to, at, walkIn, undefined);
      n++;
      const gl = new Set(got.direct.map((it) => it.legs[0].trip.line.id));
      const want = new Map<number, Itinerary>() as any;
      for (const it of every) if (!want.has(it.legs[0].trip.line.id)) want.set(it.legs[0].trip.line.id, it);
      const miss = [...want.keys()].filter((l: number) => !gl.has(l));
      if (miss.length) { bad++; if (out.length < 40) out.push(`${label} ${A.name} > ${B.name} @${fmt(at)} missing ${miss.map((l: number) => `${want.get(l).legs[0].trip.line.number}(${fmt(want.get(l).depart)})`).join(',')} got ${got.direct.map((it) => it.legs[0].trip.line.number + '@' + fmt(it.depart)).join(' ')}`); }
    }
    out.push(`${label}: ${bad}/${n} searches miss a line that direct() finds`);
  }
  writeFileSync('/tmp/audit.txt', out.join('\n'));
}, 900000);
type Itinerary = any;
