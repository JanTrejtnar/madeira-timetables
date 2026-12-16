// The bridge between the planner's types (Network, Trip, Itinerary) and the pure RAPTOR search in raptor.ts: turns the day's trips into
// the flat index, carries the router's rules over as hooks (anti-reversal, short hops, no U-turn onto the same line ...) and turns the
// journeys back into Itineraries for the UI. Not wired into the planner yet.
import { splitChanges } from './splitChanges';
import { dwellsAt, type Network, type Trip } from './network';
import {
  HUB_DETOUR_M, MAX_WAIT, MAX_WAIT_FALLBACK, MIN_TRANSFER, MIN_TRANSFER_ESTIMATED, TRANSFER_PENALTY,
  direct as allDirect, lastHop, leg, routeGuard, shortHop, type Itinerary, type Plan, type WalkIn, type WalkOut,
} from './router';
import { buildRaptorIndex, raptor, type RaptorHooks, type RaptorIndex, type RaptorJourney, type RaptorTrip } from './raptor';

/** A trip reduced to what the search needs: a wait at a stop (arrival row + departure row) is one call, calls without a time are gone. */
export interface CompactTrip extends RaptorTrip {
  /** row of the trip (`trip.nodes` / `trip.times`) of the arrival and of the departure at each call */
  arrRow: number[];
  depRow: number[];
}

export function compactTrip(trip: Trip): CompactTrip {
  const out: CompactTrip = { nodes: [], arr: [], dep: [], arrRow: [], depRow: [], estimated: trip.estimated };
  const nodes = out.nodes as number[];
  const arr = out.arr as number[];
  const dep = out.dep as number[];
  for (let i = 0; i < trip.nodes.length; ) {
    let end = i;
    while (dwellsAt(trip, end)) end++;
    // one stop, several rows: one gets off with the first printed time, the bus leaves with the last
    let a = -1;
    let d = -1;
    for (let r = i; r <= end; r++) {
      if (trip.times[r] === null) continue;
      if (a < 0) a = r;
      d = r;
    }
    if (a >= 0) {
      nodes.push(trip.nodes[i]);
      arr.push(trip.times[a] as number);
      dep.push(trip.times[d] as number);
      out.arrRow.push(a);
      out.depRow.push(d);
    }
    i = end + 1;
  }
  return out;
}

export interface Prepared {
  index: RaptorIndex;
  compact: CompactTrip[];
  /**
   * For a trip that is in the index: itself first, then the trips of other lines that run the very same bus (same calls, same times:
   * lines 6 and 139 share runs). The index holds one of them; which line the traveller is shown is decided when the itinerary is made.
   */
  aliases: number[][];
}

const NOTHING: RaptorTrip = { nodes: [], arr: [], dep: [], estimated: false };

const cache = new WeakMap<readonly Trip[], { net: Network; prepared: Prepared }>();

/** The index of a day's trips, built once per trips array (a new day / school switch / operator filter builds a new array). */
export function prepare(net: Network, trips: readonly Trip[]): Prepared {
  const hit = cache.get(trips);
  if (hit && hit.net === net) return hit.prepared;
  const compact = trips.map(compactTrip);
  const aliases: number[][] = trips.map(() => []);
  const first = new Map<string, number>();
  const indexTrips = compact.map((ct, i) => {
    const key = [ct.estimated ? 1 : 0, trips[i].nodes.join(), trips[i].times.join(), ct.arrRow.join(), ct.depRow.join()].join('|');
    const rep = first.get(key);
    if (rep === undefined) {
      first.set(key, i);
      aliases[i] = [i];
      return ct;
    }
    aliases[rep].push(i);
    return NOTHING;
  });
  // the group of a trip is its line: never back onto the same line right at the stop one got off. A bus that several lines run is of no
  // group (default), the line is chosen afterwards (toItinerary), so that it is not the line of the bus before or after.
  // The group is the line AND the way it calls: the 07:35 bus of line 6 that runs non-stop from São Vicente to Arco São Jorge and the 10:50 local bus of line 6 that
  // calls at Falca are not the bus one would have stayed on; a change from one to the other is a real way to Falca. Two trips of one line that call at the same stops
  // stay one group (getting off to wait for the next bus of the same kind is no journey).
  const kinds = new Map<string, number>();
  aliases.forEach((list, i) => {
    if (!list.length || !list.every((a) => trips[a].line.id === trips[i].line.id)) return;
    const t = trips[i];
    const key = `${t.line.id}|${t.dirIndex}|${t.nodes.filter((_, k) => t.times[k] !== null).join()}`;
    let g = kinds.get(key);
    if (g === undefined) kinds.set(key, (g = 1_000_000 + kinds.size));
    compact[i].group = g;
  });
  const footpaths: [number, number, number][] = [];
  for (const [from, list] of net.near) for (const { node, walk } of list) if (node !== from) footpaths.push([from, node, walk]);
  const prepared = { index: buildRaptorIndex({ stopCount: net.nodes.length, trips: indexTrips, footpaths }), compact, aliases };
  cache.set(trips, { net, prepared });
  return prepared;
}

