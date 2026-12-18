// Gives the terminal-only directions (timetables that print no stop list) the intermediate stops of the matching pattern of the SIGA
// journey planner (data/siga-patterns.json, `npm run enrich:stops`): the main pattern of the line between the two terminals. The planner is
// the source of truth for the stops; `npm run fetch:routes` then redraws the road line through them. Its median running times replace the distance estimate.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { stopDistances } from './lib-estimate.mjs';
import { metres as flatMetres, metresToSegment, norm } from '../shared/geo.mjs';
import { viaNames } from './lib-via.mjs';

/** one end must lie at a terminal (or carry its name); the other may be a few stops away (the Funchal terminals of the planner differ from ours) */
const NEAR_M = 1500;
const FAR_M = 4500;
const PINNED = {
  // [a name of the direction's ends, first stop code, last stop code] (in the direction of travel)
  201: [['vargem', '01705', '10011'], ['vargem', '10004', '01705'], ['frades', '01705', '13078'], ['frades', '13105', '01705']],
  // 154 on Sundays: Estreito 09:15 > Fontainhas runs "Estreito C.Lobos - Fontaínhas", Fontainhas 06:00 > Estreito runs "Fontaínhas - Estreito C.Lobos via Francelheira" (the planner's times equal the printed ones)
  // (both Fontainhas > Estreito patterns end at the same stops, so a pin may name the planner route too)
  154: [['estreito', '12906', '13014', 'Estreito C.Lobos - Fontaínhas'], ['estreito', '13015', '12906', 'Fontaínhas - Estreito C.Lobos via Francelheira']],
};
/** a stop of a planner pattern counts as lying on the drawn route within this distance */
const ON_ROUTE_M = 400;
/** a terminal that is only a village centre moves to the planner stop its pattern ends at when that lies within this distance */
const SNAP_END_M = 1500;
/** ... or, when the planner stop is named otherwise, only this close */
const SNAP_NEAR_M = 250;
/** metres from a point { lat, lon } to a table row [id, lat, lon] */
const metres = (a, b) => flatMetres(a, { lat: b[1], lon: b[2] });
const fold = (s) => norm(String(s).replace(/\(.*?\)/g, ' '));
/** "Porto Moniz" matches "Porto Moniz (Piscinas)" / "Porto Moniz Centro": one name contains the other */
const sameName = (x, y) => {
  const a = fold(x);
  const b = fold(y);
  return a.length > 2 && b.length > 2 && (a === b || a.includes(b) || b.includes(a));
};

/** the planner lists line 27 (Preces - Caldeira) as 270 / 271 / 272 (the 2xx number of the other Rodoeste lines is not used for it) */
const EXTRA_KEYS = { 27: ['270', '271', '272'] };
/** Planner route numbers a line may be listed under: its own, the 2026 one, and the 200-series number of a one-digit Rodoeste line (3 <-> 203) and 154 -> 254. */
const keysOf = (line) =>
  [...new Set([...(line.number === '201' ? ['236'] : []), ...(EXTRA_KEYS[line.number] ?? []), line.number, line.newNumber, ...(line.splitFrom ? [line.splitFrom] : []), +line.number < 100 ? String(200 + +line.number) : null, /^2\d\d$/.test(line.number) ? String(+line.number - 200) : null].filter(Boolean))];

/** Share of the pattern's stops that lie within ON_ROUTE_M of the polyline. */
function onRoute(poly, codes, table) {
  let near = 0;
  for (const c of codes) if (poly.some((p) => metres({ lat: p[0], lon: p[1] }, table[c]) <= ON_ROUTE_M)) near++;
  return near / codes.length;
}

/**
 * The best planner pattern for a terminal-only direction. The planner (OTP dump) is the source of truth for the stops: the drawn
 * route only ranks the candidates and never vetoes one (our OSRM line may run along another road than the bus), since the route is
 * redrawn through the planner stops afterwards (`npm run fetch:routes`). A pattern qualifies when it runs from one terminal to the
 * other, in either orientation (a reversed one is flipped); under the line's own numbers one end may be a few km off, under any
 * other number (the planner renumbered some lines) both ends must be at the terminals.
 * Candidates rank by orientation, then by the planner's trips (the main variant) when the route is unreliable, then by overlap.
 * Returns { best, share, reversed } or { why }.
 */
export function pickPattern(l, d, poly, byLine, table) {
  const [a, b] = d.stops;
  const keys = keysOf(l);
  const own = keys.flatMap((k) => byLine[k] ?? []);
  const others = Object.entries(byLine).filter(([k]) => !keys.includes(k)).flatMap(([, ps]) => ps);
  let why = own.length ? 'ends far from the terminals' : 'no planner pattern under ' + keys.join('/');
  const ok = [];
  const scan = (pool, strict) => {
    for (const p of pool) {
      if (p.stops.length <= 2) continue;
      const sa = table[p.stops[0]];
      const sb = table[p.stops.at(-1)];
      for (const reversed of [false, true]) {
        const [first, last] = reversed ? [sb, sa] : [sa, sb];
        const da = metres(a, first);
        const db = metres(b, last);
        const atA = da <= NEAR_M || sameName(first[0], a.name);
        const atB = db <= NEAR_M || sameName(last[0], b.name);
        const closeA = da <= FAR_M || atA;
        const closeB = db <= FAR_M || atB;
        if (strict ? !(atA && atB) : !((atA && closeB) || (atB && closeA))) continue;
        ok.push({ p, reversed, share: poly ? onRoute(poly, p.stops, table) : 0, da, db });
      }
    }
  };
  scan(own, false);
  if (!ok.length) scan(others, true);
  if (!ok.length) return { why };
  // 201: Ponte dos Frades and the Cam. Ribeiro Real loop lie 200 m apart and the planner splits the line into five routes, so the busiest or the
  // closest pattern is not the right one; the patterns that run between the printed terminals are pinned by their end stops
  const pins = PINNED[l.number];
  if (pins) {
    const end = (c) => (c.reversed ? [c.p.stops.at(-1), c.p.stops[0]] : [c.p.stops[0], c.p.stops.at(-1)]);
    const pinned = ok.filter((c) => pins.some(([n, f, t, route]) => fold(d.from + ' ' + d.to).includes(n) && end(c)[0] === f && end(c)[1] === t && (!route || c.p.route === route)));
    if (pinned.length) ok.splice(0, ok.length, ...pinned);
  }
  // the main variant (most daily trips) wins over one-off school or combined runs; a forward pattern is preferred over a flipped one
  // only while it runs at least half as often as the busiest candidate
  ok.sort((x, y) => y.p.trips - x.p.trips || +x.reversed - +y.reversed || y.share - x.share || x.da + x.db - (y.da + y.db));
  const top = ok[0].p.trips;
  const pick = ok.find((c) => !c.reversed && c.p.trips * 2 >= top) ?? ok[0];
  ok.unshift(ok.splice(ok.indexOf(pick), 1)[0]);
  return { best: ok[0].p, share: ok[0].share, reversed: ok[0].reversed };
}

