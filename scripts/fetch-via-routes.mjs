// Road geometry through the "Via X" places of a stretch, so the route line on the map really passes them (Santana -> Ilha -> São Jorge)
// instead of running straight past. For every (line, note, direction, stop the places follow) the stretch of the SIGA / OSRM polyline between
// that stop and the next one with a position is replaced by an OSRM route stop -> place(s) -> stop. Needs a built public/data/schedules.json.
// Output: data/via-routes.json (committed); build:data attaches the entries whose places did not move as `line.viaRoutes`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { viaEntries, offRuns, placesSig, routeKey, skipPairs, skipKey, skipSig } from './lib-via.mjs';
import { haversineKm, localSq } from '../shared/geo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.OSRM_URL ?? 'https://router.project-osrm.org';
const STOP_RADIUS_M = 200;
const PLACE_RADIUS_M = 400;
const hav = haversineKm;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (s) => s.lat !== undefined && s.lon !== undefined;


async function osrm(pts) {
  const coords = pts.map((x) => `${x.p[1]},${x.p[0]}`).join(';');
  const radiuses = pts.map((x) => x.r).join(';');
  const url = `${BASE}/route/v1/driving/${coords}?overview=full&geometries=geojson&continue_straight=false&radiuses=${radiuses}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'madeira-timetables (offline PWA; build-time route fetch)' }, signal: AbortSignal.timeout(60_000) });
      const j = await res.json();
      if (j.code !== 'Ok') return null;
      return { pts: j.routes[0].geometry.coordinates.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]), km: j.routes[0].distance / 1000 };
    } catch {
      await sleep(3000 * (attempt + 1));
    }
  }
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = JSON.parse(readFileSync(path.join(ROOT, 'public', 'data', 'schedules.json'), 'utf8'));
  const file = path.join(ROOT, 'data', 'via-routes.json');
  const store = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { source: 'OSRM (router.project-osrm.org), OpenStreetMap contributors (ODbL)', routes: {} };
  const out = {};
  let fetched = 0;
  let kept = 0;
  const OFF_LINE_M = 300; // a stop further than this from the polyline is not matched to a vertex of it (a spur the polyline does not enter)
  const SPUR_M = 120; // a called stop further than this from the polyline (the map joins it by a dashed link beyond OFF_ROAD_MIN_M) gets a road of its own
  const nearest = (poly, p, from) => {
    let best = from;
    let bd = Infinity;
    for (let i = from; i < poly.length; i++) {
      const d2 = localSq(poly[i], p);
      if (d2 < bd) { bd = d2; best = i; }
    }
    return best;
  };
  /** index of each stop's vertex on the polyline, in driving order (a road passing the same place twice - a village loop - is matched at the right pass) */
  const stopIdx = (poly, d) => {
    let at = 0;
    return d.stops.map((x) => {
      if (x.lat === undefined || x.lon === undefined) return null;
      const i = nearest(poly, [x.lat, x.lon], at);
      // a stop far from the polyline (a spur the polyline does not enter) must not pull the later stops ahead
      if (hav(poly[i], [x.lat, x.lon]) * 1000 > OFF_LINE_M) return null;
      return (at = i);
    });
  };
  /** p is (still) a vertex of the polyline */
  const anchored = (poly, p) => localSq(poly[nearest(poly, p, 0)], p) < 1e-10;
  for (const line of data.lines) {
    if (!line.via) continue;
    for (const [code, places] of viaEntries(line)) {
      for (let di = 0; di < line.directions.length; di++) {
        const d = line.directions[di];
        const f = d.shapeId != null ? path.join(ROOT, 'public', 'data', 'shapes', `${d.shapeId}.json`) : null;
        if (!f || !existsSync(f)) continue;
        const poly = JSON.parse(readFileSync(f, 'utf8'));
        const groups = new Map(); // stop the places follow -> places in travel order
        for (const p of places) if (p.after[di] !== undefined) (groups.get(p.after[di]) ?? groups.set(p.after[di], []).get(p.after[di])).push(p);
        for (const [after, list] of groups) {
          if (list.every((p) => p.at?.[di] !== undefined)) list.sort((a, b) => a.at[di] - b.at[di]);
          const a = d.stops[after];
          const bIdx = d.stops.findIndex((s, i) => i > after && has(s));
          if (!has(a) || bIdx < 0) continue;
          const b = d.stops[bIdx];
          const key = `${line.id}|${routeKey(code, di, after)}`;
          const sig = placesSig(list);
          // a stored route is reused while the places did not move AND the polyline it replaces is still the one it was made for (its anchor points are vertices of it):
          // when the route of the direction was redrawn (a stop moved), the anchors no longer fit and the detour would silently not be drawn
          const old = store.routes[key];
          if (old?.sig === sig && anchored(poly, old.a) && anchored(poly, old.b)) { out[key] = old; kept++; continue; }
          let at = 0;
          let stopAt = null;
          for (let i = 0; i < d.stops.length && i <= bIdx; i++) {
            if (!has(d.stops[i])) continue;
            at = nearest(poly, [d.stops[i].lat, d.stops[i].lon], at);
            if (i === after) stopAt = { from: at };
            if (i === bIdx && stopAt) stopAt.to = at;
          }
          if (!stopAt || stopAt.to === undefined || stopAt.to <= stopAt.from) continue;
          const r = await osrm([{ p: [a.lat, a.lon], r: STOP_RADIUS_M }, ...list.map((p) => ({ p: [p.lat, p.lon], r: PLACE_RADIUS_M })), { p: [b.lat, b.lon], r: STOP_RADIUS_M }]);
          await sleep(400);
          // a detour is a few km longer than the road it replaces (5 km for every place it visits: out to a spur and back); much more means the router took another way round
          let own = 0;
          for (let i = stopAt.from + 1; i <= stopAt.to; i++) own += hav(poly[i - 1], poly[i]);
          if (r && r.km > own * 2.5 + 5 * list.length) { console.warn('skipped (route', r.km.toFixed(1), 'km vs', own.toFixed(1), 'km of the line)', line.number, code, di, after); continue; }
          if (!r) { console.warn('no route', line.number, code, di, after); continue; }
          out[key] = { sig, a: poly[stopAt.from], b: poly[stopAt.to], km: +r.km.toFixed(2), pts: r.pts };
          fetched++;
          console.log(line.number, code, 'dir', di, 'after', after, list.map((p) => p.name).join('+'), r.km.toFixed(1), 'km', r.pts.length, 'points');
        }
      }
    }
  }
  const MIN_SKIP_KM = 0.8; // shorter stretches are not worth a route
  const MIN_SAVING_KM = 0.4; // a skipped spur (Terra Chã on line 139) or a skipped loop of the road saves only a few hundred metres
  const MIN_STRAIGHT = 0.25; // below this the shape between the two stops is mostly a loop (e.g. 139: Encumeada before the tunnel stop, the shape goes up and back down)
  const MIN_LOOP_KM = 1; // a winding shape and a road under 1 km between its stops: the bus drives the village loop (Curral das Freiras), no shortcut
  // a called stop further than this from the polyline of its direction gets a road of its own (nearer ones are joined by a short link)
  const sameAt = (p, q) => localSq(p, q) < 1e-10;
  const SKIP_RULE = 10; // bump when the thresholds change: stored "not shorter" verdicts are then decided again
  // stretches that express trips skip: the road between the two stops they call at, when it is clearly shorter than the stopping trips' way
  // (Funchal -> Ribeira Brava on the expressway instead of through Câmara de Lobos and Estreito). Only a stretch of at least 0.8 km that the shortcut shortens by 0.4 km and 15 % is routed.
  for (const line of data.lines) {
    for (let di = 0; di < line.directions.length; di++) {
      const d = line.directions[di];
      const f = d.shapeId != null ? path.join(ROOT, 'public', 'data', 'shapes', `${d.shapeId}.json`) : null;
      if (!f || !existsSync(f)) continue;
      const poly = JSON.parse(readFileSync(f, 'utf8'));
      const at = stopIdx(poly, d);
      for (const [ia, ib] of skipPairs(d)) {
        const key = `${line.id}|${skipKey(di, ia, ib)}`;
        const sig = skipSig(d, ia, ib);
        const from = at[ia];
        const to = at[ib];
        if (from === null || to === null) continue;
        let own = 0;
        for (let i = from + 1; i <= to; i++) own += hav(poly[i - 1], poly[i]);
        // a loop or hairpin (the two stops lie close together although the road between them is long) is not a shortcut the bus could take
        if (to <= from || own < MIN_SKIP_KM) continue;
        const straight = hav(poly[from], poly[to]);
        const winding = straight < own * MIN_STRAIGHT; // the shape doubles back (stop order of the data, hairpins): only a much shorter road counts
        const old = store.routes[key];
        if (old?.sig === sig && !old.none && sameAt(poly[from], old.a) && sameAt(poly[to], old.b)) { out[key] = { ...old, ai: from, bi: to }; kept++; continue; }
        if (old?.sig === sig && old.none && old.shapeId === d.shapeId && old.v === SKIP_RULE) { out[key] = old; kept++; continue; }
        const r = await osrm([{ p: [d.stops[ia].lat, d.stops[ia].lon], r: STOP_RADIUS_M }, { p: [d.stops[ib].lat, d.stops[ib].lon], r: STOP_RADIUS_M }]);
        await sleep(400);
        if (!r) { console.warn('no route', line.number, 'skip', di, ia, ib); continue; }
        // not clearly shorter: the stopping trips drive the same road
        if (r.km > own - MIN_SAVING_KM || r.km > own * (winding ? 0.65 : 0.85) || (winding && r.km < MIN_LOOP_KM)) { out[key] = { sig, none: true, shapeId: d.shapeId, v: SKIP_RULE }; continue; }
        out[key] = { sig, a: poly[from], b: poly[to], ai: from, bi: to, km: +r.km.toFixed(2), pts: r.pts };
        fetched++;
        console.log(line.number, 'skip dir', di, d.stops[ia].name, '>', d.stops[ib].name, own.toFixed(1), 'km ->', r.km.toFixed(1), 'km', r.pts.length, 'points');
      }
    }
  }
  // trips that call at a stop the polyline of the direction does not pass (Jardim do Mar between Paúl do Mar and Estreito da Calheta): the road through it
  for (const line of data.lines) {
    for (let di = 0; di < line.directions.length; di++) {
      const d = line.directions[di];
      const f = d.shapeId != null ? path.join(ROOT, 'public', 'data', 'shapes', `${d.shapeId}.json`) : null;
      if (!f || !existsSync(f)) continue;
      const poly = JSON.parse(readFileSync(f, 'utf8'));
      const at = stopIdx(poly, d);
      for (const [ia, ib, w] of offRuns(d, poly, SPUR_M)) {
        const key = `${line.id}|${skipKey(di, ia, ib, w)}`;
        const sig = skipSig(d, ia, ib, w);
        const from = at[ia];
        const to = at[ib];
        if (from === null || to === null) continue;
        const loop = hav([d.stops[ia].lat, d.stops[ia].lon], [d.stops[ib].lat, d.stops[ib].lon]) < 0.3; // the same stop before and after the spur
        if (to < from || (to === from && !loop)) continue;
        const old = store.routes[key];
        if (old?.sig === sig && !old.none && sameAt(poly[from], old.a) && sameAt(poly[to], old.b)) { out[key] = { ...old, ai: from, bi: to }; kept++; continue; }
        if (old?.sig === sig && old.none && old.shapeId === d.shapeId && old.v === SKIP_RULE) { out[key] = old; kept++; continue; }
        let own = 0;
        for (let i = from + 1; i <= to; i++) own += hav(poly[i - 1], poly[i]);
        const r = await osrm([ia, ...w, ib].map((i) => ({ p: [d.stops[i].lat, d.stops[i].lon], r: STOP_RADIUS_M })));
        await sleep(400);
        // a route through an off-line stop that is absurdly long is a wrong position, not a road
        if (!r || r.km > Math.max(own * 2, 6)) { out[key] = { sig, none: true, shapeId: d.shapeId, v: SKIP_RULE }; if (!r) console.warn('no route', line.number, 'spur', di, ia, w.join(','), ib); continue; }
        out[key] = { sig, a: poly[from], b: poly[to], ai: from, bi: to, km: +r.km.toFixed(2), pts: r.pts };
        fetched++;
        console.log(line.number, 'spur dir', di, [ia, ...w, ib].map((i) => d.stops[i].name).join(' > '), own.toFixed(1), 'km ->', r.km.toFixed(1), 'km', r.pts.length, 'points');
      }
    }
  }
  writeFileSync(file, JSON.stringify({ source: store.source, routes: out }));
  console.log('fetched', fetched, 'kept', kept);
}