export interface JourneyOptions {
  /** minutes after departAt in which a journey may start (default 180) */
  window?: number;
  /** longest wait at a transfer (default MAX_WAIT) */
  maxWait?: number;
  /** default 2 */
  maxTransfers?: number;
  /** at most this many departures are searched, the earliest (default: all of the window) */
  maxRuns?: number;
  /** search every departure from scratch (slow reference for tests) */
  independentRuns?: boolean;
  /** no "gets closer to the destination" test (the last resort when nothing is found, see `routeGuard`) */
  relaxed?: boolean;
  /** one run: the journeys for a traveller who leaves at departAt and takes the first buses that go (any time of the services' 48 hours) */
  earliestOnly?: boolean;
}

/**
 * Every journey worth offering (no other one leaves later, arrives earlier and changes less) as Itineraries, up to two transfers.
 * `walkIn` / `walkOut` as in `plan()`; the router's rules for what is not a sensible ride are applied as in `plan()`.
 */
export function raptorJourneys(net: Network, trips: readonly Trip[], from: Set<number>, to: Set<number>, departAt: number, walkIn?: WalkIn, walkOut?: WalkOut, opts: JourneyOptions = {}): Itinerary[] {
  if (!from.size || !to.size) return [];
  const { index, compact, aliases } = prepare(net, trips);
  const guard = routeGuard(net, from, to, opts.relaxed);
  const { closer } = guard;
  const hooks: RaptorHooks = {
    // the first bus must not head back into the starting area
    // (a transfer never goes back onto the same line: that is the group of a trip in the search itself)
    board: (trip, _stop, round) => round !== 1 || !guard.intoOrigin(trips[trip]),
    leg: (trip, f, t, round, final) => {
      const ct = compact[trip];
      const a = ct.nodes[f];
      const b = ct.nodes[t];
      const stops = ct.arrRow[t] - ct.depRow[f];
      const minutes = ct.arr[t] - ct.dep[f];
      if (final) return !(round > 1 && lastHop(net, a, b, stops, minutes)) && (!closer || closer(a, b));
      if (round === 1 && shortHop(net, a, b, stops, minutes)) return false;
      return !closer || closer(a, b, HUB_DETOUR_M);
    },
  };
  const journeys = raptor(index, {
    from: new Map([...from].map((id) => [id, walkIn?.get(id) ?? 0])),
    to: new Map([...to].map((id) => [id, walkOut?.get(id) ?? 0])),
    departAt,
    maxTransfers: opts.maxTransfers ?? 2,
    window: opts.window,
    maxWait: opts.maxWait ?? MAX_WAIT,
    buffer: { printed: MIN_TRANSFER, estimated: MIN_TRANSFER_ESTIMATED },
    hooks,
    independentRuns: opts.independentRuns,
    maxRuns: opts.maxRuns,
    earliestOnly: opts.earliestOnly,
  });
  return journeys.flatMap((j) => toItinerary(j, trips, compact, aliases) ?? []);
}

