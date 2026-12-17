// Takes the route shape of a direction from the SIGA journey planner (OpenTripPlanner, `patternGeometry`) instead of OSRM, where a pattern
// of the same line passes the stops of the direction. Needs a built public/data/schedules.json (`npm run build:data`) and runs BEFORE
// `npm run fetch:routes`, which leaves the directions handled here alone and routes the rest with OSRM.
// Output: data/shapes/<id>.json (the same ids as the OSRM routes) and an entry with `source: 'siga-otp'` and `sigaPattern` in data/routes.json.
// A pattern is accepted only when (guards, all of them):
//   - its polyline passes every stop printed in the timetable (`printedIdx`, else every official stop) within PASS_M and in the order of the stops,
//   - it passes the first and the last positioned stop within END_M (50 m), and is cut to the part between them (a pattern may start at another stop of the town),
//   - every other positioned stop (also those added by the planner enrichment) lies within PASS_M of it too (MISS_SHARE = 0: a tolerance of 5 % let line 20 / 53 miss two stops their trips call at, a dashed link on the map),
//   - it is at most MAX_LONGER times longer than the straight chain of the stops (a loop or a different variant is not taken).
// Of the accepted patterns the one with the shortest polyline wins. Usage: node scripts/fetch-siga-shapes.mjs [--line 139] [--family planner,sam|all] [--dry]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeShapeId, signature, waypointsOf } from './lib-routes.mjs';
import { metres, metresToSegment } from '../shared/geo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.SIGA_OTP_URL ?? 'https://sigadev.imt.madeira.gov.pt/otp/otp/gtfs/v1';
const only = process.argv.includes('--line') ? process.argv[process.argv.indexOf('--line') + 1] : null;
const dry = process.argv.includes('--dry');
// staged roll-out: only these line families take the SIGA shape for now (`--family all` = every family without an official shape)
const famArg = process.argv.includes('--family') ? process.argv[process.argv.indexOf('--family') + 1] : 'planner,sam';
const FAMILIES = famArg === 'all' ? null : new Set(famArg.split(','));
export const PASS_M = 120;
export const END_M = 50; // the drawn line must end at the pin of the first / last stop (a pin 117 m off the pattern left the line starting in the air, 526 Achada)
export const MISS_SHARE = 0;
export const MAX_LONGER = 2.2;
export const OWN_PASS_M = 200; // a stop of the pattern's own list may stand 150–160 m off its line (Aeroporto beside the expressway)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OFFICIAL = new Set(['exact', 'name_match', 'manual_osm_match', 'corridor_osm_match']);

/** Google encoded polyline (precision 5) -> [[lat, lon]] */
export function decodePolyline(str) {
  const out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const axis of [0, 1]) {
      let b, shift = 0, res = 0;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = res & 1 ? ~(res >> 1) : res >> 1;
      if (axis) lon += d; else lat += d;
    }
    out.push([+(lat / 1e5).toFixed(5), +(lon / 1e5).toFixed(5)]);
  }
  return out;
}

