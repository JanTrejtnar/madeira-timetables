#!/usr/bin/env node
// Audit of the timetable data behind the planner (npm run audit:coverage; needs a built public/data/schedules.json).
//  1. Coverage: lines that carry far fewer stops per direction than SIGA's planner dump (data/sources/siga/siga-otp-dump.json) has for the same number.
//     The planner can only offer a stop a line really lists (702/703/704 serve Santa Cruz town in reality, our PDF has 3-4 principal stops only).
//  2. Parish holes: stops of one name that lie within 200 m of each other but are assigned to different parishes (one of them is wrong).
import fs from 'node:fs';
import { haversineM } from '../shared/geo.mjs';

const dump = JSON.parse(fs.readFileSync('data/sources/siga/siga-otp-dump.json', 'utf8'));
const { lines } = JSON.parse(fs.readFileSync('public/data/schedules.json', 'utf8'));
const dumpMax = {};
for (const r of dump.routes) dumpMax[r.shortName] = Math.max(dumpMax[r.shortName] ?? 0, ...r.patterns.map((p) => p.stops.length));

const gaps = [];
for (const l of lines) {
  const ours = Math.max(0, ...(l.directions ?? []).map((d) => d.stops?.length ?? 0));
  const theirs = Math.max(0, ...[l.number, ...(l.newNumbers ?? [])].map((n) => dumpMax[n] ?? 0));
  if (theirs >= ours + 5 && ours <= 0.6 * theirs) gaps.push({ line: l.number, id: l.id, ours, siga: theirs });
}
gaps.sort((a, b) => b.siga - b.ours - (a.siga - a.ours));
console.log(`Coverage: ${gaps.length} lines list far fewer stops than SIGA's planner (ours 0 = timetable without a stop list in this dataset)`);
for (const g of gaps) console.log(`  ${g.line} (id ${g.id}): ${g.ours} stops, SIGA ${g.siga}`);

const byName = new Map();
for (const l of lines) for (const d of l.directions ?? []) for (const s of d.stops ?? []) {
  if (typeof s !== 'object' || s.lat == null || !s.par) continue;
  const k = s.name;
  (byName.get(k) ?? byName.set(k, new Map()).get(k)).set(s.par, s);
}
const holes = [];
for (const [name, pars] of byName) {
  const arr = [...pars.entries()];
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
    const m = haversineM(arr[i][1].lat, arr[i][1].lon, arr[j][1].lat, arr[j][1].lon);
    if (m < 200) holes.push(`${name}: ${arr[i][0]} / ${arr[j][0]} (${Math.round(m)} m apart)`);
  }
}
console.log(`Parish holes: ${holes.length} same-name stops within 200 m in different parishes`);
for (const h of holes) console.log('  ' + h);