/** The itinerary of a journey, each leg on one of the lines that run its bus, never the same line twice in a row (null if that cannot be). */
function toItinerary(j: RaptorJourney, trips: readonly Trip[], compact: CompactTrip[], aliases: number[][]): Itinerary | null {
  const pick = (k: number, prev: number): number[] | null => {
    for (const a of aliases[j.legs[k].trip]) {
      // (the same line again only as another kind of bus: the group of the search, see `prepare`)
      if (prev >= 0 && trips[a].line.id === trips[prev].line.id) {
        if (compact[a].group === undefined || compact[prev].group === undefined || compact[a].group === compact[prev].group) continue;
        // another kind of bus of the same line: a real change only when staying on the first bus would not reach where the second one goes
        const stay = Array.from(compact[prev].nodes).slice(j.legs[k - 1].to + 1);
        if (stay.includes(compact[a].nodes[j.legs[k].to])) continue;
      }
      const rest = k + 1 < j.legs.length ? pick(k + 1, a) : [];
      if (rest) return [a, ...rest];
    }
    return null;
  };
  const chosen = pick(0, -1);
  if (!chosen) return null;
  const legs = j.legs.map((l, k) => ({ ...leg(trips[chosen[k]], compact[chosen[k]].depRow[l.from], compact[chosen[k]].arrRow[l.to]), walkBefore: l.walkBefore }));
  return { legs, depart: j.depart, arrive: j.arrive, finish: j.finish, walk: legs.slice(1).reduce((s, l) => s + l.walkBefore, 0) };
}

/**
 * Departures this many minutes after the wanted time are searched: the next 3 hours first, then 24 hours while fewer than
 * DIRECT_SHOWN direct connections turn up (as `plan()` showed the next eight whenever they were). After the first connection when none leaves sooner.
 */
const WINDOWS = [180, 1440];
const SHOWN_WINDOW = WINDOWS[0];
const DIRECT_SHOWN = 8;
/** departures searched per call of the planner: the next ones; later ones come with "later connections" */
const MAX_RUNS = 100;

/** The same result shape as `plan()` (direct connections, then connections with transfers), found by RAPTOR. */
/** a journey with a long wait is offered when it arrives at least this much earlier than everything else found */
const SLOW_GAIN = 90;

