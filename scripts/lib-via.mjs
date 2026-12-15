// "Via X" notes of a timetable ("a" = "Via Aeroporto") name a place the bus really calls at on those trips only. This step
// resolves X to a position and finds where in each direction the stop belongs (between which two stops of the list).
// The app then inserts it for the trips that carry the note. Not a stop: "Via Rápida" / "VR" (motorway), which stays a label.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { keyOf, tokens } from './lib-coords.mjs';
import { buildOsmIndex, namedPlaces } from './lib-osm.mjs';
import { areaOf } from './lib-areas.mjs';
import { haversineKm, localSq } from '../shared/geo.mjs';

const hav = haversineKm;
const has = (s) => s.lat !== undefined && s.lon !== undefined;
const MAX_DETOUR_KM = 1.5; // the place must lie this close to the straight way between its neighbouring stops
const MAX_DETOUR_MANUAL_KM = 3; // hand-placed positions are place centres, not stops: more slack
const SAME_STOP_KM = 0.2; // closer than this to a listed stop: the stop is already in the list

/**
 * Place names of a "Via X" note: one per segment, split at commas and "e" ("Via Ilha e St. António", "Via Fajã dos Cardos - Eira do Serrado", "Via Cº Chão, Silveira,
 * A. Marques e Ilha"). null for anything that is not a plain list of places ("Via Rápida", street lists, school-day rules).
 * Only a sentence that starts with "Via" counts ("Até Lº Galego. Via Ach. C. Gordo" -> Ach. C. Gordo).
 */
export function viaNames(text) {
  const m = /(?:^|\.\s+)via\s+(.+)$/i.exec(text.normalize('NFC').trim());
  if (!m) return null;
  const rest = m[1].trim().replace(/\.$/, '');
  if (/[/();:0-9]/.test(rest) || /[a-zà-ÿ]{5,}\.\s/i.test(rest)) return null; // a longer sentence follows
  if (/r[aá]pida|expresso|escola|zona industrial/i.test(rest)) return null;
  const names = rest.split(/,|\s+e\s+|\s+-\s+/i).map((x) => x.trim()).filter(Boolean);
  return names.length && names.every((n) => n.length >= 3 && n.length <= 40) ? names : null;
}

/**
 * Where along the route polyline of a direction each positioned stop lies (index of the nearest point, never going back), so a place
 * can be assigned to the stretch of road it is nearest to; straight lines between two stops cannot tell which side of a loop it is on.
 */
function alongRoute(d, shapesDir) {
  const f = shapesDir && d.shapeId != null ? path.join(shapesDir, `${d.shapeId}.json`) : null;
  if (!f || !existsSync(f)) return null;
  const poly = JSON.parse(readFileSync(f, 'utf8'));
  const nearest = (p, from = 0) => {
    let best = from;
    let bd = Infinity;
    for (let i = from; i < poly.length; i++) {
      const d2 = localSq(poly[i], p);
      if (d2 < bd) { bd = d2; best = i; }
    }
    return best;
  };
  let at = 0;
  const stopAt = d.stops.map((s) => (has(s) ? (at = nearest([s.lat, s.lon], at)) : null));
  return { nearest, stopAt };
}

/** Every note text a line can carry on a trip: the legend codes and the free-text notes of hand-made transcriptions. */
function noteKeys(l) {
  const keys = new Map(Object.entries(l.notes ?? {}));
  for (const d of l.directions) {
    const lists = [...(d.trips ?? []).map((t) => t.notes), ...Object.values(d.departures).flat().map((x) => x.notes)];
    for (const n of lists.flat()) if (n && !keys.has(n) && /\bvia\b/i.test(n)) keys.set(n, n);
  }
  return keys;
}

/**
 * Sets `line.via[note] = [{ name, lat, lon, source, after: { dirIndex: stopIndex }, muni?, par? }, ...]` (in the printed order of the note)
 * for every resolvable place of a "Via X" note; `note` = legend code or, for free-text notes, the text itself. Returns the number of places.
 * `areas` (optional) adds the parish and municipality of each place so the planner groups it with the stops of its parish.
 */
