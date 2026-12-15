import { metres } from '../../../shared/geo.mjs';
import { useState } from 'react';
import { useT } from '../../i18n';
import { tripStops } from '../../lib/network';
import { nearestEndPt } from '../../lib/plannerSearch';
import { ConnectionCard } from '../Connection';
import { KofiSupport } from '../KofiSupport';
import type { Shared } from '../common';
import { StepButton } from './StepButton';
import type { PlannerState } from './usePlanner';

/** The found connections in time order, with "earlier" above and "later" below. */
export function ConnectionList({ shared, p }: { shared: Shared; p: PlannerState }) {
  const { t } = useT();
  const [showRest, setShowRest] = useState(false);
  const { all, rest, date, selected, spent } = p;
  const end = p.result?.rest?.end;
  const where = end === 'from' ? p.dFrom.text : p.dTo.text;
  // the stop of a "rest of the parish" bus and how far it is from the centre of the place (the walk is shown only where one could walk it)
  const farStop = (it: (typeof rest)[number]['it']) => {
    const l = end === 'from' ? it.legs[0] : it.legs[it.legs.length - 1];
    const st = tripStops(l.trip)[end === 'from' ? l.fromPos : l.toPos];
    const ref = end === 'from' ? p.result?.ext.from : p.result?.ext.to;
    if (!ref || st?.lat === undefined || st.lon === undefined) return null;
    return { m: metres({ lat: st.lat, lon: st.lon }, nearestEndPt(ref, st)) };
  };
  const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
  if (!all.length && !rest.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <StepButton onClick={p.earlier} spent={!!spent.early} busy={p.paging === 'early'} label={t('earlierConnections')} spentLabel={t('noEarlier')} testid="earlier-connections" />
      {all.map(({ key: k, it }) => (
        <ConnectionCard key={k} it={it} shared={shared} base={date} selected={selected?.key === k} onOpen={() => p.openConnection(k)} fromPt={p.fromPtOf(it)} toPt={p.toPtOf(it)} />
      ))}
      <StepButton onClick={p.later} spent={!!spent.late} busy={p.paging === 'late'} label={t('laterConnections')} spentLabel={t('noLater')} testid="later-connections" />
      {rest.length > 0 && (
        <details className="rounded-2xl border border-slate-200/70 bg-white dark:border-slate-700/70 dark:bg-slate-900" data-testid="parish-rest" open={showRest || !all.length} onToggle={(e) => setShowRest(e.currentTarget.open)}>
          <summary className="cursor-pointer select-none px-4 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200">{t('moreInPlace', { name: where, n: rest.length })}</summary>
          {(showRest || !all.length) && (
          <div className="flex flex-col gap-3 px-2 pb-3">
            <p className="px-2 text-xs text-slate-500 dark:text-slate-400">{t('moreInPlaceHint')}</p>
            {rest.map(({ key: k, it }) => {
              const far = farStop(it);
              const near = !!far && far.m <= 3000;
              return (
                <div key={k} className="flex flex-col gap-1">
                  {far && <span className="px-2 text-xs font-medium text-slate-500 dark:text-slate-400" data-testid="rest-distance">{t('fromCentre', { km: km(far.m) })}</span>}
                  <ConnectionCard it={it} shared={shared} base={date} selected={selected?.key === k} onOpen={() => p.openConnection(k)} fromPt={near ? p.fromPtOf(it) : undefined} toPt={near ? p.toPtOf(it) : undefined} />
                </div>
              );
            })}
          </div>
          )}
        </details>
      )}
      <KofiSupport message={t('kofiResults')} ctaText={t('kofiCta')} />
    </div>
  );
}