export function planRaptor(net: Network, trips: readonly Trip[], from: Set<number>, to: Set<number>, departAt: number, walkIn?: WalkIn, walkOut?: WalkOut): Plan {
  if (!from.size || !to.size) return { direct: [], transfers: [] };
  const search = (maxWait: number, relaxed = false) => {
    const run = (o: JourneyOptions) => raptorJourneys(net, trips, from, to, departAt, walkIn, walkOut, { maxWait, relaxed, ...o });
    let all: Itinerary[] = [];
    for (const window of WINDOWS) {
      all = run({ window, maxRuns: MAX_RUNS });
      if (all.filter((it) => it.legs.length === 1).length >= DIRECT_SHOWN) break;
    }
    if (!all.length) {
      // nothing in the next hours (the last bus has gone, a sparse line): one cheap run finds when a connection first runs, then what leaves around then is shown
      const first = run({ earliestOnly: true });
      if (first.length) all = run({ window: Math.min(...first.map((j) => j.depart)) - departAt + SHOWN_WINDOW });
    }
    const direct = all.filter((it) => it.legs.length === 1).sort((a, b) => a.depart - b.depart || a.finish - b.finish);
    // one itinerary per last bus: the latest departure that still makes it; a journey with more changes ranks as if it arrived later
    const byTrip = new Map<Trip, Itinerary>();
    for (const it of all) {
      if (it.legs.length === 1) continue;
      const key = it.legs[it.legs.length - 1].trip;
      const prev = byTrip.get(key);
      if (!prev || it.depart > prev.depart) byTrip.set(key, it);
    }
    const rank = (it: Itinerary) => it.finish + (it.legs.length - 2) * TRANSFER_PENALTY;
    return { direct, transfers: [...byTrip.values()].sort((a, b) => rank(a) - rank(b) || b.depart - a.depart) };
  };
  const first = search(MAX_WAIT);
  const bestDirectArrive = first.direct.length ? Math.min(...first.direct.slice(0, 5).map((x) => x.finish)) : Infinity;
  const nearest = first.direct[0];
  // transfers help when there is no direct trip, it leaves much later, or a transfer arrives clearly earlier
  const needTransfers = !nearest || nearest.depart - departAt > 60;
  let { direct, transfers } = first;
  transfers = transfers.filter((x) => needTransfers || x.finish + TRANSFER_PENALTY < bestDirectArrive);
  // the first bus of the day is far off (Funchal > Falca: the next direct bus at 17:35): a journey with a long wait at a change that arrives hours earlier is offered too
  // (6 at 07:35 to São Vicente, the local 6 at 10:50); only then, the extra search is not run for a busy route
  if (needTransfers && (direct.length || transfers.length)) {
    const best = Math.min(...[...direct, ...transfers].map((x) => x.finish));
    const have = new Set(transfers.map((x) => x.legs[x.legs.length - 1].trip));
    const slow = search(MAX_WAIT_FALLBACK).transfers.filter((x) => x.finish + SLOW_GAIN <= best && !have.has(x.legs[x.legs.length - 1].trip));
    if (slow.length) transfers = [...transfers, ...slow].sort((a, b) => a.finish + (a.legs.length - 2) * TRANSFER_PENALTY - (b.finish + (b.legs.length - 2) * TRANSFER_PENALTY) || b.depart - a.depart);
  }
  // nothing else: a long wait beats no connection at all
  if (!direct.length && !transfers.length) transfers = search(MAX_WAIT_FALLBACK).transfers;
  // still nothing: a ride away from the destination to a hub (Santana -> Funchal -> Porto Moniz) beats no connection, as in `plan()`
  if (!direct.length && !transfers.length && routeGuard(net, from, to).closer) {
    transfers = search(MAX_WAIT, true).transfers;
    if (!transfers.length) transfers = search(MAX_WAIT_FALLBACK, true).transfers;
  }
  // a printed column that is two buses is a change, not a direct line: split first, so that the line's own next direct bus is added below
  const split = splitChanges(net, { direct, transfers: transfers.slice(0, 6) });
  const every = splitChanges(net, { direct: allDirect(trips as Trip[], from, to, departAt, walkIn, walkOut, routeGuard(net, from, to)), transfers: [] });
  direct = withEveryDirect(split.direct, every.direct, departAt);
  // the same buses boarded at the same minutes are one connection, whatever estimate of the last arrival a second search gives (line 96: two tails at 19:16)
  const sameRide = (it: Itinerary) => it.legs.map((l) => `${l.trip.line.id}/${l.depart}`).join('>');
  const seen = new Set<string>();
  const transfers2 = [...split.transfers, ...every.transfers].filter((it) => {
    const k = sameRide(it);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { direct, transfers: transfers2 };
}

/**
 * RAPTOR keeps only the best journey per departure, so a slower bus that leaves before a faster one (142 Funchal > Ponta Pargo before 80, 20 before 651 to Santo
 * da Serra) never reached the list. A traveller wants every direct bus, so those of the exhaustive search (`direct()` in router.ts: every trip, no dominance) are added;
 * the same bus (same arrival at the same stop) is listed once, as RAPTOR found it. The first DIRECT_SHOWN leave in time order; a line that runs the way
 * later in the next 24 hours but has none among them is added with its next bus, so no line is missing from the list.
 */
function withEveryDirect(found: Itinerary[], every: Itinerary[], departAt: number): Itinerary[] {
  // the same bus: the same trip (stops and times, whatever line number it is printed under) to the same stop. Two buses of different lines that merely
  // arrive at the same minute (3 and 228, one stop apart in the timetable) are two buses and both are listed.
  // only the ridden part counts: two trips of one line that differ before the boarding stop are one bus for this traveller
  const busKey = (it: Itinerary) => {
    const l = it.legs[0];
    return `${l.trip.nodes.slice(l.fromPos, l.toPos + 1).join()}|${l.trip.times.slice(l.fromPos, l.toPos + 1).join()}`;
  };
  const kept = new Map<string, Itinerary>();
  const all: Itinerary[] = [];
  for (const it of [...found, ...every]) {
    const k = busKey(it);
    const same = kept.get(k);
    if (!same) {
      kept.set(k, it);
      all.push(it);
      continue;
    }
    // the same bus under another line number: shown once, with the other numbers beside it
    const lead = same.legs[0];
    const line = it.legs[0].trip.line;
    if (line.id !== lead.trip.line.id && !lead.also?.some((t) => t.line.id === line.id)) lead.also = [...(lead.also ?? []), it.legs[0].trip];
  }
  all.sort((a, b) => a.depart - b.depart || a.finish - b.finish);
  const shown = all.slice(0, DIRECT_SHOWN);
  const idsOf = (it: Itinerary) => [it.legs[0].trip.line.id, ...(it.legs[0].also ?? []).map((t) => t.line.id)];
  const lines = new Set(shown.flatMap(idsOf));
  for (const it of all.slice(DIRECT_SHOWN)) {
    const ids = idsOf(it);
    if (ids.every((id) => lines.has(id)) || it.depart > departAt + 1440) continue;
    for (const id of ids) lines.add(id);
    shown.push(it);
  }
  return shown;
}
