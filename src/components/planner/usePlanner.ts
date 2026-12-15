import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { addDays, serviceDay } from '../../lib/holidays';
import { fmtMinutes } from '../../lib/time';
import { servicesFor, tripStops, type Trip } from '../../lib/network';
import { isoToYmd, ymdToIso, type PlannerForm } from '../../lib/plannerForm';
import { nearestEndPt, runSearch, type SearchResult } from '../../lib/plannerSearch';
import { SearchClient, type SearchJob } from '../../lib/searchClient';
import { fromWire } from '../../lib/searchWire';
import { operatorOf } from '../../lib/operators';
import { sameTrip } from '../../lib/trips-store';
import type { Itinerary } from '../../lib/router';
import { endWalks } from '../Connection';
import { matchesType, type Shared } from '../common';

/** separates the search signature from the key of the opened connection in `shared.openConn` (a control character: never in the signature) */
const SEP = String.fromCharCode(1);
const scroller = () => document.getElementById('scroller');

/**
 * The planner's state apart from the form fields: the day and its trips, the search and its results, the connection opened in the detail
 * page, the "earlier / later connections" paging and the recent-trips bookkeeping. The search itself is `runSearch` (lib/plannerSearch.ts).
 */
const NO_ITINERARIES: Itinerary[] = []; // one array, so `all` below is not rebuilt on every render

