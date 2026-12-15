// The planner's search for one departure time, as a pure function of the network, the day's trips and the two picked places
// (the component only holds the form and shows the result).
import { metres } from '../../shared/geo.mjs';
import { CITY_PREFIX, PARISH_PREFIX, hubsNear, nearbyStopNodes, nodeIdsOfKeys, nodesNearPoint, parishCentre, resolveNodes, type Network, type Node, type Trip } from './network';
import { isPoiKey } from './places';
import type { Picked } from './plannerForm';
import { planRaptor } from './raptorAdapter';
import { direct as allDirect, leg, routeGuard, type Itinerary, type Plan } from './router';
import { walkTo } from './walk';

/** a picked stop also stands for the stops this many minutes away on foot */
const NEAR_STOP_MIN = 3;

/** straight-line reach (about 12 minutes on foot over winding roads) within which a transfer hub counts as a start of the journey */
const HUB_WALK_M = 650;

type Pt = { lat: number; lon: number };
/** the picked stop and the point to walk from / to when the bus boards / alights at another stop near it */
interface PickedStopEnd {
  pt: Pt;
  base: Set<number>;
}

export interface SearchResult {
  /** number of stops (nodes) found for the start and for the destination */
  A: number;
  B: number;
  /** a picked place with no stop within reach (its name) */
  missing: string | null;
  /** a picked place that needed the wider radius (its name) */
  far: string | null;
  ext: { from?: PickedStopEnd; to?: PickedStopEnd };
  plan: Plan;
}

/** A picked place (beach, hotel, viewpoint ...) stands for the stops within walking distance of it; a stop or an area for its own nodes. */
function nodesOf(net: Network, p: Picked) {
  if (isPoiKey(p.key) && p.pt) {
    const r = nodesNearPoint(net, p.pt.lat, p.pt.lon);
    return { ids: nodeIdsOfKeys(net, r.nodes.map((x) => x.node.key)), widened: r.widened, place: true, base: undefined, extra: undefined, at: undefined };
  }
  const ids = resolveNodes(net, p.text, p.key);
  // a picked stop: the stops a few minutes' walk away count too (the other side of the road is often named differently and has the
  // buses of the other direction); `base` = the picked stop itself, `extra` = those stops with the minutes to walk to them
  const base = new Set(ids);
  const extra = new Map<number, number>();
  const isStop = !!p.key && !p.pt && !p.key.startsWith(PARISH_PREFIX) && !p.key.startsWith(CITY_PREFIX) && !isPoiKey(p.key);
  const at = isStop ? [...base].map((id) => net.nodes[id]).find((n) => n.lat !== undefined && n.lon !== undefined) : undefined;
  if (at) {
    for (const [id, min] of nearbyStopNodes(net, base, NEAR_STOP_MIN)) extra.set(id, min);
    for (const id of extra.keys()) ids.add(id);
  }
  return { ids, widened: false, place: false, base, extra, at: at ? { lat: at.lat as number, lon: at.lon as number } : undefined };
}

/** a stop where a line starts counts as a centre stop of the town when a terminal or hub is this near (the Areeiro bus leaves from its own stop at the cable car) */
export const CITY_CENTRE_M = 1500;

/**
 * The stops of a whole town that stand for "the town" as a start or a destination: terminals, transfer hubs and the stops near them where a line
 * starts (as a start) or ends (as a destination); null when there are none to prefer.
 */
function cityCentre(net: Network, trips: Trip[], all: Set<number>, asEnd: boolean): Set<number> | null {
  const starts = new Set(trips.map((tr) => (asEnd ? tr.nodes[tr.nodes.length - 1] : tr.nodes[0])));
  const hubs = [...all].map((id) => net.nodes[id]).filter((n) => (n.terminal || n.transferHub) && n.lat !== undefined && n.lon !== undefined);
  const centre = new Set(hubs.map((n) => n.id));
  for (const id of all) {
    const n = net.nodes[id];
    if (!starts.has(id) || n.lat === undefined || n.lon === undefined) continue;
    if (hubs.some((h) => metres(h as Required<Node>, n as Required<Node>) <= CITY_CENTRE_M)) centre.add(id);
  }
  return centre.size && centre.size < all.size ? centre : null;
}

/**
 * A bus that boards at the preferred start (a terminal, the start of the line) is offered from there, not from a stop further along the same trip
 * that the search found because it leaves later with the same arrival: the traveller waits at the terminal where the bus starts. Only when the bus
 * has not left yet (`at`); itineraries that become the same ride are listed once.
 */
function boardAtStart(plan: Plan, pref: Set<number>, at: number): Plan {
  return reboard(plan, (it) => {
    const first = it.legs[0];
    const t = first.trip;
    for (let i = 0; i < first.fromPos; i++) {
      const time = t.times[i];
      if (time !== null && time >= at && pref.has(t.nodes[i])) return i;
    }
    return null;
  });
}