export function addViaPlaces(lines, osm, osmPlaces, manual, report = null, areas = null, shapesDir = null) {
  const index = buildOsmIndex(osm, osmPlaces);
  let n = 0;
  for (const l of lines) {
    for (const [code, text] of noteKeys(l)) {
      const names = viaNames(text);
      if (!names) {
        if (report && /\bvia\b/i.test(text)) report.push({ line: l.number, code, text, status: /r[aá]pida|expresso/i.test(text) ? 'corridor' : 'not-a-place' });
        continue;
      }
      const found = [];
      for (const name of names) {
        const key = keyOf(name);
        const mans = [].concat(manual.places?.[key] ?? []);
        const cands = mans.length ? mans.map((m) => ({ p: [m.lat, m.lon], how: 'manual', max: m.maxDetourKm ?? MAX_DETOUR_MANUAL_KM, muni: m.muni, between: m.between })) : namedPlaces(index, name).map((c) => ({ ...c, max: MAX_DETOUR_KM }));
        if (!cands.length) {
          report?.push({ line: l.number, code, text, name, status: 'no-position' });
          continue;
        }
        const after = {};
        const at = {}; // position along the route polyline per direction: the physical order of the places of one stretch
        let best = null;
        let alreadyStop = false;
        let routed = false; // some direction that uses the note lists at least two stops with a position
        l.directions.forEach((d, di) => {
          const route = alongRoute(d, shapesDir);
          const used = d.trips?.some((t) => t.notes?.includes(code)) || Object.values(d.departures).some((list) => list.some((x) => x.notes?.includes(code)));
          if (!used) return;
          // the stops of the planner pattern are every stop the bus calls at: the place a note names is on this list (or, like Bemposta, the road does not enter it)
          if (d.stopsAuto) { alreadyStop = true; return; }
          // the place is already a stop of this direction
          const tk = tokens(key);
          if (d.stops.some((s) => tk.length && tk.every((w) => tokens(keyOf(s.name)).includes(w)))) { alreadyStop = true; return; }
          const pos = d.stops.map((s, i) => ({ s, i })).filter((x) => has(x.s));
          if (pos.length >= 2) routed = true;
          let pick = null;
          const fits = new Map(); // namesakes that lie on the way -> their best stretch; more than one place = ambiguous ("Centro Saúde"), not inserted
          for (const c of cands) {
            // planner stops carry other names than the printed Via note: a stop next to the place does not replace the named place
            if (!d.enrichedFrom && pos.some((x) => hav([x.s.lat, x.s.lon], c.p) < SAME_STOP_KM)) { fits.clear(); alreadyStop = true; break; }
            // a hand-placed spur names its stretch: the two consecutive stops (either order) it lies between
            if (c.between) {
              const k = pos.findIndex((x, j) => j + 1 < pos.length && pos[j + 1].i === x.i + 1 && [[x.s, pos[j + 1].s], [pos[j + 1].s, x.s]].some(([p, q]) => keyOf(p.name).includes(keyOf(c.between[0])) && keyOf(q.name).includes(keyOf(c.between[1]))));
              if (k >= 0) fits.set(c, { c, detour: 0, idx: pos[k].i, atIdx: route?.stopAt[pos[k + 1].i] ?? undefined });
              continue;
            }
            // with a route polyline the stretch is the one of the road the place is nearest to
            const hit = route ? route.nearest(c.p) : null;
            for (let k = 0; k + 1 < pos.length; k++) {
              if (hit !== null && !(route.stopAt[pos[k].i] <= hit && (hit <= route.stopAt[pos[k + 1].i] || k + 2 === pos.length))) continue;
              const a = [pos[k].s.lat, pos[k].s.lon];
              const b = [pos[k + 1].s.lat, pos[k + 1].s.lon];
              const detour = hav(a, c.p) + hav(c.p, b) - hav(a, b);
              if (detour <= c.max && (!fits.has(c) || detour < fits.get(c).detour)) fits.set(c, { c, detour, idx: pos[k].i });
            }
          }
          // namesakes in several municipalities (Silveira): the one in the line's own municipality
          const own = [...fits.keys()].filter((c) => c.muni && c.muni === l.municipality);
          if (fits.size === 1) pick = [...fits.values()][0];
          else if (own.length === 1) pick = fits.get(own[0]);
          if (!pick) return;
          after[di] = pick.idx;
          if (route) at[di] = pick.atIdx ?? route.nearest(pick.c.p); // a named stretch: after everything the road passes on the way to its end stop
          best = pick.c;
        });
        if (!best) {
          report?.push({ line: l.number, code, text, name, status: alreadyStop ? 'already-a-stop' : !routed ? 'no-stop-list' : 'off-route' });
          continue;
        }
        const man = mans.find((m) => m.lat === best.p[0] && m.lon === best.p[1]);
        const lat = +best.p[0].toFixed(6);
        const lon = +best.p[1].toFixed(6);
        const area = areas ? areaOf(areas, lat, lon) : null;
        report?.push({ line: l.number, code, text, name, status: 'resolved', how: best.how, ...(area?.parish ? { par: area.parish } : {}) });
        found.push({ name: man?.name ?? name, lat, lon, source: best.how === 'manual' ? 'manual' : 'osm', after, ...(Object.keys(at).length ? { at } : {}), ...(area?.muni ? { muni: area.muni } : {}), ...(area?.parish ? { par: area.parish } : {}) });
        n++;
      }
      if (found.length) (l.via ??= {})[code] = found;
    }
  }
  return n;
}