/** Mutates lines; returns the number of directions that got intermediate stops. `report` (optional) collects { line, dir, ok, why }. */
export function enrichStops(lines, root, report) {
  const shapesDir = path.join(root, 'data', 'shapes');
  const file = path.join(root, 'data', 'siga-patterns.json');
  if (!existsSync(file)) return 0;
  const { stops: table, lines: all } = JSON.parse(readFileSync(file, 'utf8'));
  let n = 0;
  for (const l of lines) {
    const claimed = claimedRoutes(l);
    const byLine = claimed.size ? Object.fromEntries(Object.entries(all).map(([k, ps]) => [k, ps.filter((p) => !claimed.has(p.route))])) : all;
    for (const [di, d] of l.directions.entries()) {
      if (!d.terminalsOnly || d.stops.length !== 2 || d.stops.some((s) => s.lat === undefined)) continue;
      const note = (ok, why) => report?.push({ line: l.number, dir: di, from: d.from, to: d.to, ok, why });
      const shape = d.shapeId == null ? null : path.join(shapesDir, `${d.shapeId}.json`);
      const poly = shape && existsSync(shape) ? JSON.parse(readFileSync(shape, 'utf8')) : null;
      const [a, b] = d.stops;
      const { best, why, share, reversed } = pickPattern(l, d, poly, byLine, table);
      if (!best) {
        note(false, why);
        continue;
      }
      const codes = reversed ? [...best.stops].reverse() : best.stops;
      const offsets = reversed ? [...best.offsets].reverse().map((o) => best.offsets.at(-1) - o) : best.offsets;
      const mid = codes.slice(1, -1).map((c) => ({ code: c, name: table[c][0], lat: table[c][1], lon: table[c][2], locationPrecision: 'exact' }));
      // a terminal that is only the middle of a village (OSM place) is moved to the planner stop the pattern really ends at: the bus does not drive
      // on to the centroid and back (154 Fontainhas: the road ends 500 m before the place); the printed name stays
      const snapped = (t, c) => (t.locationPrecision !== 'exact' && (sameName(table[c][0], t.name) ? metres(t, table[c]) <= SNAP_END_M : metres(t, table[c]) <= SNAP_NEAR_M) ? { ...t, code: c, lat: table[c][1], lon: table[c][2], locationPrecision: 'exact' } : t);
      let stops = [snapped(a, codes[0]), ...mid, snapped(b, codes.at(-1))];
      let offs = offsets;
      // the planner lists a terminus as two stops of one name (arrival and departure platform: Aeroporto 68207 + 68209): one stop is enough
      const pen = stops.length - 2;
      if (pen > 0 && sameName(stops[pen].name, stops.at(-1).name) && flatMetres(stops[pen], stops.at(-1)) <= 150) {
        stops.splice(pen, 1);
        offs = offs.filter((_, i) => i !== pen);
      }
      d.stops = stops;
      d.stopOffsets = offs;
      d.isEstimated = true;
      d.speedKmh = undefined;
      d.stopKm = undefined;
      d.enrichedFrom = 'siga-planner';
      note(true, `${codes.length} planner stops${reversed ? ' (pattern reversed)' : ''}, ${Math.round(share * 100)} % on the old route, ${best.trips} trips`);
      n++;
    }
  }
  return n;
}

/** Distances along the drawn route for the enriched directions (after their shapes are in place). */
export function enrichedKm(lines, shapesDir) {
  for (const l of lines) {
    for (const d of l.directions) {
      if (d.enrichedFrom !== 'siga-planner' || d.shapeId == null) continue;
      const f = path.join(shapesDir, `${d.shapeId}.json`);
      if (!existsSync(f)) continue;
      const dist = stopDistances(JSON.parse(readFileSync(f, 'utf8')), d.stops);
      if (!dist.some((x) => x.snapKm > 0.35)) d.stopKm = dist.map((x) => +x.km.toFixed(2));
    }
  }
}

/** Service code at the end of a planner trip id (`1:op2_201_0_1_1230_1259_0_UE`) -> day key. */
const DAY_OF = { UE: 'weekday', S: 'saturday', D: 'sunday' };

/**
 * A timetable that prints no departures for a direction (201 Funchal > Ponte dos Frades: "-----") gets the trips of the planner pattern
 * its stops came from (data/sources/siga/siga-otp-dump.json): the departure from the first stop, per weekday / Saturday / Sunday.
 * Printed times are never replaced: the planner trips only fill a direction without any, or (line 201) add the ones the PDF lacks. Returns the number of directions filled.
 */
