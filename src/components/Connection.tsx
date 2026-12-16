// Search results in the style of the IDOS app: a compact card per connection (date, duration, one pair of rows per bus), and a detail
// page of the whole connection with the walks, the transfers and a fold-out of the intermediate stops; a bus opens its line.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useT, type Lang } from '../i18n';
import { scrollBehavior } from '../lib/motion';
import { lineNumberLabel } from '../lib/lineNumber';
import { stopLabel } from '../lib/text';
import { addDays, type Ymd } from '../lib/holidays';
import { tripStops } from '../lib/network';
import { midStops } from '../lib/ride';
import { cachedFoot } from '../lib/foot';
import { fmtMinutes } from '../lib/time';
import { connectionFare, formatEuro, type ConnectionFare, type FareCard } from '../lib/fare';
import { operatorOf } from '../lib/operators';
import { walkMinutes, walkTo } from '../lib/walk';
import { connectionLink, type Picked } from '../lib/plannerForm';
import { placeLabel } from '../lib/placeLabel';
import { sameTrip } from '../lib/trips-store';
import type { Itinerary, Leg } from '../lib/router';
import { rodoesteHref } from '../lib/operators';
import { BackBar, badgeText, LEG_COLORS, LineBadge, MapPin, PrecisionWarning, dirLabel, lineRailCls, pdfHref, type RideEnds, type RideWhen, type Shared } from './common';
import { Icon } from './Icons';

type TFn = ReturnType<typeof useT>['t'];

/** Positions of a leg in the direction's own stop list (the trip may carry extra "Via" places). */
function srcRide(l: Leg): { from: number; to: number } {
  const stops = tripStops(l.trip);
  const src = (pos: number) => stops.slice(0, pos).filter((s) => !s.via).length;
  return { from: src(l.fromPos), to: src(l.toPos) };
}

/** boarding time and service date of a leg, passed to the line detail so that it shows this very trip */
function rideWhen(l: Leg, base: Ymd): RideWhen {
  const d = dateOf(base, l.depart);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { dep: fmtMinutes(((l.depart % 1440) + 1440) % 1440), date: `${d.y}-${pad(d.m)}-${pad(d.d)}` };
}

/** Days the time lies after the day the connection leaves (not after the searched day: a trip of tomorrow is no "+1" on its own). */
export const daysAfter = (min: number, it: Itinerary) => Math.floor(min / 1440) - Math.floor(it.depart / 1440);

function Time({ min, est, t, className = '', it }: { min: number; est: boolean; t: TFn; className?: string; it: Itinerary }) {
  const late = daysAfter(min, it);
  return (
    <span className={`whitespace-nowrap tabular-nums ${className}`}>
      {est ? <span title={t('estimateWord')} className="text-amber-700 dark:text-amber-300">~{fmtMinutes(min)}</span> : fmtMinutes(min)}
      {late > 0 && <sup className="ml-0.5 text-xs text-slate-500">+{late}</sup>}
    </span>
  );
}

/** "45 min" or "2 h 14 min" */
function duration(min: number, t: TFn): string {
  return min >= 60 ? t('durH', { h: Math.floor(min / 60), m: min % 60 }) : t('durMin', { n: min });
}

/** The walks at both ends of the connection: from the picked point to the first stop, from the last stop to the picked destination. */
export function endWalks(it: Itinerary, fromPt: Picked['pt'], toPt: Picked['pt']) {
  const last = it.legs.length - 1;
  const inStop = tripStops(it.legs[0].trip)[it.legs[0].fromPos];
  const outStop = tripStops(it.legs[last].trip)[it.legs[last].toPos];
  // the walk along the streets once it was fetched (the selected itinerary fetches it), else the straight line corrected for winding roads
  const real = (pt: Picked['pt'], stop: typeof inStop, back: boolean) => {
    if (!pt || stop.lat === undefined || stop.lon === undefined) return null;
    const route = back ? cachedFoot({ lat: stop.lat, lon: stop.lon }, pt) : cachedFoot(pt, { lat: stop.lat, lon: stop.lon });
    return route ? { m: route.m, min: walkMinutes(route.m) } : null;
  };
  return { walkIn: real(fromPt, inStop, false) ?? walkTo(fromPt, inStop), walkOut: real(toPt, outStop, true) ?? walkTo(toPt, outStop) };
}

/** Minutes on foot between the bus before leg `i` and leg `i` (a transfer to a stop nearby; 0 = the same stop). */
export const transferWalk = (it: Itinerary, i: number): number => it.legs[i].walkBefore ?? (it.legs.length === 2 ? it.walk : 0);