/** a stop that is only the centre of a settlement is not a place to wait for a bus when a real stop follows this near on the same trip */
const CENTROID_NEXT_M = 1000;
/** a line that serves a whole parish only at a stop other than its centre is offered as a direct bus only when that stop lies this close to the centre (Arco São Jorge 1.5 km from Cabanas yes; Poiso 18 km and Levada dos Tornos 2.6 km from Camacha no) */
const PARISH_EXTRA_M = 2000;

/**
 * "Funchal" or a whole parish as the start: a trip that begins at a mere centre of the settlement (the printed "Funchal" of line 503, position
 * "orientační poloha v obci") is boarded at the first real stop that follows, where the bus actually stops. A centre with no real stop within
 * reach after it (a village whose only known stop is the centre) stays: there is nothing better to show.
 */
function boardAtRealStop(net: Network, plan: Plan): Plan {
  return reboard(plan, (it) => {
    const first = it.legs[0];
    const t = first.trip;
    const here = net.nodes[t.nodes[first.fromPos]];
    if (!here.centroid || here.lat === undefined) return null;
    for (let i = first.fromPos + 1; i < first.toPos; i++) {
      const n = net.nodes[t.nodes[i]];
      if (t.times[i] === null || n.centroid || n.lat === undefined || n.lon === undefined) continue;
      return metres(here as Required<Node>, n as Required<Node>) <= CENTROID_NEXT_M ? i : null;
    }
    return null;
  });
}

const tripIds = new WeakMap<object, number>();
let tripCount = 0;
function tripId(t: object): number {
  let id = tripIds.get(t);
  if (id === undefined) tripIds.set(t, (id = ++tripCount));
  return id;
}

/** moves the boarding of the first leg to the position `pick` names (null = keep), lists itineraries that become the same ride once */
function reboard(plan: Plan, pick: (it: Itinerary) => number | null): Plan {
  const moveFirst = (it: Itinerary): Itinerary => {
    const first = it.legs[0];
    const i = pick(it);
    if (i === null) return it;
    const moved = { ...leg(first.trip, i, first.toPos), walkBefore: first.walkBefore };
    return { ...it, depart: moved.depart, legs: [moved, ...it.legs.slice(1)] };
  };
  const once = (list: Itinerary[]) => {
    const seen = new Set<string>();
    return list.filter((it) => {
      // a trip is identified by the trip itself: `times[0]` is null for a trip that does not call at the first stop of its direction,
      // so a key built from it merged different buses of one line (Seixal > Funchal at 00:30 lost the 12:30 and 14:40 of line 139)
      const key = it.legs.map((l) => `${tripId(l.trip)}/${l.fromPos}/${l.toPos}`).join('>');
      return !seen.has(key) && !!seen.add(key);
    });
  };
  const direct = once(plan.direct.map(moveFirst)).sort((a, b) => a.depart - b.depart || a.finish - b.finish);
  return { direct, transfers: once(plan.transfers.map(moveFirst)) };
}

/**
 * The connections from `from` to `to` leaving at `at` (minutes from midnight of the chosen day, may pass 24:00), among `trips`
 * (the day's trips after the type / operator filter). null while a field is empty.
 */