export function addPlannerDepartures(lines, root) {
  const file = path.join(root, 'data', 'sources', 'siga', 'siga-otp-dump.json');
  if (!existsSync(file)) return 0;
  let patterns = null;
  let n = 0;
  for (const l of lines) {
    for (const d of l.directions) {
      // a direction without printed times is filled; on the lines listed in PINNED (201) the planner trips are added to the printed ones
      if (d.enrichedFrom !== 'siga-planner' || (l.number !== '201' && Object.values(d.departures).some((v) => v?.length))) continue;
      patterns ??= JSON.parse(readFileSync(file, 'utf8')).routes.flatMap((r) => r.patterns ?? []);
      // the pattern whose stop codes are the ones given to the direction (terminals aside)
      const mid = d.stops.slice(1, -1).map((s) => s.code).join(',');
      const p = patterns.find((x) => x.stops.slice(1, -1).map((s) => s.code).join(',') === mid);
      if (!p) continue;
      let added = 0;
      for (const tr of p.trips ?? []) {
        const day = DAY_OF[tr.gtfsId.split('_').pop()];
        const s = tr.stoptimes?.[0]?.scheduledDeparture;
        if (!day || s === undefined) continue;
        const t = `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
        const list = (d.departures[day] ??= []);
        if (list.some((x) => x.t === t)) continue;
        list.push({ t });
        added++;
      }
      for (const v of Object.values(d.departures)) v.sort((x, y) => x.t.localeCompare(y.t));
      if (added) {
        d.departuresFrom = 'siga-planner';
        n++;
      }
    }
  }
  return n;
}

/**
 * Lines whose directions the terminal match cannot place (994 Porto Santo: the PDF prints "Centro", "Calheta" and "Aeroporto" with no
 * destination) get the full stop list of a named planner route: [direction's printed start, route id of data/siga-patterns.json].
 * Runs before the routes are drawn. Returns the number of directions filled.
 */
const PINNED_ROUTES = {
  994: { CENTRO: 'Calheta0I', CALHETA: 'Calheta0V', AEROPORTO: 'CalhetaAI' },
};
export function pinPatternStops(lines, root) {
  const file = path.join(root, 'data', 'siga-patterns.json');
  if (!existsSync(file)) return 0;
  const { stops: table, lines: byLine } = JSON.parse(readFileSync(file, 'utf8'));
  let n = 0;
  for (const l of lines) {
    const pins = PINNED_ROUTES[l.number];
    if (!pins) continue;
    for (const d of l.directions) {
      const p = (byLine[l.number] ?? []).find((x) => x.route === pins[String(d.from).toUpperCase()]);
      if (!p || d.stops.length) continue;
      d.stops = p.stops.map((c) => ({ code: c, name: table[c][0].replace(/^Calheta término$/, 'Calheta (Porto Santo)'), lat: table[c][1], lon: table[c][2], locationPrecision: 'exact' }));
      d.stopOffsets = p.offsets;
      d.isEstimated = true;
      d.enrichedFrom = 'siga-planner';
      n++;
    }
  }
  return n;
}

/**
 * Trips of a direction that follow another planner route get a direction of their own: 994 "Calheta" trips noted "a" (Termino Aeroporto)
 * continue from the centre to the airport (route CalhetaAV); the others end at the centre. Porto Santo 991 / 992 / 993: the trips noted
 * "a" / "e" run another route than the regular one (via the school, via Sítio Pé do Pico: the planner's EI / EV patterns, which have
 * their own end stops, e.g. 993 "a" ends at R da Ponta, not at Campo de Cima). Rules: direction start -> [{ note, route, to, from?, variant? }].
 * More rules for one note (991 "a": a loop via the school first, a loop via Camacha first) share the noted trips by their printed
 * departure time, which the planner dump gives for every pattern; the printed time wins when the planner's differs (993 07:30 / 07:40).
 * The main direction is enriched from the remaining patterns (`claimedRoutes`). Appended after the existing directions.
 * Run after pinPatternStops. Returns the number of directions added.
 */
const SPLIT_BY_NOTE = {
  994: { CALHETA: [{ note: 'a', route: 'CalhetaAV', to: 'AEROPORTO' }] },
  991: {
    CENTRO: [
      { note: 'a', route: 'CamachaEV', to: 'Centro', variant: 'Via Escola B+S Prof. Dr. Francisco de Freitas Branco, Camacha' },
      { note: 'a', route: 'CamachaEI', to: 'Centro', variant: 'Via Camacha, Escola B+S Prof. Dr. Francisco de Freitas Branco' },
    ],
  },
  992: {
    CENTRO: [{ note: 'e', route: 'Serra de ForaEI', to: 'Porto dos Frades' }],
    'SERRA DE FORA': [{ note: 'e', route: 'Serra de ForaEV', from: 'Porto dos Frades', to: 'Centro' }],
  },
  // 503 Boqueirão: "a" = De/Até Camacha (BI / BV; 16:30 with "c" is CI / CV, via Bairro Nogueira), "b" = via Ribeiro Serrão (AI / AV), "c" = via Bairro Nogueira (DI)
  503: {
    FUNCHAL: [
      { note: 'a', route: 'BoqueirãoBI', to: 'Camacha Shopping' },
      { note: 'a', route: 'BoqueirãoCI', to: 'Camacha Shopping', variant: 'De/Até Camacha, Via Bairro Nogueira' },
      { note: 'b', route: 'BoqueirãoAI', to: 'Fonte Almocreves' },
      { note: 'c', route: 'BoqueirãoDI', to: 'Fonte Almocreves' },
    ],
    'FONTE ALMOCREVES': [
      { note: 'a', route: 'BoqueirãoBV', from: 'Camacha', to: 'Funchal' },
      { note: 'a', route: 'BoqueirãoCV', from: 'Camacha', to: 'Funchal', variant: 'De/Até Camacha, Via Bairro Nogueira' },
      { note: 'b', route: 'BoqueirãoAV', to: 'Funchal' },
    ],
  },
  // 604 Camacha / Santa Cruz: "a" = via Ribeiro Serrão (AI / AV)
  604: {
    'CAMACHA SHOPPING': [{ note: 'a', route: 'Camacha / Sta CruzAI', to: 'Santa Cruz' }],
    'SANTA CRUZ': [{ note: 'a', route: 'Camacha / Sta CruzAV', to: 'Camacha Shopping' }],
  },
  // 553 Moinhos: the main pattern is "a" (via Garajau, AI / AV); "b" via Figueirinhas (BI / BV), "c" Vargem - Fontes only (EI), "d" Fontes - Vargem only (EV)
  553: {
    'FUNCHAL (FONTES)': [
      { note: 'b', route: 'MoinhosBI', to: 'Moinhos (Fontes)' },
      { note: 'c', route: 'Moinhos FontesEI', from: 'Vargem', to: 'Fontes' },
    ],
    'MOINHOS (FONTES)': [
      { note: 'b', route: 'MoinhosBV', to: 'Funchal (Fontes)' },
      { note: 'd', route: 'Moinhos FontesEV', from: 'Fontes', to: 'Caniço Shopping' },
    ],
  },
  // 525 Boqueirão: the trips "Até Achada" / "A" run to / from Achada (AI / AV: the Santa Cruz - Achada direction), "B" (De/Até Boqueirão) is a Boqueirão trip listed in the Achada column
  // (0V), "f" = via Fazenda (DV). `into` moves the trips to an existing direction instead of adding one; `alias` = the note as the PDF parser printed it (text, not the legend code)
  525: {
    'SANTA CRUZ': [{ note: 'A', alias: ['Até Achada', 'Ate Achada'], into: { from: 'SANTA CRUZ', to: 'ACHADA' } }],
    BOQUEIRÃO: [
      { note: 'A', into: { from: 'ACHADA', to: 'SANTA CRUZ' } },
      { note: 'f', route: 'BoqueirãoDV', to: 'Santa Cruz' },
    ],
    ACHADA: [{ note: 'B', into: { from: 'BOQUEIRÃO', to: 'SANTA CRUZ' } }],
  },
  // 220 Serra de Água: the 18:25 trip runs the planner's longer pattern (50 stops, to Volta do Riquinho), the others end at Ribeira do Poço (30 stops)
  220: { 'RIBEIRA BRAVA': [{ note: 'a', times: ['18:25'], count: 50, to: 'Volta do Riquinho', variant: 'Até Volta do Riquinho' }] },
  // 551 Assomada (Portinho): the one trip noted "a" (Sunday 07:40) runs only Portinho - Caniço Shopping (AV)
  551: { ASSOMADA: [{ note: 'a', route: 'Assomada (Portinho)AV', to: 'Caniço Shopping' }] },
  // 552 Eiras: "b" = via Zona Industrial (BI / BV)
  552: {
    FUNCHAL: [{ note: 'b', route: 'EirasBI', to: 'Eiras' }],
    EIRAS: [{ note: 'b', route: 'EirasBV', to: 'Funchal' }],
  },
  // 555 Ponta da Oliveira: the main pattern is "a" (via Garajau); "b" via Figueirinhas (BI / BV), "c" Zimbeiros - Caniço Shopping (CV); the express trips (Exp) keep the main direction (data/express-rules.json)
  555: {
    FUNCHAL: [{ note: 'b', route: 'Ponta da OliveiraBI', to: 'Ponta da Oliveira' }],
    'PONTA DA OLIVEIRA': [
      { note: 'b', route: 'Ponta da OliveiraBV', to: 'Funchal' },
      { note: 'c', route: 'Ponta da OliveiraCV', to: 'Caniço Shopping' },
    ],
  },
  // 701 Machico > Funchal: the main direction is the planner's all-stops pattern (AV: via Bemposta and Gaula, "b"); "a" = via Aeroporto runs 0V (airport, Gaula, no Bemposta);
  // the Saturday 14:25 trip "Até St. Cruz" runs CV (Machico - Av. 25 de Junho, Santa Cruz)
  701: {
    MACHICO: [
      { note: 'a', route: 'Machico0V', to: 'Funchal' },
      { note: 'Até St. Cruz', route: 'MachicoCV', to: 'Santa Cruz', variant: 'Até St. Cruz' },
    ],
  },
  993: {
    CENTRO: [{ note: 'a', route: 'Campo de CimaEI', to: 'R da Ponta' }],
    'CAMPO DE CIMA': [{ note: 'a', route: 'Campo de CimaEV', from: 'R da Ponta', to: 'Centro' }],
  },
};
/** planner route names a line's note rules take for themselves (they must not become the main direction's stops) */
const claimedRoutes = (l) => new Set(Object.values(SPLIT_BY_NOTE[l.number] ?? {}).flatMap((rs) => rs.map((r) => r.route).filter(Boolean)));
/** the planner calls the Porto Santo centre "Centro"; the app's name for it (data/terminals.json) is Vila Baleira */
const RENAMED_STOPS = { 99800: 'Vila Baleira', 99828: 'Calheta (Porto Santo)' };
let dumpTimes = null;
/** printed first-stop departure times of every trip of a planner route (days are not told apart: the CAM ids carry no calendar) */
function routeTimes(root, line, route) {
  if (!dumpTimes) {
    dumpTimes = new Map();
    const file = path.join(root, 'data', 'sources', 'siga', 'siga-otp-dump.json');
    if (existsSync(file)) {
      for (const r of JSON.parse(readFileSync(file, 'utf8')).routes) {
        for (const p of r.patterns ?? []) {
          const set = dumpTimes.get(`${r.shortName}|${r.longName}`) ?? new Set();
          for (const t of p.trips ?? []) {
            const s = t.stoptimes?.[0]?.scheduledDeparture;
            if (s !== undefined) set.add(`${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`);
          }
          dumpTimes.set(`${r.shortName}|${r.longName}`, set);
        }
      }
    }
  }
  return dumpTimes.get(`${line}|${route}`) ?? new Set();
}
/**
 * Timetables parsed as tables (SAM 525) carry `trips` next to `departures`: the trips that left a direction with their departures are taken out of it
 * (a copy per day is returned, the arrival time at the printed end stays unknown: the new pattern's offsets estimate it).
 */
function takeTrips(d, day, moved) {
  const out = [];
  for (const x of moved) {
    const i = (d.trips ?? []).findIndex((t) => t.days?.includes(day) && t.times[0] === x.t && (t.notes ?? []).join() === (x.notes ?? []).join());
    if (i < 0) continue;
    const t = d.trips[i];
    // the printed time of the end stop is unknown: expandWithPattern estimates the rest of the trip from the planner running times (`estLast`: the final arrival is an estimate)
    out.push({ ...t, days: [day], times: [t.times[0], ...t.times.slice(1).map(() => null)], estLast: true });
    if (t.days.length > 1) t.days = t.days.filter((v) => v !== day);
    else d.trips.splice(i, 1);
  }
  return out;
}
/** a trip's printed notes can be one cell with several letters ("a g" = via Aeroporto and via Gaula) */
const hasNote = (x, code) => x.notes?.some((c) => c === code || (/^[A-Za-z]{1,2}( [A-Za-z]{1,2})+$/.test(c) && c.split(' ').includes(code)));
export function splitDirectionsByNote(lines, root) {
  const file = path.join(root, 'data', 'siga-patterns.json');
  if (!existsSync(file)) return 0;
  const { stops: table, lines: byLine } = JSON.parse(readFileSync(file, 'utf8'));
  let n = 0;
  for (const l of lines) {
    const rule = SPLIT_BY_NOTE[l.number];
    if (!rule) continue;
    for (const d of [...l.directions]) {
      const rs = rule[String(d.from).toUpperCase()];
      if (!rs || !d.stops.length) continue;
      for (const r of rs) {
        if (r.into) {
          // trips of this note belong to an existing direction (same planner pattern): move them there, as the legend note
          const target = l.directions.find((x) => x !== d && String(x.from).toUpperCase() === r.into.from && String(x.to).toUpperCase() === r.into.to);
          if (!target) continue;
          const notes = [r.note, ...(r.alias ?? [])];
          for (const [day, list] of Object.entries(d.departures)) {
            const moved = list.filter((x) => x.notes?.some((c) => notes.includes(c)));
            if (!moved.length) continue;
            d.departures[day] = list.filter((x) => !moved.includes(x));
            if (!d.departures[day].length) delete d.departures[day];
            if (d.trips && target.trips) {
              const taken = takeTrips(d, day, moved).map((t) => ({ ...t, notes: [...new Set((t.notes ?? []).map((c) => (r.alias?.includes(c) ? r.note : c)))] }));
              target.trips.push(...taken);
              target.trips.sort((a, b) => a.times[0].localeCompare(b.times[0]));
            }
            const into = (target.departures[day] ??= []);
            into.push(...moved.map((x) => ({ ...x, notes: [...new Set(x.notes.map((c) => (r.alias?.includes(c) ? r.note : c)))] })));
            into.sort((a, b) => a.t.localeCompare(b.t));
          }
          n++;
          continue;
        }
        // `count` picks one of several patterns that share a route name (220), `times` limits the rule to the trips printed at those times
        const p = (byLine[l.number] ?? []).find((x) => (!r.route || x.route === r.route) && (!r.count || x.stops.length === r.count));
        if (!p) continue;
        // a note with several routes (991 "a"): a trip goes to the route that runs at its printed time
        const same = rs.filter((x) => x.note === r.note);
        const times = routeTimes(root, l.number, r.route);
        const takes = (x) => (r.times ? r.times.includes(x.t) : same.length === 1 || times.has(x.t));
        const departures = {};
        for (const [day, list] of Object.entries(d.departures)) {
          const moved = list.filter((x) => hasNote(x, r.note) && takes(x));
          if (!moved.length) continue;
          departures[day] = moved;
          d.departures[day] = list.filter((x) => !moved.includes(x));
          if (!d.departures[day].length) delete d.departures[day];
          if (d.trips) takeTrips(d, day, moved);
        }
        if (!Object.keys(departures).length) continue;
        const stops = p.stops.map((c) => ({ code: c, name: RENAMED_STOPS[c] ?? table[c][0].replace(/^Calheta término$/, 'Calheta (Porto Santo)'), lat: table[c][1], lon: table[c][2], locationPrecision: 'exact' }));
        const note = l.notes?.[r.note];
        const variant = r.variant ?? (l.number !== '994' && note ? note : d.variant);
        l.directions.push({ ...d, ...(r.from ? { from: r.from } : {}), to: r.to, variant, stops, stopOffsets: p.offsets, shapeId: null, shapeSource: undefined, terminalsOnly: undefined, trips: undefined, printedIdx: undefined, isEstimated: true, enrichedFrom: 'siga-planner', departures });
        n++;
      }
    }
  }
  return n;
}

/**
 * Directions whose timetable prints only a few timing points (96: Funchal, Estreito, the terminus) get the road's intermediate stops from
 * the planner pattern that runs the same road: the printed stops stay (anchors, with their printed times), the planner stops are inserted
 * between them and the trip gets an estimated time there (the planner's running times, scaled to the printed anchors). A trip that skips
 * an anchor (null time) is not served beyond its non-null anchors. Only the lines listed here, for the directions whose anchors all lie
 * near the pattern (within ANCHOR_FAR_M, in order); the others keep their stops. Run after the trips' estimated last arrival is set.
 * `printedIdx` of the direction lists the stops whose times are printed (the others are estimates). Returns { n, report }.
 */
const SPARSE = {
  96: { key: '296', route: 'Funchal - Jardim da Serra via Corticeiras', forward: 'Jardim Serra|via Corticeiras', reverse: 'Funchal|via Corticeiras' },
};
const ANCHOR_NEAR_M = 400;
const ANCHOR_FAR_M = 3000;
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const hhmm = (m) => String(Math.floor((m % 1440) / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
/**
 * Merges the stops of a planner pattern (`codes` with running-time `offsets`, in the direction's driving order) into the printed stops of direction `d`:
 * the printed stops are anchors (they keep their printed times), the planner stops between them are inserted with an estimated time. A trip gets
 * estimates only between two ADJACENT printed stops that both carry a time: a trip that skips a printed stop (an express bus on the motorway, the
 * "-" of the timetable) is not said to call at the stops of that stretch. `printedIdx` lists the stops with printed times.
 * Returns { ok, why }.
 */
function expandWithPattern(d, codes, offsets, table, bridge = false, minAdd = 0) {
  const planner = (c) => ({ code: c, name: table[c][0], lat: table[c][1], lon: table[c][2], locationPrecision: 'exact' });
  // anchor = a printed stop; its index in the pattern = the nearest planner stop (never going back)
  const anchors = [];
  let from = 0;
  for (const s of d.stops) {
    let best = null;
    codes.forEach((c, i) => {
      if (i < from) return;
      const m = metres(s, table[c]);
      if (!best || m < best.m) best = { i, m };
    });
    if (!best || best.m > ANCHOR_FAR_M) break;
    anchors.push({ ...best, stop: s, near: best.m <= ANCHOR_NEAR_M });
    from = best.i;
  }
  if (anchors.length !== d.stops.length) return { ok: false, why: 'a printed stop does not lie on the planner pattern' };
  const first = anchors[0];
  const last = anchors.at(-1);
  if (first.i >= last.i) return { ok: false, why: 'anchors in the wrong order' };
  // a printed stop that IS a planner stop (same code, or the same name within 250 m) is that stop; a terminal near a planner stop replaces it. A printed place name
  // in the middle (Estreito, Corticeiras) never deletes a real stop (a school, a church) and, like a stop off the pattern, is placed after the planner stop it is nearest to
  anchors.forEach((a, k) => {
    const c = codes[a.i];
    a.replace = (a.near && (k === 0 || k === anchors.length - 1)) || (a.stop.code && String(a.stop.code) === c) || (a.m <= 250 && sameName(a.stop.name, table[c][0]));
  });
  // a printed place in the middle that is no planner stop (VIA RÁPIDA on 107: a point on the expressway, 2 km from the next planner stop) is placed on the leg of the
  // pattern it lies on, not after the planner stop it is nearest to: that one may lie on the far side of it in the direction of travel
  anchors.forEach((a, k) => {
    if (a.replace || a.near || k === 0 || k === anchors.length - 1) return;
    const lo = Math.max(anchors[k - 1].i, a.i - 1);
    let bestI = a.i, bestM = Infinity;
    for (let j = lo; j <= a.i && j + 1 < codes.length; j++) {
      const pt = (c) => ({ lat: table[c][1], lon: table[c][2] });
      const m = metresToSegment(a.stop, pt(codes[j]), pt(codes[j + 1]));
      if (m < bestM) { bestM = m; bestI = j; }
    }
    a.i = bestI;
  });
  const items = [];
  anchors.forEach((a, k) => items.push({ stop: a.stop, off: offsets[a.i], i: a.i, k, order: a.replace ? 0 : k === 0 ? -1 : 1 }));
  codes.forEach((c, i) => {
    if (i <= first.i || i > last.i || anchors.some((a) => a.replace && a.i === i)) return;
    items.push({ stop: planner(c), off: offsets[i], i, order: 0 });
  });
  // two printed stops on the same planner stop (Madalena do Mar, Moledos) keep their printed order
  items.sort((x, y) => x.i - y.i || (x.k !== undefined && y.k !== undefined ? x.k - y.k : x.order - y.order));
  if (items[0].stop !== first.stop || items.at(-1).stop !== last.stop) return { ok: false, why: 'terminals not at the ends after merge' };
  if (items.length - d.stops.length < minAdd) return { ok: false, why: `the pattern adds only ${items.length - d.stops.length} stops` };
  for (let k = 1; k < items.length; k++) items[k].off = Math.max(items[k].off, items[k - 1].off);
  const printedAt = anchors.map((a) => items.findIndex((x) => x.stop === a.stop));
  for (const tr of d.trips) {
    let prev = -Infinity;
    let wrap = 0;
    const abs = new Array(printedAt.length).fill(null);
    printedAt.forEach((ix, k) => {
      if (!tr.times[k]) return;
      let m = mins(tr.times[k]) + wrap;
      if (m < prev) { wrap += 1440; m += 1440; }
      prev = m;
      abs[k] = { ix, m };
    });
    const out = new Array(items.length).fill(null);
    abs.forEach((a, k) => {
      if (!a) return;
      out[a.ix] = hhmm(a.m);
      const nx = bridge ? abs.slice(k + 1).find(Boolean) : abs[k + 1];
      if (!nx) return; // the next printed stop has no time: the trip does not call there, nor on the way to it (unless `bridge`: the stop is skipped, the road is not)
      const span = items[nx.ix].off - items[a.ix].off;
      for (let ix = a.ix + 1; ix < nx.ix; ix++) {
        if (bridge && printedAt.includes(ix)) continue; // a printed stop without a time: the trip skips it
        const f = span > 0 ? (items[ix].off - items[a.ix].off) / span : (ix - a.ix) / (nx.ix - a.ix);
        out[ix] = hhmm(Math.round(a.m + f * (nx.m - a.m)));
      }
    });
    // a trip whose end stop has no printed time but is flagged `estLast` (525 "Até Achada": only the departure is printed) runs the whole pattern: the planner's running times from its last printed stop
    const lastA = abs.findLast(Boolean);
    if (tr.estLast && lastA && !abs.at(-1) && lastA.ix < items.length - 1) {
      for (let ix = lastA.ix + 1; ix < items.length; ix++) out[ix] = hhmm(Math.round(lastA.m + items[ix].off - items[lastA.ix].off));
    }
    tr.times = out;
  }
  const lastEst = d.trips.some((t) => t.estLast);
  d.printedIdx = printedAt.filter((_, k) => !(lastEst && k === printedAt.length - 1));
  d.stops = items.map((x) => x.stop);
  d.stopsFrom = 'siga-planner';
  return { ok: true, why: `${d.stops.length} stops (${anchors.length} printed anchors, ${anchors.filter((a) => !a.near).length} of them off the pattern), ${d.trips.length} trips` };
}

/**
 * "VIA RÁPIDA" printed as a row of a table (107, 123) is the expressway across the island, not a stop: the bus does not stop there, it drives on it to the next
 * point. The row is dropped (its time column with it, `rowNotes` renumbered) so it is never a stop to board at, never a position on the map, and the planner
 * pattern fills the real stops of that stretch. Real stops that merely contain the words ("Viaduto Via Rapida", "Quinta Grande Via Rapida") stay.
 */
export function dropRoadMarkers(lines) {
  let n = 0;
  for (const l of lines) for (const d of l.directions ?? []) {
    const drop = new Set();
    d.stops?.forEach((s, i) => { if (i > 0 && i < d.stops.length - 1 && norm(s.name ?? '').replace(/\s+/g, ' ').trim() === 'via rapida') drop.add(i); });
    if (!drop.size) continue;
    const keep = (_, i) => !drop.has(i);
    d.stops = d.stops.filter(keep);
    const shift = (i) => i - [...drop].filter((x) => x < i).length;
    for (const t of d.trips ?? []) {
      if (t.times) t.times = t.times.filter(keep);
      if (t.rowNotes) t.rowNotes = Object.fromEntries(Object.entries(t.rowNotes).filter(([i]) => !drop.has(+i)).map(([i, v]) => [shift(+i), v]));
    }
    n += drop.size;
  }
  return n;
}

export function fillSparseStops(lines, root) {
  const file = path.join(root, 'data', 'siga-patterns.json');
  const report = [];
  if (!existsSync(file)) return { n: 0, report };
  const { stops: table, lines: byLine } = JSON.parse(readFileSync(file, 'utf8'));
  let n = 0;
  for (const l of lines) {
    const rule = SPARSE[l.number];
    if (!rule) continue;
    for (const [di, d] of l.directions.entries()) {
      if (!d.trips?.length || d.stops.length < 2 || d.stops.length > 5 || d.stopsFrom || d.enrichedFrom) continue;
      const note = (ok, why) => report.push({ line: l.number, dir: di, from: d.from, to: d.to, ok, why });
      if (d.stops.some((s) => s.lat === undefined)) { note(false, 'a printed stop has no position'); continue; }
      const forward = sameName(d.stops[0].name, 'Funchal');
      const reverse = sameName(d.stops.at(-1).name, 'Funchal');
      if (forward === reverse) { note(false, 'not a Funchal terminal direction'); continue; }
      const p = (byLine[rule.key] ?? []).find((x) => x.route === rule.route && x.headsign === (forward ? rule.forward : rule.reverse));
      if (!p) { note(false, 'no planner pattern'); continue; }
      const r = expandWithPattern(d, p.stops, p.offsets, table, true);
      note(r.ok, r.why);
      if (r.ok) n++;
    }
  }
  return { n, report };
}

/**
 * Every other direction with printed trips but only a few stops (SAM 702/703/704/20/53/825 …, the Rodoeste "locais de passagem" tables of 4, 6, 8, 80, 139,
 * 142 …) gets the stops of the planner pattern of the same line that runs through all its printed stops in order: the route and the stops come from the planner,
 * the times between the printed ones are estimates (`expandWithPattern`). Candidates are the patterns under the line's numbers, either way round (a reversed one is
 * flipped); the best is the one with the printed stops nearest to it, then the busiest. Lines listed in SPARSE keep their pinned rule.
 */
const AUTO_MEAN_M = 700;
/** timetable families whose printed stops are filled from the planner (`AUTO_FAMILIES=a,b` overrides it for experiments); directions whose trips carry a "Via X" note are left alone outside SAM */
const AUTO_FAMILIES = new Set((process.env.AUTO_FAMILIES ?? 'sam,passage,rowtables,manual').split(','));
const AUTO_PREFER = {
  '6:0': 'Funchal - Arco de São Jorge via Encumeada e Falca',
  '701:0': 'MachicoAV',
  // Dec 2026 dump: more trips per pattern (all service days) reshuffled the ties; these keep the pattern that runs the whole printed route (208 via the airport, 142 / 115 / 107 the long Estrada Regional pattern, not a school variant)
  '208:0': 'FaialAV',
  '142:0': 'Funchal - Ponta Pargo via Estrada Regional, Cabo Girão, Canhas, Arco Calheta e Vila da Calheta',
  '115:0': 'Paul do Mar - Funchal via Madalena do Mar, Estrada Regional e Fte. Rocha',
  '107:1': 'Fajã Ovelha - Funchal via Ribeira Funda, Escola Calheta, Canhas Via Rápida',
  '505:0': 'Santa Cruz-MoinhosBI',
};
export function fillAutoStops(lines, root) {
  const file = path.join(root, 'data', 'siga-patterns.json');
  const report = [];
  if (!existsSync(file)) return { n: 0, report };
  const { stops: table, lines: byLine } = JSON.parse(readFileSync(file, 'utf8'));
  let n = 0;
  for (const l of lines) {
    if (SPARSE[l.number] || !AUTO_FAMILIES.has(l.family)) continue;
    // the planner lists the lines under their 2026 numbers too (4 -> 304, 80 -> 380)
    const keys = [...new Set([...keysOf(l), ...(l.newNumbers ?? [])])];
    const pool = keys.flatMap((k) => byLine[k] ?? []);
    // "Via X" notes (Santana 56 / 103 / 138, Rodoeste 142 ...) name places only some trips drive through: those places are inserted per trip (lib-via), not all trips call at every stop of one planner pattern
    const viaCodes = new Set([...Object.entries(l.notes ?? {}).filter(([, t]) => viaNames(t)).map(([c]) => c)]);
    for (const [di, d] of l.directions.entries()) {
      if (!d.trips?.length || d.stops.length < 2 || d.stopsFrom || d.enrichedFrom || d.stopOffsets || d.plannerNumber || d.keepPrintedStops) continue;
      const note = (ok, why) => report.push({ line: l.number, dir: di, from: d.from, to: d.to, ok, why });
      if (l.family !== 'sam' && d.trips.some((t) => t.notes?.some((n) => viaCodes.has(n) || viaNames(n)))) { note(false, 'trips carry a "Via X" note'); continue; }
      if (d.stops.some((s) => s.lat === undefined)) { note(false, 'a printed stop has no position'); continue; }
      const cands = [];
      for (const p of pool) {
        if (p.stops.length < d.stops.length + 3) continue;
        for (const reversed of [false, true]) {
          const codes = reversed ? [...p.stops].reverse() : p.stops;
          let from = 0;
          let sum = 0;
          let ok = true;
          for (const s of d.stops) {
            let best = null;
            codes.forEach((c, i) => {
              if (i < from) return;
              const m = metres(s, table[c]);
              if (!best || m < best.m) best = { i, m };
            });
            if (!best || best.m > ANCHOR_FAR_M) { ok = false; break; }
            sum += best.m;
            from = best.i;
          }
          if (ok && sum / d.stops.length <= AUTO_MEAN_M) cands.push({ p, reversed, mean: sum / d.stops.length });
        }
      }
      if (!cands.length) { note(false, pool.length ? 'no planner pattern runs through the printed stops' : 'no planner pattern under ' + keys.join('/')); continue; }
      cands.sort((x, y) => Math.round(x.mean / 100) - Math.round(y.mean / 100) || y.p.trips - x.p.trips || +x.reversed - +y.reversed);
      // two planner patterns of one line can lie within a few metres of the same mean distance, so a stop position moved by another line flips the pick (line 6 Funchal > Arco São Jorge: the pattern that visits São Vicente in the order of the printed stops wins)
      const pref = AUTO_PREFER[`${l.number}:${di}`];
      if (pref) cands.sort((x, y) => +(y.p.route === pref) - +(x.p.route === pref));
      for (const c of cands) {
        const codes = c.reversed ? [...c.p.stops].reverse() : c.p.stops;
        const offsets = c.reversed ? [...c.p.offsets].reverse().map((o) => c.p.offsets.at(-1) - o) : c.p.offsets;
        const r = expandWithPattern(d, codes, offsets, table, false, 3);
        if (r.ok) { d.stopsAuto = true; note(true, `${c.p.route} (${c.p.headsign}${c.reversed ? ', reversed' : ''}): ${r.why}`); n++; break; }
        if (c === cands.at(-1)) note(false, r.why);
      }
    }
  }
  return { n, report };
}

/**
 * Trips that run on beyond the printed terminus. Line 3 (Rodoeste web sheet): trips noted "FG" start or end at Fajã das Galinhas, 1.2 km past
 * Castelejo. The sheet gives no stop list for that stretch, so the new direction is the main direction plus ONE appended stop, the official
 * SIGA stop of the same name (code 12927, used by lines 96 / 159 / 261 / 262); precision `name_match` (shown as an estimate), the stretch
 * and its time (distance x 1.4 / 20 km/h, at least 2 min) are derived. The printed time of a trip towards Funchal belongs to Castelejo
 * (header "PARTIDA CASTELEJO"), so it leaves Fajã das Galinhas that many minutes earlier. Run after the planner stops are in place.
 * Returns the number of directions added.
 */
const EXTEND_BY_NOTE = {
  // (none: line 3 "FG" = Fajã das Galinhas came from the Rodoeste site only; the SIGA table ends these trips at Castelejo and the app keeps the printed terminus)
};
const ROAD_FACTOR = 1.4;
const KMH = 20;
const shiftTime = (t, d) => {
  const m = (((+t.slice(0, 2) * 60 + +t.slice(3) + d) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
export function extendByNote(lines, root) {
  const file = path.join(root, 'data', 'siga-patterns.json');
  if (!existsSync(file)) return 0;
  const { stops: table } = JSON.parse(readFileSync(file, 'utf8'));
  let n = 0;
  for (const l of lines) {
    const rule = EXTEND_BY_NOTE[l.number];
    const row = rule && table[rule.code];
    if (!row) continue;
    for (const d of [...l.directions]) {
      const isFwd = String(d.from).toUpperCase() === rule.forward.from && String(d.to).toUpperCase() === rule.forward.to;
      const isBack = String(d.from).toUpperCase() === rule.back.from && String(d.to).toUpperCase() === rule.back.to;
      if ((!isFwd && !isBack) || d.stops.length < 3 || !d.stopOffsets) continue;
      const moved = {};
      for (const [day, list] of Object.entries(d.departures)) {
        const m = list.filter((x) => x.notes?.includes(rule.note));
        if (!m.length) continue;
        moved[day] = m;
        d.departures[day] = list.filter((x) => !x.notes?.includes(rule.note));
        if (!d.departures[day].length) delete d.departures[day];
      }
      if (!Object.keys(moved).length) continue;
      const end = isFwd ? d.stops.at(-1) : d.stops[0];
      const dt = Math.max(2, Math.round(((metres(end, row) * ROAD_FACTOR) / 1000 / KMH) * 60));
      const extra = { code: rule.code, name: rule.name, lat: row[1], lon: row[2], locationPrecision: 'name_match', approx: true };
      const dep = {};
      for (const [day, list] of Object.entries(moved)) dep[day] = isFwd ? list : list.map((x) => ({ ...x, t: shiftTime(x.t, -dt) }));
      const last = d.stopOffsets.at(-1);
      const nd = {
        ...d,
        from: isFwd ? d.from : rule.name,
        to: isFwd ? rule.name : d.to,
        stops: isFwd ? [...d.stops, extra] : [extra, ...d.stops],
        stopOffsets: isFwd ? [...d.stopOffsets, last + dt] : [0, ...d.stopOffsets.map((o) => o + dt)],
        shapeId: null,
        shapeRev: undefined,
        shapeSource: undefined,
        stopKm: undefined,
        departures: dep,
        extendedBy: { stop: rule.name, minutes: dt, derived: true },
      };
      l.directions.push(nd);
      n++;
    }
  }
  return n;
}

/**
 * Rodoeste prints a connection at Ribeira Brava as two columns of one table: the head runs from the origin to the hub ("Rª Brava" arrival) and a
 * tail starts at the hub a few minutes later ("Rª Brava" departure) and runs on to the end of the line. A head with no note is the same bus that
 * goes on (142 Funchal 15:05 > Rª Brava 16:20, then 16:30 > Ponta Pargo); a head of the via-rápida line (VR, "7+142 transb. Rª Brava") is another bus
 * the traveller changes to the tail at. Either way the printed sheet (rodoeste.com.pt locality PDFs) offers one journey Funchal > Ponta Pargo, but the
 * planner never changes onto the same line, so none of them could be found. Head and tail are joined into one trip here (every head with every tail
 * that departs the hub 0-30 min after it arrives, on the same days). Whether the traveller changes buses there is not guessed from the pieces ("VIA RÁPIDA" on one side only often means one bus that leaves the expressway): data/connections.json says so (`applyConnections`).
 * Only the directions listed here, only where the two stops at the hub carry the same name.
 */
const JOIN_AT_HUB = { 2004: [0, 1], 2013: [0], 2018: [0], 2019: [0, 1] };
const JOIN_MAX_WAIT = 30;
const toMin = (t) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
};
export function joinConnectionPieces(lines) {
  let n = 0;
  for (const l of lines) {
    for (const k of JOIN_AT_HUB[l.id] ?? []) {
      const d = l.directions[k];
      if (!d?.trips?.length) continue;
      const len = d.stops.length;
      const name = (i) => fold(typeof d.stops[i] === 'string' ? d.stops[i] : d.stops[i].name);
      const span = (t) => {
        const idx = t.times.flatMap((x, i) => (x ? [i] : []));
        return idx.length ? { first: idx[0], last: idx.at(-1) } : null;
      };
      const sp = d.trips.map(span);
      const heads = [];
      const tails = [];
      d.trips.forEach((t, i) => {
        const s = sp[i];
        if (!s) return;
        if (s.first === 0 && s.last < len - 2) heads.push(i);
        if (s.first >= 2 && s.last >= len - 3) tails.push(i);
      });
      const usedTail = new Set();
      const usedHead = new Set();
      const joined = new Map();
      for (const h of heads) {
        const hs = sp[h];
        const out = [];
        for (const tl of tails) {
          const ts = sp[tl];
          if (ts.first !== hs.last + 1 || name(hs.last) !== name(ts.first)) continue;
          const gap = toMin(d.trips[tl].times[ts.first]) - toMin(d.trips[h].times[hs.last]);
          if (gap < 0 || gap > JOIN_MAX_WAIT) continue;
          if (!d.trips[h].days.every((x) => d.trips[tl].days.includes(x))) continue;
          const th = d.trips[h];
          const tt = d.trips[tl];
          const notes = [...new Set([...(th.notes ?? []), ...(tt.notes ?? [])])];
          out.push({ ...tt, ...th, days: th.days, times: th.times.map((x, i) => (i <= hs.last ? x : tt.times[i])), notes: notes.length ? notes : undefined });
          usedTail.add(tl);
          usedHead.add(h);
        }
        if (out.length) joined.set(h, out);
      }
      if (!joined.size) continue;
      const trips = [];
      d.trips.forEach((t, i) => {
        if (joined.has(i)) trips.push(...joined.get(i));
        else if (!usedTail.has(i)) trips.push(t);
      });
      d.trips = trips;
      n += joined.size;
    }
  }
  return n;
}

/**
 * Connections the Rodoeste sheets print but the SIGA table of the line lacks. Line 142, weekdays 09:00 from Funchal: "7+142 - Rª BRAVA + PONTA PARGO (transb.
 * Rª Brava)" on rodoeste.com.pt (locality PDFs Ponta do Pargo, Canhas, Estrela Calheta ...: Funchal 09:00, Rª Brava 09:35, Estrela Calheta 10:55). It is the express 7
 * (35 min Funchal - Rª Brava, like every VR piece of this table) and then the bus of the 08:05 trip, which leaves Rª Brava at 09:35. The times from the hub on are those
 * of the 08:05 trip, nothing in them is changed; only the 09:00 and the hub arrival are new (derived: 35 min, not printed by SIGA).
 */
const ADD_CONNECTION = {
  2018: { dir: 0, days: ['weekday'], depart: '09:00', hubArrive: '09:35', via: '08:05', notes: ['VR', 'CR'], hub: 5 },
};
const CONNECTION_NOTE = {
  key: 'CR',
  text: 'viagem publicada em rodoeste.com.pt (carreira 7 via rápida + esta carreira, transbordo na Ribeira Brava); a hora de chegada à Ribeira Brava é derivada (35 min como nas viagens equivalentes), não consta do quadro SIGA',
};
export function addConnectionTrips(lines) {
  let n = 0;
  for (const l of lines) {
    const rule = ADD_CONNECTION[l.id];
    const d = rule && l.directions[rule.dir];
    if (!d?.trips) continue;
    const base = d.trips.find((t) => t.times[0] === rule.via && t.times.slice(rule.hub + 1).some(Boolean));
    if (!base || d.trips.some((t) => t.times[0] === rule.depart && t.days.some((x) => rule.days.includes(x)))) continue;
    const times = base.times.map((x, i) => (i === 0 ? rule.depart : i <= rule.hub ? (i === rule.hub ? rule.hubArrive : null) : x));
    d.trips.push({ days: rule.days, times, notes: rule.notes });
    d.trips.sort((a, b) => toMin(a.times.find(Boolean)) - toMin(b.times.find(Boolean)));
    for (const day of rule.days) {
      const list = (d.departures[day] ??= []);
      if (!list.some((e) => e.t === rule.depart)) {
        list.push({ t: rule.depart, notes: rule.notes });
        list.sort((a, b) => toMin(a.t) - toMin(b.t));
      }
    }
    l.notes = { ...l.notes, [CONNECTION_NOTE.key]: CONNECTION_NOTE.text };
    n++;
  }
  return n;
}

/**
 * "Via Rápida" (SIGA list id 4021, express Machico <-> Funchal) is a part of line 701 since the renumbering: the planner runs its trips as patterns of route 701.
 * The directions of the old PDF move into 701 (variant "Via Rápida", the printed times stay), the planner trips of those patterns that the PDF already prints
 * (same orientation, day and time) are dropped, and the old line disappears. Run after splitDirectionsByNote (the 701 note rules must not take the express trips).
 * Returns { moved, dropped }.
 */
export function mergeExpressInto701(lines) {
  const from = lines.find((l) => l.id === 4021);
  const into = lines.find((l) => l.id === 4001);
  if (!from || !into) return { moved: 0, dropped: 0 };
  const toFunchal = (d) => /machico/i.test(d.from);
  const printed = { true: {}, false: {} };
  for (const d of from.directions) {
    for (const [day, list] of Object.entries(d.departures)) for (const x of list) ((printed[toFunchal(d)][day] ??= new Set()).add(x.t));
  }
  const covers = (out, day, t) => {
    const days = day === 'weekday_school' || day === 'weekday_holiday' ? ['weekday', day] : [day];
    return days.some((k) => printed[out][k]?.has(t));
  };
  let dropped = 0;
  for (const d of into.directions) {
    if (!d.plannerNumber || !d.trips) continue;
    const out = toFunchal(d);
    d.trips = d.trips.map((t) => ({ ...t, days: t.days.filter((day) => !covers(out, day, t.times[0])) })).filter((t) => t.days.length || (dropped++, false));
    d.departures = {};
    for (const t of d.trips) for (const day of t.days) (d.departures[day] ??= []).push({ t: t.times[0] });
    for (const list of Object.values(d.departures)) list.sort((a, b) => a.t.localeCompare(b.t));
  }
  into.directions = into.directions.filter((d) => !d.plannerNumber || Object.keys(d.departures).length);
  for (const d of into.directions) if (d.plannerNumber) Object.assign(d, toFunchal(d) ? { from: 'Machico', to: 'Funchal' } : { from: 'Funchal', to: 'Machico' }, { variant: 'Via Rápida (SIGA planner)' });
  for (const d of from.directions) into.directions.push({ ...d, variant: 'Via Rápida' });
  into.notes = { ...from.notes, ...into.notes };
  lines.splice(lines.indexOf(from), 1);
  return { moved: from.directions.length, dropped };
}