/** Douglas-Peucker, eps in metres (as in fetch-gtfs.mjs) */
export function simplify(p, eps) {
  const M_LAT = 110540, M_LON = 111320 * Math.cos((32.7 * Math.PI) / 180);
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = -1, max = eps;
    const [ay, ax] = [p[a][0] * M_LAT, p[a][1] * M_LON];
    const [by, bx] = [p[b][0] * M_LAT, p[b][1] * M_LON];
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    for (let i = a + 1; i < b; i++) {
      const [py, px] = [p[i][0] * M_LAT, p[i][1] * M_LON];
      const u = len2 ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2)) : 0;
      const d = Math.hypot(px - (ax + u * (bx - ax)), py - (ay + u * (by - ay)));
      if (d > max) { max = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

const lengthM = (pl) => pl.slice(1).reduce((s, q, k) => s + metres(pl[k], q), 0);

/**
 * Walks the stops along the polyline in order: each stop is matched to the first point of the line (from the previous match on) within
 * PASS_M of a segment. Returns the stops that could not be placed (`miss`) in that order.
 */
export function passStops(pl, stops, tol = PASS_M) {
  let from = 0;
  const miss = [];
  for (const s of stops) {
    let hit = -1;
    for (let k = from; k < pl.length - 1; k++) {
      if (metresToSegment(s.p, pl[k], pl[k + 1]) <= tol) { hit = k; break; }
    }
    if (hit < 0) miss.push(s); else from = hit;
  }
  return miss;
}

/** foot point of p on the segment a-b (flat local approximation) */
function foot(p, a, b) {
  const cx = Math.cos((a[0] * Math.PI) / 180);
  const [bx, by, px, py] = [(b[1] - a[1]) * cx, b[0] - a[0], (p[1] - a[1]) * cx, p[0] - a[0]];
  const len2 = bx * bx + by * by;
  const u = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
  return [+(a[0] + u * (b[0] - a[0])).toFixed(5), +(a[1] + u * (b[1] - a[1])).toFixed(5)];
}

/**
 * Cuts the pattern to the part between the first and the last stop of the direction (a SIGA pattern may start at another stop of the
 * same town, 800 m before our first one) and checks it. Returns { line } or { reason }.
 */
export function fit(pl, d, pts, own = false) {
  const first = pts[0].p, last = pts.at(-1).p;
  // the segment nearest to the stop within the first (last) stretch of the pattern that passes it: the first one within END_M can be a stretch BEFORE the stop
  // (the pattern runs 60 m past the stop and back), which drew the line out beyond the end pin (526 Achada)
  const dist = (p, k) => metresToSegment(p, pl[k], pl[k + 1]);
  let a = -1;
  for (let k = 0; k < pl.length - 1 && a < 0; k++) if (dist(first, k) <= PASS_M) a = k;
  if (a < 0) return { reason: 'start' };
  for (let k = a + 1; k < pl.length - 1 && dist(first, k) <= PASS_M; k++) if (dist(first, k) < dist(first, a) - 1) a = k;
  if (dist(first, a) > END_M) return { reason: 'start' };
  let z = -1;
  for (let k = pl.length - 2; k >= a && z < 0; k--) if (dist(last, k) <= PASS_M) z = k;
  if (z < 0) return { reason: 'end' };
  for (let k = z - 1; k >= a && dist(last, k) <= PASS_M; k--) if (dist(last, k) < dist(last, z) - 1) z = k;
  if (dist(last, z) > END_M) return { reason: 'end' };
  const line = [foot(first, pl[a], pl[a + 1]), ...pl.slice(a + 1, z + 1), foot(last, pl[z], pl[z + 1])];
  const chain = lengthM(pts.map((x) => x.p));
  // `own`: the stops of the direction ARE the stops of a planner pattern (a PLANNER_INTO / planner-line direction), so the right pattern passes them all,
  // a loop is its real route (no length guard) and a stop or two on the other platform side may lie off the line (OWN_MISS)
  if (!own && lengthM(line) > MAX_LONGER * Math.max(chain, 500)) return { reason: 'long' };
  if (own) {
    return passStops(line, pts, OWN_PASS_M).length ? { reason: 'share' } : { line, miss: passStops(line, pts).length };
  }
  const printed = new Set((d.printedIdx ?? []).map(Number));
  const must = pts.filter((x) => (printed.size ? printed.has(x.i) : OFFICIAL.has(x.prec)));
  if (passStops(line, must).length) return { reason: 'printed' };
  if (passStops(line, pts).length > MISS_SHARE * pts.length) return { reason: 'share' };
  return { line };
}

async function gql(query) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'madeira-timetables (offline PWA; build-time shape fetch)' },
        body: JSON.stringify({ query }),
        signal: AbortSignal.timeout(120_000),
      });
      const text = await res.text();
      const j = JSON.parse(text); // a gateway error is HTML
      if (j.errors?.length) throw new Error(JSON.stringify(j.errors).slice(0, 200));
      return j.data;
    } catch (e) {
      if (attempt >= 3) throw new Error(`SIGA planner: ${e.message}`);
      await sleep(3000 * attempt);
    }
  }
}

