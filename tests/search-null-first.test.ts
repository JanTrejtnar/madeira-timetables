import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';
import { runSearch } from '../src/lib/plannerSearch';
import type { Dataset } from '../src/types';

// A trip that does not call at the first stop of its direction has times[0] === null. The planner used that value to tell rides apart, so such
// buses of one line merged into one: Seixal > Funchal searched at 00:30 listed 06:15, 07:10 and 17:15 but not 12:30 (it appeared when searching at 07:15).
const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('planner lists every bus, whatever time the search starts (real data)', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  const net = buildNetwork(data.lines);
  const trips = servicesFor(net, data.lines, { y: 2026, m: 12, d: 14 }, true, ['Seixal']);
  const seixal = suggest(net, data.lines, 'seixal')[0];
  const funchal = suggest(net, data.lines, 'funchal').find((s) => s.group)!;
  const deps = (at: number) => runSearch(net, trips, { text: 'Seixal', key: seixal.key }, { text: 'Funchal', key: funchal.key }, at, false)!
    .plan.direct.map((it) => it.legs[0].trip.times[it.legs[0].fromPos]);

  it('a connection found from 07:15 is also found from 00:30', () => {
    const early = deps(30);
    const later = deps(435);
    expect(early).toContain(12 * 60 + 30);
    for (const t of later.filter((x) => x !== null && x <= 1035)) expect(early).toContain(t);
  });
});