export function usePlanner(shared: Shared) {
  const { planner, setPlanner, applied, commit } = shared;
  const { time, ops, directOnly, type } = planner;
  const patch = (p: Partial<PlannerForm>) => setPlanner((f) => ({ ...f, ...p }));

  // the connection opened in the detail page (null = the list of results)
  // a stored connection belongs to the search it was opened for: another search (or day, time, filter) starts at the list again
  const searchSig = JSON.stringify([applied.from, applied.to, planner.date, planner.time, planner.ops, planner.directOnly, planner.type, shared.ctx.school]);
  const { openConn, setOpenConn } = shared;
  const openKey = openConn?.startsWith(`${searchSig}${SEP}`) ? openConn.slice(searchSig.length + SEP.length) : null;
  const setOpenKey = (k: string | null) => setOpenConn(k === null ? null : `${searchSig}${SEP}${k}`);

  const { y: ny, m: nm, d: nd } = shared.ctx.now;
  const today = useMemo(() => ({ y: ny, m: nm, d: nd }), [ny, nm, nd]);
  const todayIso = ymdToIso(today);
  // the chosen day (any date); null = today
  const date = useMemo(() => isoToYmd(planner.date) ?? today, [planner.date, today]);
  const dateIso = ymdToIso(date);
  const dayInfo = useMemo(() => serviceDay(date, shared.ctx.municipalities), [date, shared.ctx.municipalities]);
  // all trips of the day; rebuilt only when the date or the school switch changes
  // (computed only when the page has to search itself: the worker has its own copy, and building it here froze the page for a quarter of a second)
  const dayTrips = useMemo(() => {
    let cache: Trip[] | null = null;
    return () => (cache ??= servicesFor(shared.net, shared.lines, date, shared.ctx.school, shared.ctx.municipalities));
  }, [shared.net, shared.lines, date, shared.ctx.school, shared.ctx.municipalities]);
  const lineById = useMemo(() => new Map(shared.lines.map((l) => [l.id, l])), [shared.lines]);

  // results and map follow the applied values: a picked suggestion / map point or Enter, never the keystrokes
  const dFrom = applied.from;
  const dTo = applied.to;
  const searched = shared.plannerView === 'results';
  // "leave now": the clock is read while the form is open and frozen once the results are shown, so the list does not shift under the reader
  const [frozenNow, setFrozenNow] = useState(shared.ctx.now.minutes);
  useEffect(() => {
    if (!searched) setFrozenNow(shared.ctx.now.minutes);
  }, [searched, shared.ctx.now.minutes]);
  const [h, m] = (time ?? '').split(':').map(Number);
  const departAt = time === null ? frozenNow : (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);

  // the trips the search may use (line type / operator filter); one array per filter, so the router can reuse its per-destination index
  // the search runs in a Web Worker (it takes seconds on a phone and froze the page); the worker is started with the planner, so it has the network built when the question comes
  const [client, setClient] = useState<SearchClient | null>(null);
  useEffect(() => {
    const c = new SearchClient(shared.lines, shared.terminalWalks);
    setClient(c);
    return () => c.terminate();
  }, [shared.lines, shared.terminalWalks]);
  const lineIds = useMemo(() => (type === 'all' && !ops.length ? null : shared.lines.filter((l) => matchesType(l, type) && (!ops.length || ops.includes(operatorOf(l)))).map((l) => l.id)), [shared.lines, type, ops]);
  // the search for a departure time (minutes from midnight of the chosen day, may pass 24:00): the results, and the "earlier / later" probes.
  // Without a worker (old browser) it runs on the page's thread.
  const run = useCallback(
    async (at: number, dayOffset = 0): Promise<SearchResult | null> => {
      if (!searched) return null;
      // `dayOffset`: the probes of "earlier / later" past the ends of the shown day search on a neighbouring day (times of the result are relative to that day)
      const day = dayOffset ? addDays(date, dayOffset) : date;
      if (client) {
        const job: SearchJob = { date: day, school: shared.ctx.school, municipalities: [...shared.ctx.municipalities], lineIds, from: dFrom, to: dTo, at, directOnly };
        try {
          const wire = await client.search(job);
          return wire && fromWire(wire, lineById);
        } catch {
          // the worker failed: search here
        }
      }
      const trips = dayOffset ? servicesFor(shared.net, shared.lines, day, shared.ctx.school, shared.ctx.municipalities) : dayTrips();
      const only = trips.filter((tr) => matchesType(tr.line, type) && (!ops.length || ops.includes(operatorOf(tr.line))));
      return runSearch(shared.net, only, dFrom, dTo, at, directOnly);
    },
    [client, searched, date, shared.ctx.school, shared.ctx.municipalities, lineIds, dFrom, dTo, directOnly, lineById, shared.net, dayTrips, type, ops],
  );
  // a result belongs to the question it answered: until the answer to the current one arrives there is none (and the page shows "searching")
  const [done, setDone] = useState<{ run: typeof run; at: number; result: SearchResult | null; failed?: true } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!searched || !client) return;
    let alive = true;
    // a search that throws (the fallback on the page's thread has no worker to blame) ends as a failure, not as "searching…" for ever
    run(departAt).then(
      (r) => alive && setDone({ run, at: departAt, result: r }),
      () => alive && setDone({ run, at: departAt, result: null, failed: true }),
    );
    return () => {
      alive = false;
    };
  }, [run, departAt, searched, client, attempt]);
  const current = !!done && done.run === run && done.at === departAt;
  const result = searched && current ? done.result : null;
  const pending = searched && !current;
  const failed = searched && current && !!done.failed;
  const retry = () => {
    setDone(null);
    setAttempt((a) => a + 1);
  };

  // the point to walk from / to for a connection: a picked place or map point, or the picked stop when the bus boards / alights at another stop near it
  const fromPtOf = (it?: Itinerary) => dFrom.pt ?? (it && result?.ext.from && !result.ext.from.base.has(it.legs[0].trip.nodes[it.legs[0].fromPos]) ? nearestEndPt(result.ext.from, tripStops(it.legs[0].trip)[it.legs[0].fromPos]) : undefined);
  const toPtOf = (it?: Itinerary) => {
    const last = it?.legs[it.legs.length - 1];
    return dTo.pt ?? (last && result?.ext.to && !result.ext.to.base.has(last.trip.nodes[last.toPos]) ? nearestEndPt(result.ext.to, tripStops(last.trip)[last.toPos]) : undefined);
  };
  const empty = !!result && !result.plan.direct.length && !result.plan.transfers.length;
  // connections added by "earlier / later" probes inside the shown day: they join the list instead of replacing it
  const [more, setMore] = useState<{ sig: string; itins: Itinerary[] }>({ sig: '', itins: [] });
  const extra = more.sig === searchSig ? more.itins : NO_ITINERARIES;
  const all = useMemo(() => {
    if (!result) return [];
    const sigOf = (it: Itinerary) => it.legs.map((l) => `${l.trip.line.id}:${l.trip.dirIndex}:${l.depart}:${l.arrive}`).join('>');
    const base = [...result.plan.direct.map((it, i) => ({ key: `d${i}`, it })), ...result.plan.transfers.map((it, i) => ({ key: `t${i}`, it }))];
    const seen = new Set(base.map((x) => sigOf(x.it)));
    const added = extra.filter((it) => !seen.has(sigOf(it))).map((it, i) => ({ key: `m${i}`, it }));
    return [...base, ...added].sort((a, b) => a.it.depart - b.it.depart || a.it.finish - b.it.finish);
  }, [result, extra]);
  const anyEstimated = all.some(({ it }) => it.legs.some((l) => l.departEstimated || l.arriveEstimated));
  // the lines that serve a whole parish only far from its centre: listed apart ("Other stops in the parish"), still openable like any connection
  const rest = useMemo(() => (result?.rest ? result.rest.itins.map((it, i) => ({ key: `r${i}`, it })) : []), [result]);
  const selected = all.find((x) => x.key === openKey) ?? rest.find((x) => x.key === openKey) ?? all[0];
  const opened = openKey !== null && selected?.key === openKey ? selected : null;
  const listScroll = useRef(0);

  // "earlier / later connections": the departure time of the search moves to just before the first / after the last connection shown;
  // it goes into the URL (time, and date when it passes midnight), so a reload or a shared link keeps the window
  const [spentAt, setSpentAt] = useState<{ sig: string; early?: true; late?: true }>({ sig: '' });
  // a paging probe in progress (each takes seconds on a phone): the button shows it and a second tap does not start an overlapping one
  const [paging, setPaging] = useState<'early' | 'late' | null>(null);
  const spent = spentAt.sig === searchSig ? spentAt : { sig: searchSig };
  const leadWalk = (it: Itinerary) => endWalks(it, fromPtOf(it), undefined).walkIn?.min ?? 0;
  // a probe at any time (also on a neighbouring day): its connections are shifted into the frame of the shown day and join the list,
  // so the list only grows, whatever the paging crosses (midnight included)
  const addFrom = async (abs: number, keep: (depart: number) => boolean): Promise<boolean> => {
    const k = Math.floor(abs / 1440);
    const r = await run(abs - 1440 * k, k);
    const shift = (it: Itinerary): Itinerary => (k === 0 ? it : shiftItinerary(it, 1440 * k));
    const fresh = r ? [...r.plan.direct, ...r.plan.transfers].map(shift).filter((it) => keep(it.depart)) : [];
    if (!fresh.length) return false;
    setMore((m) => ({ sig: searchSig, itins: [...(m.sig === searchSig ? m.itins : []), ...fresh] }));
    return true;
  };
  // how many days the paging may skip over a stretch without service (a holiday, a line that does not run) before it gives up
  const PAGING_DAYS = 3;
  const later = async () => {
    const it = all[all.length - 1]?.it;
    if (!it || paging) return;
    const at = it.depart + 1 - leadWalk(it);
    setPaging('late');
    try {
      for (let day = 0; day < PAGING_DAYS; day++) {
        const from = at + 1440 * day;
        if (await addFrom(from, (d) => d > it.depart)) return;
      }
      setSpentAt({ ...spent, sig: searchSig, late: true });
    } catch {
      // a failed probe leaves the button usable: the next tap tries again
    } finally {
      setPaging(null);
    }
  };
  const earlier = async () => {
    const it = all[0]?.it;
    if (!it || paging) return;
    setPaging('early');
    try {
      // widen the look-back until something earlier turns up (over midnight into the day before)
      for (const back of [90, 240, 720, 1440, 2880, 4320]) {
        const at = it.depart - leadWalk(it) - back;
        if (await addFrom(at, (d) => d < it.depart)) return;
      }
      setSpentAt({ ...spent, sig: searchSig, early: true });
    } catch {
      // see `later`
    } finally {
      setPaging(null);
    }
  };
  // a shared link names a connection (`?c=line.departure`): open its detail once the results are in
  const { pendingConn, clearPendingConn } = shared;
  useEffect(() => {
    // the answer of the worker first: with no result yet the connection would be "not found" and the link dropped
    if (!pendingConn || !searched || pending) return;
    const hit = [...all, ...rest].find(({ it }) => it.legs[0].trip.line.id === pendingConn.lineId && fmtMinutes(it.legs[0].depart) === pendingConn.dep);
    if (hit) setOpenKey(hit.key);
    clearPendingConn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingConn, searched, pending, all, rest]);
  const openConnection = (k: string) => {
    listScroll.current = Math.max(window.scrollY, scroller()?.scrollTop ?? 0);
    setOpenKey(k);
    window.scrollTo(0, 0);
    scroller()?.scrollTo(0, 0);
  };
  const closeConnection = () => {
    setOpenKey(null);
    requestAnimationFrame(() => {
      window.scrollTo(0, listScroll.current);
      scroller()?.scrollTo(0, listScroll.current);
    });
  };
  const startSearch = () => {
    commit({ from: planner.from, to: planner.to });
    shared.setPlannerView('results');
    window.scrollTo(0, 0);
    scroller()?.scrollTo(0, 0);
  };

  // a search that found stops at both ends goes to the recent trips (after a moment, so a passing pick is not stored)
  const { rememberTrip } = shared;
  const searchable = !!result && result.A > 0 && result.B > 0;
  useEffect(() => {
    if (!searchable) return;
    const id = setTimeout(() => rememberTrip({ from: dFrom, to: dTo }), 1200);
    return () => clearTimeout(id);
  }, [searchable, dFrom, dTo, rememberTrip]);
  const starred = !!dFrom.text.trim() && !!dTo.text.trim() && shared.favorites.some((f) => sameTrip(f, { from: dFrom, to: dTo }));

  return {
    patch,
    today,
    todayIso,
    date,
    dateIso,
    dayInfo,
    dFrom,
    dTo,
    searched,
    pending,
    failed,
    retry,
    paging,
    result,
    empty,
    all,
    rest,
    anyEstimated,
    selected,
    opened,
    spent,
    fromPtOf,
    toPtOf,
    earlier,
    later,
    openConnection,
    closeConnection,
    startSearch,
    starred,
  };
}

export type PlannerState = ReturnType<typeof usePlanner>;

/** the same connection with every time moved by `by` minutes (a probe on another day, shown in the frame of the chosen day) */
function shiftItinerary(it: Itinerary, by: number): Itinerary {
  return {
    ...it,
    depart: it.depart + by,
    arrive: it.arrive + by,
    finish: it.finish + by,
    legs: it.legs.map((l) => ({ ...l, depart: l.depart + by, arrive: l.arrive + by, trip: { ...l.trip, times: l.trip.times.map((t) => (t === null ? null : t + by)) } })),
  };
}