const cache = new Map();
/** patterns (with decoded geometry) of the route with this short name; the all-routes query times out, so one name at a time */
async function patternsOf(num) {
  if (!cache.has(num)) {
    const q = `{ routes(name:${JSON.stringify(num)}){ shortName patterns{ code name patternGeometry{points} } } }`;
    const routes = (await gql(q)).routes.filter((r) => r.shortName === num);
    cache.set(num, routes.flatMap((r) => r.patterns).filter((p) => p.patternGeometry?.points).map((p) => ({ code: p.code, name: p.name, pl: decodePolyline(p.patternGeometry.points) })));
    await sleep(200);
  }
  return cache.get(num);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = JSON.parse(readFileSync(path.join(ROOT, 'public', 'data', 'schedules.json'), 'utf8'));
  const file = path.join(ROOT, 'data', 'routes.json');
  const store = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { source: 'OSRM (router.project-osrm.org), OpenStreetMap contributors (ODbL)', routes: {} };
  mkdirSync(path.join(ROOT, 'data', 'shapes'), { recursive: true });
  let taken = 0, kept = 0, none = 0;
  const reasons = {};
  for (const l of data.lines) {
    if (only && l.number !== only) continue;
    for (const [i, d] of l.directions.entries()) {
      // directions of planner patterns (any line family) take the geometry of their own pattern; the others follow the staged family list
      const own = Boolean(d.plannerNumber) || l.family === 'planner';
      if (FAMILIES && !own && !FAMILIES.has(l.family)) continue;
      // a SIGA PDF shape or a GTFS shape is the official one already
      if (d.shapeId != null && d.shapeSource !== 'osrm' && d.shapeSource !== 'siga-otp') continue;
      const pts = waypointsOf(d);
      if (pts.length < 2) continue;
      const key = `${l.id}:${i}`;
      const sig = signature(pts);
      const old = store.routes[key];
      const nums = [...new Set([l.number, ...(l.newNumbers ?? []), d.number, d.plannerNumber].filter(Boolean).map(String))];
      const accepted = [];
      const why = [];
      for (const n of nums) {
        for (const p of await patternsOf(n)) {
          const r = fit(p.pl, d, pts, own);
          if (r.reason) why.push(r.reason); else accepted.push({ ...p, n, pl: r.line, len: lengthM(r.line), miss: r.miss ?? 0 });
        }
      }
      if (!accepted.length) {
        none++;
        if (own) console.log(`${l.number}#${i} ${d.from} -> ${d.to}: no pattern fits (${[...new Set(why)].join(', ') || 'no pattern'}), stays on OSRM`);
        reasons[why.sort()[0] ?? 'no pattern'] = (reasons[why.sort()[0] ?? 'no pattern'] ?? 0) + 1;
        // an entry of an earlier run that no longer fits goes back to OSRM (fetch:routes routes it again: the signature is cleared)
        if (old?.source === 'siga-otp') { delete store.routes[key]; console.log(`${l.number}#${i} ${d.from} -> ${d.to}: no pattern fits any more, back to OSRM`); }
        continue;
      }
      accepted.sort((a, b) => a.miss - b.miss || a.len - b.len);
      const best = accepted[0];
      const shapeFile = path.join(ROOT, 'data', 'shapes', `${routeShapeId(l.id, i)}.json`);
      const line = simplify(best.pl, 2);
      // unchanged = same stops, same pattern and the same cut line (the cutting rules may change)
      if (old?.source === 'siga-otp' && old.sig === sig && old.sigaPattern === best.code && existsSync(shapeFile) && readFileSync(shapeFile, 'utf8') === JSON.stringify(line)) { kept++; continue; }
      const shapeId = routeShapeId(l.id, i);
      console.log(`${l.number}#${i} ${d.from} -> ${d.to}: ${best.n} ${best.code} "${best.name}", ${line.length} points, ${(best.len / 1000).toFixed(1)} km (${accepted.length} fit)`);
      if (dry) continue;
      writeFileSync(path.join(ROOT, 'data', 'shapes', `${shapeId}.json`), JSON.stringify(line));
      store.routes[key] = { shapeId, sig, line: l.number, from: d.from, to: d.to, waypoints: pts.length, dropped: 0, km: +(best.len / 1000).toFixed(1), source: 'siga-otp', sigaPattern: best.code };
      taken++;
    }
  }
  if (!dry) {
    store.source = 'SIGA journey planner (patternGeometry) where a pattern fits, else OSRM (router.project-osrm.org), OpenStreetMap contributors (ODbL)';
    writeFileSync(file, JSON.stringify(store, null, 1));
  }
  console.log(`SIGA shapes: new ${taken}, unchanged ${kept}, no fitting pattern ${none} ${JSON.stringify(reasons)}`);
}
