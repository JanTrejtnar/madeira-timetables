// Manual stop positions (data/stop-overrides.json) that win over every automatic source.
import { keyOf } from './lib-coords.mjs';
import { metres } from '../shared/geo.mjs';

/** Applies the overrides to every matching stop; returns the number of stops changed. */
export function applyOverrides(lines, file) {
  const list = (file.overrides ?? []).map((o) => ({ ...o, key: keyOf(o.name) }));
  let n = 0;
  for (const l of lines) {
    for (const d of l.directions) {
      for (const s of d.stops) {
        const k = keyOf(s.name);
        const i = d.stops.indexOf(s);
        const prev = d.stops[i - 1] ? keyOf(d.stops[i - 1].name) : null;
        const next = d.stops[i + 1] ? keyOf(d.stops[i + 1].name) : null;
        const near = [prev, next].filter(Boolean);
        // `before` / `after`: the position belongs to one direction of travel only - the stop stands after one of the names in
        // `before` or ahead of one of the names in `after` (a terminus has only one neighbour, so either may match)
        const sideOk = (x) => !x.before && !x.after ? true : (prev && x.before?.some((a) => keyOf(a) === prev)) || (next && x.after?.some((a) => keyOf(a) === next));
        const o = list.find((x) => x.key === k && (!x.lines || x.lines.includes(l.number) || (l.splitFrom && x.lines.includes(l.splitFrom))) && (!x.adjacent || x.adjacent.some((a) => near.includes(keyOf(a)))) && sideOk(x));
        if (!o) continue;
        for (const f of ['approx', 'isEstimatedLocation']) delete s[f];
        const precision = o.locationPrecision ?? 'exact';
        // an exact override is an official position; anything else stays flagged as approximate
        Object.assign(s, { lat: o.lat, lon: o.lon, source: 'override', locationPrecision: precision, ...(precision !== 'exact' ? { approx: true } : {}), ...(o.osmNode ? { osmNode: o.osmNode } : {}) });
        n++;
      }
    }
  }
  return n;
}

/**
 * Funchal has one bus terminal per operator / sub-network (file.funchalTerminals): the Funchal end (first or last stop, name
 * starting with "Funchal") of a listed line is moved to its terminal. Returns the number of stops moved.
 */
export function applyFunchalTerminals(lines, file) {
  const byLine = new Map();
  for (const g of file.funchalTerminals?.groups ?? []) for (const n of g.lines) byLine.set(n, g);
  let n = 0;
  for (const l of lines) {
    const g = byLine.get(l.number);
    if (!g) continue;
    for (const d of l.directions) {
      for (const s of [d.stops[0], d.stops.at(-1)]) {
        if (!s || !keyOf(s.name).startsWith('funchal')) continue;
        for (const f of ['approx', 'isEstimatedLocation']) delete s[f];
        Object.assign(s, { lat: g.lat, lon: g.lon, source: 'override', locationPrecision: 'exact', terminal: g.id });
        n++;
      }
    }
  }
  return n;
}

const WALK_M_PER_MIN = 70;
/**
 * Walking links between the Funchal terminals (file.funchalTerminals.walks): `minutes` is a floor, the straight-line distance at 70 m
 * per minute raises it, so the planner never lets a far terminal count as next door. Returns [{a, b, min}].
 */
export function terminalWalks(file) {
  const groups = new Map((file.funchalTerminals?.groups ?? []).map((g) => [g.id, g]));
  const out = [];
  for (const w of file.funchalTerminals?.walks?.links ?? []) {
    const a = groups.get(w.a);
    const b = groups.get(w.b);
    if (!a || !b) throw new Error(`funchalTerminals.walks: unknown terminal ${!a ? w.a : w.b}`);
    const m = metres(a, b);
    out.push({ a: w.a, b: w.b, min: Math.max(w.minutes, Math.ceil(m / WALK_M_PER_MIN)) });
  }
  return out;
}