/**
 * The via notes of a line as [code, places] pairs, plus one pair per COMBINATION of notes a trip carries ("Via Gaula" + "Via Bemposta": code `a+b`, the places of both):
 * the trip calls at all of them, so its road runs through all, not through each note's own stretch (which overlap).
 */
export function viaEntries(line) {
  const out = Object.entries(line.via ?? {});
  const seen = new Set();
  for (const d of line.directions) {
    for (const t of d.trips ?? []) {
      const codes = [...new Set((t.notes ?? []).filter((n) => line.via?.[n]))].sort();
      const key = codes.join('+');
      if (codes.length < 2 || seen.has(key)) continue;
      seen.add(key);
      const all = codes.flatMap((c) => line.via[c]);
      out.push([key, all.filter((p, i) => all.findIndex((q) => q.lat === p.lat && q.lon === p.lon) === i)]);
    }
  }
  return out;
}

export const routeKey = (code, dir, after) => `${code}|${dir}|${after}`;
/** Identity of the places of a stretch: a stored road route is used only while they have not moved. */
export const placesSig = (places) => places.map((p) => `${p.lat},${p.lon}`).join(';');

/**
 * Stretches that some trips of a direction skip entirely: pairs [a, b] of stop indices (both with a position) that a trip calls at one after the
 * other with only skipped stops between them (a dash in the timetable). An express trip (VR) drives another road there than the stopping trips.
 */
export function skipPairs(d) {
  const pairs = new Map();
  const add = (prev, i) => {
    if (prev >= 0 && i - prev > 1 && has(d.stops[prev]) && has(d.stops[i])) pairs.set(`${prev}|${i}`, [prev, i]);
  };
  for (const t of d.trips ?? []) {
    let prev = -1;
    t.times.forEach((x, i) => {
      if (!x) return;
      add(prev, i);
      prev = i;
    });
  }
  // a line that prints only departures (Rodoeste 7): its express departures (`d.express`, data/express-rules.json) call at the ends and the kept stops only
  const e = d.express;
  if (e && !(d.trips ?? []).length) {
    const n = d.stops.length;
    let prev = -1;
    for (let i = 0; i < n; i++) {
      if (i > 0 && i < n - 1 && !((e.fromIdx !== undefined && i >= e.fromIdx) || (e.toIdx !== undefined && i <= e.toIdx))) continue;
      add(prev, i);
      prev = i;
    }
  }
  return [...pairs.values()];
}
/** `w`: indexes of the stops the road runs through between a and b (a spur the line's polyline does not enter); none for a plain skipped stretch */
export const skipKey = (dir, a, b, w = []) => `skip|${dir}|${a}|${b}${w.length ? `|${w.join(',')}` : ''}`;
/** Identity of a skipped stretch: a stored road route is used only while its end stops (and the stops between them it runs through) have not moved. */
export const skipSig = (d, a, b, w = []) => [a, ...w, b].map((i) => `${d.stops[i].lat},${d.stops[i].lon}`).join(';');