/** All the walking of a connection: to the first stop, between the buses, from the last stop to the destination. */
export const totalWalk = (it: Itinerary, walkIn: { min: number } | null | undefined, walkOut: { min: number } | null | undefined): number =>
  (walkIn?.min ?? 0) + (walkOut?.min ?? 0) + it.legs.slice(1).reduce((sum, _, k) => sum + transferWalk(it, k + 1), 0);

/** Where the leg starts / ends for the line detail: the picked point when the leg is the first / last one, else the stop itself. */
function rideEnds(it: Itinerary, i: number, fromPt: Picked['pt'], toPt: Picked['pt']): RideEnds {
  return {
    ...(i === 0 ? { start: fromPt ?? (true as const) } : {}),
    ...(i === it.legs.length - 1 ? { end: toPt ?? (true as const) } : {}),
  };
}

const dateOf = (base: Ymd, min: number): Ymd => addDays(base, Math.floor(min / 1440));

const MS_DAY = 86_400_000;

/** "Wed 21. 10." */
export const shortDate = (d: Ymd, lang: Lang) => new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(d.y, d.m - 1, d.d)));

/**
 * When the connection leaves, for the head of a card: "in 2 h 14 min" while it is up to three hours ahead, otherwise the date
 * ("today" for the current day) and the time: "today at 9:05", "Wed 21. 10. at 9:05" (also for a departure that has already run).
 */
function whenLabel(it: Itinerary, base: Ymd, now: Shared['ctx']['now'], t: TFn, lang: Lang): string {
  const dayDiff = Math.round((Date.UTC(base.y, base.m - 1, base.d) - Date.UTC(now.y, now.m - 1, now.d)) / MS_DAY);
  const ahead = dayDiff * 1440 + it.depart - now.minutes;
  if (ahead >= 0 && ahead <= 180) {
    const h = Math.floor(ahead / 60);
    const m = ahead % 60;
    return ahead === 0 ? t('now') : h === 0 ? t('inMin', { n: m }) : m === 0 ? t('inH', { h }) : t('inHm', { h, m });
  }
  const day = dateOf(base, it.depart);
  const date = dayDiff + Math.floor(it.depart / 1440) === 0 ? t('whenToday') : shortDate(day, lang);
  const mins = ((it.depart % 1440) + 1440) % 1440;
  return t('whenAt', { date, time: `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}` });
}

export function ConnectionCard({ it, shared, base, selected, onOpen, fromPt, toPt }: { it: Itinerary; shared: Shared; base: Ymd; selected: boolean; onOpen: () => void; fromPt?: Picked['pt']; toPt?: Picked['pt'] }) {
  const { t, lang } = useT();
  const { walkIn, walkOut } = endWalks(it, fromPt, toPt);
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="connection"
      className={`block w-full overflow-hidden rounded-2xl border border-slate-200/70 bg-white text-left transition-colors hover:bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-900 dark:hover:bg-slate-800/60 ${selected && shared.desktop ? 'ring-2 ring-sky-500/70' : ''}`}
    >
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 bg-slate-100 px-4 py-1.5 text-sm dark:bg-slate-800/80">
        <span className="whitespace-nowrap font-semibold text-slate-700 first-letter:uppercase dark:text-slate-200" data-testid="connection-date">
          {whenLabel(it, base, shared.ctx.now, t, lang)}
        </span>
        <span className="text-slate-500 tabular-nums dark:text-slate-400">
          {duration(it.arrive - it.depart, t)}
          <Fare it={it} card={shared.fareCard} />
        </span>
      </span>
      <span className="flex items-stretch gap-1 py-2.5 pl-4 pr-2">
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          {walkIn && <WalkLine label={t('walkShort', { m: walkIn.m, n: walkIn.min })} testId="walk-in" />}
          {it.legs.map((l, i) => {
            const stops = tripStops(l.trip);
            const prev = it.legs[i - 1];
            return (
              <span key={i} className="flex flex-col gap-2">
                {prev && <span className="pl-12 text-xs text-slate-400">{t('waitMin', { n: l.depart - prev.arrive })}</span>}
                <span className={`grid ${daysAfter(it.arrive, it) > 0 ? 'grid-cols-[2.75rem_4.5rem_minmax(0,1fr)]' : 'grid-cols-[2.75rem_3.5rem_minmax(0,1fr)]'} items-baseline gap-x-1.5 gap-y-0.5`}>
                  <span className="row-span-2 flex flex-col items-center gap-0.5 self-center">
                    <LineBadge line={l.trip.line} />
                    {l.also?.length ? (
                      <span className="max-w-full truncate text-[10px] font-semibold leading-none text-slate-500 dark:text-slate-400" title={l.also.map((x) => lineNumberLabel(x.line)).join(' · ')} data-testid="also-lines">
                        {l.also.map((x) => badgeText(x.line)).join(' · ')}
                      </span>
                    ) : null}
                  </span>
                  <Time it={it} min={l.depart} est={l.departEstimated} t={t} className="font-semibold" />
                  <span className="truncate font-medium">{stopLabel(stops[l.fromPos], lang)}</span>
                  <Time it={it} min={l.arrive} est={l.arriveEstimated} t={t} className="font-semibold" />
                  <span className="truncate text-slate-600 dark:text-slate-300">{stopLabel(stops[l.toPos], lang)}</span>
                </span>
              </span>
            );
          })}
          {walkOut && <WalkLine label={t('walkShort', { m: walkOut.m, n: walkOut.min })} testId="walk-out" />}
        </span>
        <Icon name="chevron" className="size-5 shrink-0 self-center text-sky-600" />
      </span>
    </button>
  );
}