export function runSearch(net: Network, trips: Trip[], from: Picked, to: Picked, at: number, directOnly: boolean): SearchResult | null {
  const na = nodesOf(net, from);
  const nb = nodesOf(net, to);
  const A = na.ids;
  const B = nb.ids;
  if (!from.text.trim() || !to.text.trim()) return null;
  // walking from a picked start point: a bus counts only when it leaves after departAt + the walk to its stop
  let walkIn: Map<number, number> | undefined;
  if (na.extra?.size) walkIn = new Map(na.extra);
  if (from.pt) {
    // a terminal within walking reach is a boarding point too: leaving from there beats a one-stop city hop to it
    for (const hub of hubsNear(net, from.pt.lat, from.pt.lon, HUB_WALK_M)) A.add(hub.id);
    walkIn = new Map();
    for (const id of A) {
      const w = walkTo(from.pt, net.nodes[id]);
      if (w) walkIn.set(id, w.min);
    }
  }
  // walking to a picked destination point: the stop where one arrives first counts, bus arrival + walk
  let walkOut: Map<number, number> | undefined;
  if (nb.extra?.size) walkOut = new Map(nb.extra);
  if (to.pt) {
    walkOut = new Map();
    for (const id of B) {
      const w = walkTo(to.pt, net.nodes[id]);
      if (w) walkOut.set(id, w.min);
    }
  }
  // "Funchal" as a whole town as the start or the destination: its centre (terminals, hubs, and the stops where a line starts near them), not the first stop on the
  // edge of the town; a whole parish ("Camacha (all stops)") as the start or the destination: its centre, not the first roadside pole of the border.
  // The other stops are used only when nothing connects the preferred ones. One search in the usual case (each run is expensive on a phone).
  const cityStart = !from.pt && !!from.key?.startsWith(CITY_PREFIX);
  const centreOf = (p: Picked, ids: Set<number>) => {
    if (p.pt || !p.key?.startsWith(PARISH_PREFIX)) return null;
    const c = new Set([...parishCentre(net, p.key)].filter((id) => ids.has(id)));
    return c.size && c.size < ids.size ? c : null;
  };
  const cityEnd = !to.pt && !!to.key?.startsWith(CITY_PREFIX);
  const prefA = cityStart ? cityCentre(net, trips, A, false) : centreOf(from, A);
  const prefB = cityEnd ? cityCentre(net, trips, B, true) : centreOf(to, B);
  const tries: [Set<number>, Set<number>][] = [[prefA ?? A, prefB ?? B]];
  if (prefA && prefB) tries.push([A, prefB]);
  if (prefA || prefB) tries.push([A, B]);
  let found = planRaptor(net, trips, tries[0][0], tries[0][1], at, walkIn, walkOut);
  let started = tries[0][0];
  for (const [x, y] of tries.slice(1)) {
    if (found.direct.length || found.transfers.length) break;
    found = planRaptor(net, trips, x, y, at, walkIn, walkOut);
    started = x;
  }
  if (prefA && started === prefA) found = boardAtStart(found, prefA, at);
  if (!from.pt && (cityStart || from.key?.startsWith(PARISH_PREFIX))) found = boardAtRealStop(net, found);
  // "Funchal" as a whole town: a connection that rides within the town to board the next bus at a stop of the town is just that bus
  // (offered as it is, from its own start); the traveller chose any stop of the town as the start
  if (cityStart) {
    found = { ...found, transfers: found.transfers.filter((it) => !A.has(it.legs[1].trip.nodes[it.legs[1].fromPos])) };
  }
  // A whole parish prefers its centre (above), but it is still the whole parish: a line that serves the parish only at another of its stops (line 6 at "Arco
  // São Jorge", while the centre chosen was "Cabanas") is a direct bus too. The next bus of every such line joins the list, as the stop search would show it.
  // (a whole municipality likewise, Funchal excepted: for the capital the centre is the point, a bus from a suburb is not "from Funchal")
  const isWhole = (p: Picked) => !p.pt && (!!p.key?.startsWith(PARISH_PREFIX) || (!!p.key?.startsWith(CITY_PREFIX) && p.key !== `${CITY_PREFIX}Funchal`));
  const wholeStart = isWhole(from);
  const wholeEnd = isWhole(to);
  if ((wholeStart || wholeEnd)) {
    // the stops of a parish near its centre: a stop 18 km up the mountain (Poiso in Camacha) is not where "Camacha" is
    const nearCentre = (ids: Set<number>, centre: Set<number> | null) => {
      if (!centre) return ids;
      const c = [...centre].map((i) => net.nodes[i]).filter((n) => n.lat !== undefined);
      const near = new Set([...ids].filter((i) => centre.has(i) || c.some((n) => net.nodes[i].lat !== undefined && metres({ lat: net.nodes[i].lat!, lon: net.nodes[i].lon! }, { lat: n.lat!, lon: n.lon! }) <= PARISH_EXTRA_M)));
      return near.size ? near : ids;
    };
    const S = wholeStart ? nearCentre(A, prefA) : started;
    const E = wholeEnd ? nearCentre(B, prefB) : prefB ?? B;
    const listed = new Set(found.direct.flatMap((it) => [it.legs[0].trip.line.id, ...(it.legs[0].also ?? []).map((x) => x.line.id)]));
    const extra: Itinerary[] = [];
    for (const it of allDirect(trips, S, E, at, walkIn, walkOut, routeGuard(net, S, E))) {
      const id = it.legs[0].trip.line.id;
      if (listed.has(id) || it.depart > at + 1440) continue;
      listed.add(id);
      extra.push(it);
    }
    if (extra.length) found = { ...found, direct: [...found.direct, ...extra].sort((a, b) => a.depart - b.depart || a.finish - b.finish) };
  }
  const missing = na.place && A.size === 0 ? from.text : nb.place && B.size === 0 ? to.text : null;
  const far = na.widened ? from.text : nb.widened ? to.text : null;
  return {
    A: A.size,
    B: B.size,
    missing,
    far,
    ext: { from: na.at && na.base ? { pt: na.at, base: na.base } : undefined, to: nb.at && nb.base ? { pt: nb.at, base: nb.base } : undefined },
    plan: directOnly ? { ...found, transfers: [] } : found,
  };
}
