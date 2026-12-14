import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import { norm } from '../shared/geo.mjs';
import type { Dataset } from '../src/types';

// RAPTOR keeps one journey per departure, so a slower bus that leaves before a faster one was never listed: Porto Moniz > Funchal showed only line 139
// (line 80 missing), Funchal > Santo da Serra only 651 (line 20 missing). Every line that runs the way directly must be in the list.
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('every line that runs a way directly is offered (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, []);
  const name = (node: number) => norm(net.nodes[node].name);

  /** lines with a bus today that calls at a stop named `a` and later at a stop named `b` (read from the trips, not from the planner) */
  const oracle = (a: string, b: string, from: number, to: number) => {
    const out = new Set<string>();
    for (const t of trips) {
      if (t.depart < from || t.depart > to) continue;
      let seenA = false;
      t.nodes.forEach((n, i) => {
        if (t.times[i] === null) return;
        if (seenA && name(n).startsWith(b)) out.add(t.line.number);
        if (name(n).startsWith(a)) seenA = true;
      });
    }
    return out;
  };

  const pick = (text: string) => {
    const s = suggest(net, data.lines, norm(text));
    return s.find((x) => x.group) ?? s[0];
  };
  const linesFound = (a: string, b: string, at: number) => {
    const A = pick(a);
    const B = pick(b);
    const r = runSearch(net, trips, { text: a, key: A.key }, { text: b, key: B.key }, at, true)!;
    return new Set(r.plan.direct.map((it) => it.legs[0].trip.line.number));
  };

  it.each([
    ['Porto Moniz', 'Funchal', '80'],
    ['Funchal', 'Santo da Serra', '20'],
    ['Santo da Serra', 'Funchal', '20'],
    ['Funchal', 'Cabo', '142'],
    ['Funchal', 'Cabo', '80'],
  ])('%s > %s lists line %s', (a, b, line) => {
    const found = linesFound(a, b, 30);
    expect([...found], `found ${[...found].join(', ')}`).toContain(line);
  });

  it('every line with a bus in the next 24 hours between two stops is listed (Porto Moniz > Funchal, Santo da Serra > Funchal)', () => {
    for (const [a, b, ka, kb] of [['Porto Moniz', 'Funchal', 'porto moniz', 'funchal'], ['Santo da Serra', 'Funchal', 'santo serra', 'funchal']]) {
      const expected = oracle(ka, kb, 30, 30 + 1440);
      const found = linesFound(a, b, 30);
      for (const l of expected) expect([...found], `${a} > ${b}: ${[...expected].join(',')} expected, found ${[...found].join(',')}`).toContain(l);
    }
  });
});