/** Price of the connection for the card from the settings; small and grey so it stays in the background. */
const itineraryFare = (it: Itinerary, card: FareCard): ConnectionFare =>
  connectionFare(card, it.legs.map((l) => ({ at: l.depart, zone: operatorOf(l.trip.line) === 'hf' ? 'municipal' : 'intermunicipal' })));

function Fare({ it, card }: { it: Itinerary; card: FareCard }) {
  const { t, lang } = useT();
  if (card === 'yellow') return null;
  const price = itineraryFare(it, card).total;
  return (
    <span className="ml-1.5 text-xs text-slate-400 dark:text-slate-500" data-testid="fare" title={t('fareNote')}>
      · {price === 0 ? t('fareFree') : formatEuro(price, lang)}
    </span>
  );
}

function WalkLine({ label, testId }: { label: string; testId: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400" data-testid={testId}>
      <span aria-hidden="true" className="w-11 text-center">🚶</span>
      {label}
    </span>
  );
}

type RailSpec = { cls: string; color?: string } | 'dashed';

/** One piece of the vertical line in the rail column; the dots sit 1 rem below the top of their row, and pieces meet exactly at that height. */
function Seg({ spec, where }: { spec: RailSpec; where: 'all' | 'up' | 'down' }) {
  const pos = where === 'all' ? 'inset-y-0' : where === 'up' ? 'top-0 h-4' : 'top-4 bottom-0';
  const look = spec === 'dashed' ? 'border-l-2 border-dashed border-slate-300 dark:border-slate-600' : `w-1 rounded-full ${spec.cls}`;
  return <span aria-hidden="true" style={spec !== 'dashed' && spec.color ? { backgroundColor: spec.color } : undefined} className={`absolute left-1/2 -translate-x-1/2 ${pos} ${look}`} />;
}

/**
 * One row of the detail timeline: time | rail | content. A row without a dot carries one line over its whole height (`rail`); a row with
 * a dot draws the line above the dot (`up`) and below it (`down`) separately, so each ride ends exactly in the middle of its last dot
 * and the dashed transfer / walk line starts there.
 */
