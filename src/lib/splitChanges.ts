import { dirKey, tripStops, type Network, type Trip } from './network';
import { leg, type Itinerary, type Plan } from './router';

/**
 * A printed column that is two buses (`Trip.change`, data/connections.json: Funchal 09:00 "7+142 - Rª Brava + Ponta Pargo, transb. Rª Brava") is one ride
 * for the search but not for the traveller: waiting for the 142 in Funchal, they would never see it. It becomes two legs, the bus of the feeder line to the
 * hub (a trip of the feeder's own direction that calls only at the two ends, like any express trip) and the change to this line there, and the journey
 * counts as one with a transfer ("direct only" no longer offers it). A ride that ends at the hub is the feeder's own line, which the search finds by itself.
 */
export function splitChanges(net: Network, plan: Plan): Plan {
  const split = (it: Itinerary): Itinerary | null => {
    const first = it.legs[0];
    const ch = first.trip.change;
    if (ch?.self && ch.tailAt === undefined && first.fromPos >= ch.tail) return null; // boarding at or after the hub: the time of that second bus is not printed, it is no departure
    if (!ch || first.fromPos >= ch.tail) return it;
    if (ch.self) {
      // the trip is the first bus itself (SIGA note T of lines 96 / 137): printed to the hub, a change there to a bus whose departure is not printed, the times after it are estimates
      // the sheet names another line first ("142 + 96 Corrida"): the first bus is that line's, on the stops of the printed column (its own timetable may not exist; when it has one, that bus is in it already: a ride to the hub is dropped, not listed twice)
      const foreign = ch.feederLine !== first.trip.line.id ? net.lineById.get(ch.feederLine) : undefined;
      const asFeeder = (to: number) => leg(foreign ? { ...first.trip, line: foreign, dirIndex: ch.feederDir } : first.trip, first.fromPos, to);
      if (first.toPos <= ch.head) return foreign ? foreign.directions.some((d) => d.trips?.length) ? null : { ...it, legs: [{ ...asFeeder(first.toPos), walkBefore: first.walkBefore }, ...it.legs.slice(1)] } : it; // a ride to the hub (or short of it) is just the first bus
      // a departure-only line (27): the second bus leaves at its printed time (`tailAt`), the first one arrives a few minutes before it (`headAt`, an estimate)
      const headLeg = ch.headAt === undefined ? asFeeder(ch.head) : { ...asFeeder(ch.head), arrive: ch.headAt, arriveEstimated: true };
      const tailLeg = { ...leg(first.trip, ch.tail, first.toPos), departEstimated: ch.tailAt === undefined, walkBefore: 0 };
      const legs = [{ ...headLeg, walkBefore: first.walkBefore }, tailLeg, ...it.legs.slice(1)];
      return legs.length > 3 ? null : { ...it, legs };
    }
    const feeder = net.lineById.get(ch.feederLine);
    const fd = feeder?.directions[ch.feederDir];
    const fnodes = feeder && net.dirNodes.get(dirKey(feeder, ch.feederDir));
    if (!feeder || !fd || !fnodes || first.fromPos !== 0) return it;
    if (first.toPos <= ch.head) return null;
    const trip = first.trip;
    const times: (number | null)[] = fnodes.map(() => null);
    times[0] = trip.times[0];
    times[ch.feederTo] = trip.times[ch.head];
    // the hub is the stop of this line (the same node, the same name on both legs: the change is on the spot)
    const nodes = fnodes.map((n, i) => (i === ch.feederTo ? trip.nodes[ch.head] : n));
    const stops = fd.stops.map((st, i) => (i === ch.feederTo ? tripStops(trip)[ch.head] : st));
    const headTrip: Trip = { line: feeder, dirIndex: ch.feederDir, dir: fd, nodes, stops, times, estimated: false, ...(trip.notes?.includes('VR') ? { notes: ['VR'] } : {}) };
    const head = { ...leg(headTrip, 0, ch.feederTo), stops: 1, arriveEstimated: !!ch.derived, walkBefore: first.walkBefore };
    const tail = leg(trip, ch.tail, first.toPos);
    const legs = [head, tail, ...it.legs.slice(1)];
    return legs.length > 3 ? null : { ...it, legs };
  };
  const moved: Itinerary[] = [];
  const direct: Itinerary[] = [];
  for (const it of plan.direct) {
    const r = split(it);
    if (r) (r.legs.length === 1 ? direct : moved).push(r);
  }
  const transfers = plan.transfers.flatMap((it) => split(it) ?? []);
  return { direct, transfers: [...transfers, ...moved.sort((a, b) => a.depart - b.depart || a.finish - b.finish)] };
}


/** a ride that does not start with the first bus of a two-bus column: a direct bus of its line */
export const isOwnRide = (it: Itinerary): boolean => {
  const c = it.legs[0].trip.change;
  return !c || (!c.self && it.legs[0].fromPos >= c.tail) || (!!c.self && c.feederLine === it.legs[0].trip.line.id && it.legs[0].fromPos < c.tail && it.legs[0].toPos <= c.head);
};
