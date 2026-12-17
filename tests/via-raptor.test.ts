// "Via X" places in the RAPTOR index, on the real timetables (public/data/schedules.json): a place a trip calls at through a note
// (line 138 "Via Ilha, A. Marques e Silveira") is a call of its own that one can board at and get off at, with an interpolated time.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildNetwork, servicesFor, suggest } from '../src/lib/network';
import { compactTrip, planRaptor, prepare } from '../src/lib/raptorAdapter';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
const hhmm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

describe.skipIf(!existsSync(file))('"Via" places on real data', () => {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const net = buildNetwork(ds.lines, ds.terminalWalks);
  // a Wednesday outside school holidays
  const trips = servicesFor(net, ds.lines, { y: 2026, m: 10, d: 28 }, true, ['Funchal']);
  const funchal = new Set(net.nodes.filter((n) => n.muni === 'Funchal').map((n) => n.id));
  // Ilha is a parish of official planner stops now (56 / 103 / 138 are planner patterns): its stops are boarded like any others
  const ilha = new Set(net.nodes.filter((n) => n.par === 'Ilha').map((n) => n.id));

  it('the stops of Ilha are in the RAPTOR index and boardable', () => {
    expect(ilha.size).toBeGreaterThan(5);
    const { index } = prepare(net, trips);
    expect([...ilha].some((id) => index.paStart[id + 1] - index.paStart[id] > 0)).toBe(true);
  });

  it('every line with "Via" notes: each place a trip calls at survives compaction', () => {
    for (const t of trips) {
      if (!t.notes?.length || !t.stops) continue;
      const ct = compactTrip(t);
      t.nodes.forEach((n, i) => { if (t.stops![i].via && t.times[i] !== null) expect(ct.nodes, `${t.line.number} ${t.notes}`).toContain(n); });
    }
  });

  it('Ilha -> Funchal from 04:31: the first bus is the 138 that leaves Ilha at 05:43', () => {
    const r = planRaptor(net, trips, ilha, funchal, hhmm('04:31'));
    expect(r.direct[0].legs[0].trip.line.number).toBe('885');
    expect(r.direct[0].depart).toBe(hhmm('05:43'));
  });

  it('...and for 06:30 it is the next bus, never one that has already left', () => {
    const r = planRaptor(net, trips, ilha, funchal, hhmm('06:30'));
    expect(r.direct.length).toBeGreaterThan(0);
    for (const it of r.direct) expect(it.depart).toBeGreaterThanOrEqual(hhmm('06:30'));
  });

  it('Funchal -> Ilha from 07:00 finds buses of 56 / 103 / 138', () => {
    const r = planRaptor(net, trips, funchal, ilha, hhmm('07:00'));
    expect(r.direct.length).toBeGreaterThan(0);
    for (const it of r.direct) expect(['801', '802', '803', '804', '850', '860', '875', '885']).toContain(it.legs[0].trip.line.number);
  });

  it('the suggestions for "ilha" are words that start with it, not "Pavilhao" or "Maravilhas"', () => {
    const names = suggest(net, ds.lines, 'ilha').map((s) => s.name);
    expect(names).toContain('Ilha');
    expect(names.filter((n) => /pavilh|maravilh/i.test(n))).toEqual([]);
  });
});