function Row({ time, rail, up, down, dot, children }: { time?: ReactNode; rail?: RailSpec; up?: RailSpec; down?: RailSpec; dot?: 'big' | 'small' | 'end'; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[3.5rem_1.25rem_minmax(0,1fr)] gap-x-2">
      <div className="pt-1.5 text-right text-[15px] font-semibold leading-5">{time}</div>
      <div className="relative">
        {rail && <Seg spec={rail} where="all" />}
        {up && <Seg spec={up} where="up" />}
        {down && <Seg spec={down} where="down" />}
        {dot === 'big' && <span className="absolute left-1/2 top-2.5 z-10 size-3 -translate-x-1/2 rounded-full bg-sky-600 ring-4 ring-white dark:ring-slate-900" />}
        {dot === 'small' && <span className="absolute left-1/2 top-2.5 z-10 size-3 -translate-x-1/2 rounded-full border-[2.5px] border-slate-500 bg-white dark:border-slate-400 dark:bg-slate-900" />}
        {dot === 'end' && <Icon name="pin" className="absolute left-1/2 top-1.5 z-10 size-5 -translate-x-1/2 fill-white text-sky-600 dark:fill-slate-900" strokeWidth={2} />}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function StopRow({ stop, lang }: { stop: Parameters<typeof MapPin>[0]['stop']; lang: Lang }) {
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-x-1 py-1 text-[15px] font-medium leading-5">
      <span className="min-w-0 wrap-break-word">{stopLabel(stop, lang)}</span>
      <PrecisionWarning stop={stop} />
      <MapPin stop={stop} />
    </div>
  );
}

function Rides({ it, fare, shared, base, fromPt, toPt, walkIn, walkOut }: { it: Itinerary; fare: ConnectionFare; shared: Shared; base: Ymd; fromPt: Picked['pt']; toPt: Picked['pt']; walkIn: ReturnType<typeof endWalks>['walkIn']; walkOut: ReturnType<typeof endWalks>['walkOut'] }) {
  const { t, lang } = useT();
  const last = it.legs.length - 1;
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = (i: number) => setOpen((o) => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  return (
    <div className="flex flex-col">
      {walkIn && (
        <Row time={<span className="font-normal text-slate-500 dark:text-slate-400">{fmtMinutes(it.legs[0].depart - walkIn.min)}</span>} rail="dashed">
          <p className="py-1.5 text-sm leading-5 text-slate-600 dark:text-slate-300" data-testid="walk-in">
            <span aria-hidden="true">🚶 </span>
            {t('walkToStop', { m: walkIn.m, n: walkIn.min, at: fmtMinutes(it.legs[0].depart) })}
          </p>
        </Row>
      )}
      {it.legs.map((l, i) => {
        const stops = tripStops(l.trip);
        const line = l.trip.line;
        // with a transfer every bus has its own colour, the same as on the map
        const color = it.legs.length > 1 ? LEG_COLORS[i % LEG_COLORS.length] : undefined;
        const rail: RailSpec = { cls: color ? '' : lineRailCls(line), color };
        const mid = midStops(l.trip, l.fromPos, l.toPos);
        const expanded = open.has(i);
        return (
          <div key={i}>
            <Row time={<Time it={it} min={l.depart} est={l.departEstimated} t={t} />} up={i === 0 ? (walkIn ? 'dashed' : undefined) : 'dashed'} down={rail} dot={i === 0 ? 'big' : 'small'}>
              <StopRow stop={stops[l.fromPos]} lang={lang} />
            </Row>
            <Row rail={rail}>
              <div className="my-1 flex flex-col gap-1">
                <button
                  type="button"
                  data-testid="open-leg"
                  className="flex w-full items-center gap-2.5 rounded-xl bg-slate-50 px-2.5 py-2 text-left transition-colors hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                  onClick={() => shared.openLine(line.id, l.trip.dirIndex, srcRide(l), rideEnds(it, i, fromPt, toPt), rideWhen(l, base))}
                >
                  <LineBadge line={line} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{dirLabel(l.trip.dir, line.name)}</span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">{t('rideStops', { n: l.stops, m: l.arrive - l.depart })}</span>
                    {shared.fareCard !== 'yellow' && (
                      <span className="block text-xs text-slate-500 dark:text-slate-400" data-testid="leg-fare">
                        {fare.legs[i].paid ? t('legTicket', { price: formatEuro(fare.legs[i].price, lang) }) : t('legTransferFree')}
                      </span>
                    )}
                  </span>
                  <Icon name="chevron" className="size-4 shrink-0 text-sky-600" />
                </button>
                {mid.length > 0 && (
                  <button type="button" onClick={() => toggle(i)} aria-expanded={expanded} data-testid="toggle-stops" className="flex min-h-11 items-center gap-1.5 self-start rounded-lg px-1 text-sm font-medium text-sky-700 dark:text-sky-300">
                    <Icon name="chevronDown" className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`} strokeWidth={2.25} />
                    {t('intermediateStops', { n: mid.length })}
                  </button>
                )}
                {expanded && (
                  <ul className="mb-1 flex flex-col text-sm text-slate-600 dark:text-slate-300" data-testid="mid-stops">
                    {mid.map((m, k) => (
                      <li key={k} className="flex min-h-7 items-baseline gap-2 border-l-2 border-slate-200 pl-3 dark:border-slate-700">
                        <span className="w-12 shrink-0 text-slate-400 tabular-nums">{`${l.trip.estimated ? '~' : ''}${fmtMinutes(m.arrive)}`}</span>
                        <span className="min-w-0 wrap-break-word">
                          {stopLabel(m.stop, lang)}
                          {m.depart !== undefined && (
                            <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400" data-testid="mid-wait">
                              {t('stopWait', { n: m.depart - m.arrive })} · {t('stopDeparture')} {fmtMinutes(m.depart)}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Row>
            <Row time={<Time it={it} min={l.arrive} est={l.arriveEstimated} t={t} />} up={rail} down={i < last || walkOut ? 'dashed' : undefined} dot={i === last && !walkOut ? 'end' : 'small'}>
              <StopRow stop={stops[l.toPos]} lang={lang} />
            </Row>
            {i === last && walkOut && (
              <Row time={<span className="font-normal text-slate-500 dark:text-slate-400">{fmtMinutes(l.arrive + walkOut.min)}</span>} up="dashed" dot="end">
                <p className="py-1.5 text-sm leading-5 text-slate-600 dark:text-slate-300" data-testid="walk-out">
                  <span aria-hidden="true">🚶 </span>
                  {t('walkToDest', { m: walkOut.m, n: walkOut.min })}
                </p>
              </Row>
            )}
            {i < last && (() => {
              const next = it.legs[i + 1];
              const walk = transferWalk(it, i + 1);
              const nextStop = tripStops(next.trip)[next.fromPos];
              return (
                <>
                  <Row rail="dashed">
                    <p className="py-2 text-xs leading-5 text-slate-500 dark:text-slate-400" data-testid="transfer">
                      <b className="font-semibold text-slate-600 dark:text-slate-300">{t('transferWord')}</b>
                      {walk === 0 && <>{' · '}{stopLabel(nextStop, lang)}</>}
                      {' · '}
                      {t('waitMin', { n: next.depart - l.arrive - walk })}
                    </p>
                  </Row>
                  {walk > 0 && (
                    <Row time={<span className="font-normal text-slate-500 dark:text-slate-400">{fmtMinutes(l.arrive + walk)}</span>} rail="dashed">
                      <p className="py-1.5 text-sm leading-5 text-slate-600 dark:text-slate-300" data-testid="walk-transfer">
                        <span aria-hidden="true">🚶 </span>
                        {t('walkTransfer', { n: walk, name: stopLabel(nextStop, lang) })}
                      </p>
                    </Row>
                  )}
                </>
              );
            })()}
          </div>
        );
      })}
    </div>
  );
}

/** The whole connection: sticky bar (back, map, PDF), header with date and duration, the buses with walks and transfers, the map (phone) last. */
export function ConnectionDetail({ it, shared, base, onBack, fromPt, toPt, map, estimatedNote }: { it: Itinerary; shared: Shared; base: Ymd; onBack: () => void; fromPt: Picked['pt']; toPt: Picked['pt']; map: ReactNode; estimatedNote: ReactNode }) {
  const { t, lang } = useT();
  const { walkIn, walkOut } = endWalks(it, fromPt, toPt);
  const fare = itineraryFare(it, shared.fareCard);
  const mapBox = useRef<HTMLDivElement>(null);
  // the first and the last stop of the connection, when the map has no position for them
  const endsOf = [it.legs[0].trip, it.legs[it.legs.length - 1].trip].map((trip, k) => tripStops(trip)[k === 0 ? it.legs[0].fromPos : it.legs[it.legs.length - 1].toPos]);
  const noPos = [...new Set(endsOf.filter((st) => st.lat === undefined || st.lon === undefined).map((st) => stopLabel(st, lang)))];
  // starred search (the same star as in the result list header) and the share button: the system share sheet where there is one, else the link is copied
  const trip = { from: shared.applied.from, to: shared.applied.to };
  const starred = !!trip.from.text.trim() && !!trip.to.text.trim() && shared.favorites.some((f) => sameTrip(f, trip));
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);
  const share = async () => {
    const first = it.legs[0];
    const { planner } = shared;
    const url = connectionLink({ ...trip, ops: planner.ops, directOnly: planner.directOnly, type: planner.type }, base, first.depart - (walkIn?.min ?? 0), first.depart, first.trip.line.id, location.origin + location.pathname);
    const text = t('shareText', { from: placeLabel(trip.from, t, lang), to: placeLabel(trip.to, t, lang), when: whenLabel(it, base, shared.ctx.now, t, lang) });
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('appName'), text, url });
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return; // the traveller closed the share sheet
      }
    }
    if (await copyText(url)) setToast(t('linkCopied'));
  };
  const iconBtn = 'inline-flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2 text-sm font-semibold text-sky-700 transition-colors hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-400/10';
  return (
    <div className="flex flex-col gap-3" data-testid="connection-detail">
      <BackBar label={t('connectionBack')} onBack={onBack} testid="connection-back">
          <button
            type="button"
            onClick={() => shared.toggleFavorite(trip)}
            disabled={!trip.from.text.trim() || !trip.to.text.trim()}
            aria-pressed={starred}
            aria-label={starred ? t('removeFavorite') : t('addFavorite')}
            title={starred ? t('removeFavorite') : t('addFavorite')}
            data-testid="detail-favorite"
            className={`${iconBtn} text-slate-400! hover:text-amber-500! disabled:opacity-40`}
          >
            <Icon name="star" className={`size-5 ${starred ? 'fill-amber-400 text-amber-500' : ''}`} />
          </button>
          <button type="button" onClick={() => void share()} aria-label={t('shareConnection')} title={t('shareConnection')} data-testid="share-connection" className={iconBtn}>
            <Icon name="share" className="size-5" />
          </button>
          {map && (
            <button type="button" onClick={() => mapBox.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })} aria-label={t('mapShort')} title={t('mapShort')} data-testid="scroll-to-map" className={iconBtn}>
              <Icon name="map" className="size-5" />
            </button>
          )}
          {it.legs.filter((l) => pdfHref(l.trip.line)).map((l, i) => (
            <a key={i} href={pdfHref(l.trip.line)} target="_blank" rel="noreferrer" aria-label={`${t('pdfShort')}: ${l.trip.line.number}`} title={`${t('pdfShort')}: ${l.trip.line.number}`} data-testid="open-pdf" className={iconBtn}>
              <Icon name="file" className="size-5" />
              {it.legs.length > 1 && <span className="text-xs">{badgeText(l.trip.line)}</span>}
            </a>
          ))}
          {[...new Map(it.legs.filter((l) => rodoesteHref(l.trip.line)).map((l) => [rodoesteHref(l.trip.line)!, l])).keys()].map((href) => (
            <a key={href} href={href} target="_blank" rel="noreferrer" aria-label={t('rodoestePdf')} title={t('rodoestePdf')} data-testid="open-rodoeste-pdf" className={iconBtn}>
              <Icon name="file" className="size-5" />
              <span className="text-xs">R</span>
            </a>
          ))}
      </BackBar>
      <div className="overflow-hidden rounded-2xl border border-slate-200/70 bg-white dark:border-slate-700/70 dark:bg-slate-900">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 bg-slate-100 px-4 py-1.5 text-sm dark:bg-slate-800/80">
          <span className="whitespace-nowrap font-semibold text-slate-700 first-letter:uppercase dark:text-slate-200" data-testid="connection-date">
            {whenLabel(it, base, shared.ctx.now, t, lang)}
          </span>
          <span className="text-slate-500 tabular-nums dark:text-slate-400">
            {duration(it.arrive - it.depart, t)}
            {totalWalk(it, walkIn, walkOut) > 0 && <span data-testid="walk-total"> · 🚶 {t('walkTotal', { n: totalWalk(it, walkIn, walkOut) })}</span>}
            <Fare it={it} card={shared.fareCard} />
          </span>
        </div>
        <div className="px-3 py-3">
          <Rides it={it} fare={fare} shared={shared} base={base} fromPt={fromPt} toPt={toPt} walkIn={walkIn} walkOut={walkOut} />
        </div>
      </div>
      {fare.mixed && shared.fareCard !== 'yellow' && (
        <p className="rounded-xl border border-slate-200/70 bg-white px-3 py-2 text-sm text-slate-600 dark:border-slate-700/70 dark:bg-slate-900 dark:text-slate-300" data-testid="fare-mixed">
          {t('fareMixed')}
        </p>
      )}
      {noPos.map((name) => (
        <p key={name} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200" data-testid="approx-place">
          {t('approxPlace', { name })}
        </p>
      ))}
      {estimatedNote}
      {map && <div ref={mapBox} className="scroll-mt-[calc(var(--header-h,0px)+3.5rem)]">{map}</div>}
      {toast && (
        <div role="status" aria-live="polite" data-testid="toast" className="pointer-events-none fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4 lg:bottom-8">
          <span className="rounded-full bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-lg dark:bg-slate-100 dark:text-slate-900">{toast}</span>
        </div>
      )}
    </div>
  );
}

/** Puts text on the clipboard (the async API needs a secure context; the fallback covers http and old browsers). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      ta.remove();
    }
  }
}
