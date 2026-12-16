// `node scripts/audit-planner.mjs [out.json] [dump.json]`. Audit: SIGA planner (OTP dump) against our timetable data, line by line. Read-only; nothing is changed.
// Per line: trips and departure times (first stop, all days together, since the dump has no calendar) in both sources, and the longest stop list.
import { readFileSync, writeFileSync } from 'node:fs';
const dump = JSON.parse(readFileSync(process.argv[3] ?? 'data/sources/siga/siga-otp-dump.json', 'utf8'));
const data = JSON.parse(readFileSync('public/data/schedules.json', 'utf8'));
const hm = (s) => { const m = Math.round(s / 60) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const byNum = new Map();
for (const r of dump.routes) {
  const e = byNum.get(r.shortName) ?? { op: r.agency?.name ?? '', times: new Set(), trips: 0, patterns: 0, maxStops: 0, stops: new Set() };
  for (const p of r.patterns) {
    e.patterns++; e.maxStops = Math.max(e.maxStops, p.stops.length);
    for (const s of p.stops) e.stops.add(s.code);
    for (const t of p.trips ?? []) { e.trips++; if (t.stoptimes?.length) e.times.add(hm(t.stoptimes[0].scheduledDeparture)); }
  }
  byNum.set(r.shortName, e);
}
const rows = []; const used = new Set();
for (const l of data.lines) {
  const keys = [...new Set([l.number, ...(l.newNumbers ?? []), ...l.directions.flatMap((d) => [d.number, d.plannerNumber]).filter(Boolean)].map(String))];
  const mine = new Set(); let myMax = 0; const mineStops = new Set(); let myTrips = 0;
  for (const d of l.directions) {
    myMax = Math.max(myMax, d.stops.length);
    for (const s of d.stops) if (s.code) mineStops.add(String(s.code));
    for (const t of d.trips ?? []) { myTrips++; const f = t.times.find(Boolean); if (f) mine.add(f); }
    for (const t of Object.values(d.departures ?? {}).flat()) { myTrips++; mine.add(t.t); }
  }
  const theirs = new Set(); let thTrips = 0, thMax = 0; let found = [];
  const thStops = new Set(); let op = '';
  for (const k of keys) { const e = byNum.get(k); if (!e) continue; found.push(k); used.add(k); e.times.forEach((x) => theirs.add(x)); thTrips += e.trips; thMax = Math.max(thMax, e.maxStops); e.stops.forEach((x) => thStops.add(x)); op = e.op; }
  const both = [...mine].filter((x) => theirs.has(x)).length;
  rows.push({ line: l.number, id: l.id, family: l.family, planner: found.join('+') || '–', myTrips, thTrips, myTimes: mine.size, thTimes: theirs.size, both,
    onlyMine: mine.size - both, onlyPlanner: theirs.size - both, myMaxStops: myMax, thMaxStops: thMax, stopsOnlyPlanner: [...thStops].filter((c) => !mineStops.has(c)).length });
}
const missing = [...byNum].filter(([k]) => !used.has(k)).map(([k, e]) => ({ number: k, op: e.op, trips: e.trips, patterns: e.patterns, maxStops: e.maxStops }));
writeFileSync(process.argv[2] ?? 'planner-audit.json', JSON.stringify({ dumpFetched: dump.fetched, rows, missing }, null, 1));
const f = (r) => `${String(r.line).padEnd(11)}${r.family.padEnd(9)}${r.planner.padEnd(9)} trips ${String(r.myTrips).padStart(4)}/${String(r.thTrips).padEnd(4)} times both ${String(r.both).padStart(3)} onlyOurs ${String(r.onlyMine).padStart(3)} onlyPlanner ${String(r.onlyPlanner).padStart(3)} stops ${String(r.myMaxStops).padStart(3)}/${String(r.thMaxStops).padEnd(3)} planner-only stops ${r.stopsOnlyPlanner}`;
console.log('dump fetched', dump.fetched, '- lines', rows.length, '- planner routes without our line:', missing.length);
for (const r of rows.sort((a, b) => a.family.localeCompare(b.family) || String(a.line).localeCompare(String(b.line), 'en', { numeric: true }))) console.log(f(r));
console.log('\nplanner numbers we have no line for:'); for (const m of missing) console.log(' ', JSON.stringify(m));