/**
 * Stretches of trips that call at a stop the polyline of the direction does not pass (the polyline follows the stops most trips call at; "Jardim do Mar" lies on a
 * coast road of its own beside the plateau road through Raposeira): [a, b, w] = the called stop before, the called stop after, and the off-polyline called stops between.
 * `farM`: how far from the polyline a stop counts as off it.
 */
export function offRuns(d, poly, farM = 150) {
  const near = (s) => {
    let best = Infinity;
    for (const p of poly) { const m = haversineKm([s.lat, s.lon], p) * 1000; if (m < best) best = m; }
    return best;
  };
  const off = d.stops.map((s) => (has(s) ? null : undefined));
  d.stops.forEach((s, i) => { if (has(s)) off[i] = near(s) > farM; });
  const runs = new Map();
  for (const t of d.trips ?? []) {
    const called = [];
    t.times.forEach((x, i) => { if (x && has(d.stops[i])) called.push(i); });
    for (let k = 0; k < called.length; k++) {
      if (!off[called[k]]) continue;
      let e = k;
      while (e + 1 < called.length && off[called[e + 1]]) e++;
      if (k > 0 && e + 1 < called.length) runs.set(`${called[k - 1]}|${called[e + 1]}|${called.slice(k, e + 1).join(',')}`, [called[k - 1], called[e + 1], called.slice(k, e + 1)]);
      k = e;
    }
  }
  return [...runs.values()];
}

/**
 * `line.viaRoutes[code|dir|after] = { a, b, pts }`: the road route through the via places of a stretch (data/via-routes.json,
 * `npm run fetch:via-routes`), replacing the polyline between its points nearest to a and b on the map. Entries of moved places are dropped.
 */
export function attachViaRoutes(lines, store) {
  let n = 0;
  for (const l of lines) {
    for (const [code, places] of viaEntries(l)) {
      l.directions.forEach((d, di) => {
        const groups = new Map();
        for (const p of places) if (p.after[di] !== undefined) (groups.get(p.after[di]) ?? groups.set(p.after[di], []).get(p.after[di])).push(p);
        for (const [after, list] of groups) {
          if (list.every((p) => p.at?.[di] !== undefined)) list.sort((a, b) => a.at[di] - b.at[di]);
          const e = store.routes?.[`${l.id}|${routeKey(code, di, after)}`];
          if (!e || e.sig !== placesSig(list)) continue;
          (l.viaRoutes ??= {})[routeKey(code, di, after)] = { a: e.a, b: e.b, pts: e.pts };
          n++;
        }
      });
    }
    l.directions.forEach((d, di) => {
      for (const key of Object.keys(store.routes ?? {})) {
        const m = key.startsWith(`${l.id}|skip|${di}|`) ? /^\d+\|skip\|\d+\|(\d+)\|(\d+)(?:\|([\d,]+))?$/.exec(key) : null;
        if (!m) continue;
        const a = +m[1];
        const b = +m[2];
        const w = m[3] ? m[3].split(',').map(Number) : [];
        const e = store.routes[key];
        if (!e || e.none || !d.stops[a] || !d.stops[b] || w.some((i) => !d.stops[i]) || e.sig !== skipSig(d, a, b, w)) continue;
        (l.viaRoutes ??= {})[key.slice(String(l.id).length + 1)] = { a: e.a, b: e.b, ...(e.ai !== undefined ? { ai: e.ai, bi: e.bi } : {}), pts: e.pts };
        n++;
      }
    });
  }
  return n;
}
