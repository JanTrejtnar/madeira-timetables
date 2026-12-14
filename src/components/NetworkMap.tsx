import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import '../lib/leafletGuard';
import { tapMarker } from '../lib/tapMarker';
import { addBasemap } from '../lib/basemap';
import { useT } from '../i18n';
import { reducedMotion } from '../lib/motion';
import { departuresFrom } from '../lib/nearby';
import { decodeSegment, loadOverview, type Overview } from '../lib/overview';
import { dirKey } from '../lib/network';
import { OPERATORS, operatorById, operatorOf, type OperatorId } from '../lib/operators';
import { simplify } from '../lib/simplify';
import { localStopName } from '../lib/text';
import type { Line } from '../types';
import { EstTag, LineBadge, type Shared } from './common';
import { Icon } from './Icons';
import { LocateFab, LocateHint } from './LocateControl';
import { KofiSupport } from './KofiSupport';
import { useLiveLocation } from '../lib/liveLocation';
import { useFocusScope } from '../lib/focusScope';

type Selection = { kind: 'stop'; nodeId: number } | { kind: 'line'; id: number } | { kind: 'via'; idx: number } | null;

const touch = typeof window !== 'undefined' && (L.Browser.mobile || navigator.maxTouchPoints > 0);
/** zoom from which stops with at least this many lines are drawn: the hubs first, every stop when zoomed in close */
const TIER_ZOOM = [0, 13, 14];
/** a "Via" place: a diamond (a stop is a circle); a marker, so it cannot sit on the stops' shared canvas */
const viaIcon = L.divIcon({ className: 'via-diamond', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] });
/** zoom from which the full-resolution geometry of the lines is drawn; below it a copy simplified to about 30 m */
const DETAIL_ZOOM = 13;
/** zoom from which the "Via" places are drawn */
const VIA_ZOOM = 13;
const LITE_TOLERANCE = 0.0003;
const tierOf = (lineCount: number, hub: boolean) => (hub || lineCount >= 6 ? 0 : lineCount >= 2 ? 1 : 2);
/** Madeira with a margin */
const ISLAND: L.LatLngBoundsLiteral = [[32.60, -17.27], [32.88, -16.65]];
/** Porto Santo, 40 km to the north-east */
const PORTO_SANTO: L.LatLngBoundsLiteral = [[33.00, -16.42], [33.13, -16.27]];

/** The whole network when no route is shown: lines in the colour of their operator, stops as tappable points, a panel for the tapped one. */
export function NetworkMap({ shared, fill = false }: { shared: Shared; fill?: boolean }) {
  const { t, lang } = useT();
  const { net, lines, userPos } = shared;
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [mapInst, setMapInst] = useState<L.Map | null>(null);
  const loc = useLiveLocation(mapInst, t('yourPosition'));
  const liveFix = loc.fix !== null;
  const [overview, setOverview] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState<Selection>(null);
  const [full, setFull] = useState(false);
  const [island, setIsland] = useState<'madeira' | 'portoSanto'>('madeira');
  const selNow = useRef(sel);
  selNow.current = sel;
  // Escape closes the open panel first, then the full screen
  useEffect(() => {
    if (sel === null) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setSel(null);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [sel]);
  useEffect(() => {
    if (!full) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && selNow.current === null && setFull(false);
    document.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', key);
      document.body.style.overflow = prev;
    };
  }, [full]);
  const selRef = useRef(setSel);
  selRef.current = setSel;

  const lineById = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);
  /** lines calling at each node, built once per network */
  const linesAt = useMemo(() => {
    const m = new Map<number, Map<number, Line>>();
    for (const line of lines) {
      line.directions.forEach((_, di) => {
        for (const id of net.dirNodes.get(dirKey(line, di)) ?? []) (m.get(id) ?? m.set(id, new Map()).get(id)!).set(line.id, line);
      });
    }
    return m;
  }, [net, lines]);

  useEffect(() => {
    let alive = true;
    loadOverview().then((o) => alive && setOverview(o), () => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const lineLayers = useRef(new Map<number, L.Polyline[]>());
  /** the line nearest to a point of the map (within a finger's reach), set while the lines are drawn */
  const hitLine = useRef<((at: L.LatLng) => number | null) | null>(null);
  const operatorGroups = useRef(new Map<OperatorId, L.LayerGroup>());
  const stopApi = useRef<{ light: (id: number | null) => void; raise: () => void } | null>(null);
  const selStop = useRef<number | null>(null);
  /** one canvas for lines and stops: they share its hit testing, so both stay clickable */
  const renderer = useRef<L.Canvas | null>(null);
  const baseWeight = useRef(new WeakMap<L.Polyline, number>());

  // the map itself
  useEffect(() => {
    const container = el.current;
    if (!container) return;
    const map = L.map(container, { zoomControl: true, preferCanvas: true, scrollWheelZoom: fill, zoomAnimation: !reducedMotion(), wheelDebounceTime: 60 });
    addBasemap(map);
    map.fitBounds(ISLAND, { animate: false });
    let moved = false;
    map.once('movestart', () => (moved = true));
    const syncView = () => container.setAttribute('data-view', `${map.getZoom()}|${map.getCenter().lat.toFixed(5)}|${map.getCenter().lng.toFixed(5)}`);
    syncView();
    map.on('moveend', syncView);
    map.on('moveend', () => setIsland(map.getCenter().lat > 32.95 ? 'portoSanto' : 'madeira'));
    // a tap picks the NEAREST line within reach (a finger is 40 px wide, a line 3), not whichever canvas layer is on top at the exact pixel; no line near = nothing selected
    map.on('click', (e) => {
      const id = hitLine.current?.((e as L.LeafletMouseEvent).latlng) ?? null;
      selRef.current(id === null ? null : { kind: 'line', id });
    });
    renderer.current = L.canvas({ padding: 0.4 });
    mapRef.current = map;
    setMapInst(map);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(container);
    // the container may be laid out after the map is created: fit the island once its size is known, unless the user already moved the map
    const late = setTimeout(() => {
      map.invalidateSize();
      if (!moved) map.fitBounds(ISLAND, { animate: false });
    }, 250);
    return () => {
      clearTimeout(late);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      setMapInst(null);
      renderer.current = null;
      lineLayers.current = new Map();
      operatorGroups.current = new Map();
    };
  }, [fill]);

  // lines: one canvas, the busiest on top; a coarse copy of every polyline is drawn until the map is zoomed in close
  useEffect(() => {
    const map = mapRef.current;
    const canvas = renderer.current;
    if (!map || !overview || !canvas) return;
    const groups = new Map<OperatorId, L.LayerGroup>(OPERATORS.map((o) => [o.id, L.layerGroup().addTo(map)]));
    operatorGroups.current = groups;
    const layers = new Map<number, L.Polyline[]>();
    const geo = new Map<L.Polyline, { full: [number, number][]; lite: [number, number][] }>();
    const detailed = () => map.getZoom() >= DETAIL_ZOOM;
    for (const o of [...overview.lines].sort((a, b) => a.t - b.t)) {
      const line = lineById.get(o.i);
      if (!line) continue;
      const op = operatorOf(line);
      const group = groups.get(op)!;
      const weight = 2 + Math.min(3, o.t / 25);
      const polys: L.Polyline[] = [];
      for (const seg of o.p) {
        const full = decodeSegment(seg);
        const lite = simplify(full, LITE_TOLERANCE);
        const pl = L.polyline(detailed() ? full : lite, { renderer: canvas, color: operatorById(op).color, weight, opacity: 0.9, lineCap: 'round', lineJoin: 'round', smoothFactor: 1.5 }).addTo(group);
        if (!touch) pl.bindTooltip(`${line.number} · ${line.name}`, { sticky: true });
        geo.set(pl, { full, lite });
        baseWeight.current.set(pl, weight);
        polys.push(pl);
      }
      layers.set(line.id, polys);
    }
    lineLayers.current = layers;
    // the nearest visible line within reach of a tap / click (ties go to the busier line, which is drawn on top)
    hitLine.current = (at) => {
      const reach = touch ? 24 : 12;
      const p = map.latLngToLayerPoint(at);
      const lo = map.layerPointToLatLng(p.subtract([reach, reach]));
      const hi = map.layerPointToLatLng(p.add([reach, reach]));
      const box = L.latLngBounds(lo, hi);
      let bestId: number | null = null;
      let bestD = Infinity;
      for (const [id, polys] of layers) {
        for (const pl of polys) {
          if (!map.hasLayer(pl) || !pl.getBounds().intersects(box)) continue;
          const pts = (pl.getLatLngs() as L.LatLng[]).map((q) => map.latLngToLayerPoint(q));
          for (let i = 1; i < pts.length; i++) {
            const d = L.LineUtil.pointToSegmentDistance(p, pts[i - 1], pts[i]);
            if (d <= reach && d <= bestD + 1.5) {
              bestId = id;
              bestD = Math.min(d, bestD);
            }
          }
        }
      }
      return bestId;
    };
    // desktop: the pointer shows a line is within reach (the same test as the click), at most once per frame
    let frame = 0;
    const hover = (e: L.LeafletMouseEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        map.getContainer().style.cursor = hitLine.current?.(e.latlng) != null ? 'pointer' : '';
      });
    };
    if (!touch) map.on('mousemove', hover);
    let wasDetailed = detailed();
    const swap = () => {
      if (detailed() === wasDetailed) return;
      wasDetailed = detailed();
      for (const [pl, g] of geo) pl.setLatLngs(wasDetailed ? g.full : g.lite);
    };
    map.on('zoomend', swap);
    return () => {
      hitLine.current = null;
      cancelAnimationFrame(frame);
      map.off('mousemove', hover);
      map.getContainer().style.cursor = '';
      map.off('zoomend', swap);
      for (const g of groups.values()) g.remove();
    };
  }, [overview, lineById, fill]);

  // stops: hubs from far away, more as the map zooms in; only those in view, created on first need
  useEffect(() => {
    const map = mapRef.current;
    const canvas = renderer.current;
    if (!map || !canvas) return;
    const ids: number[][] = [[], [], []];
    const tierById = new Map<number, number>();
    for (const n of net.nodes) {
      if (n.lat === undefined || n.lon === undefined || !linesAt.get(n.id)?.size) continue;
      const tier = tierOf(linesAt.get(n.id)!.size, !!n.transferHub);
      ids[tier].push(n.id);
      tierById.set(n.id, tier);
    }
    const base = (id: number) => {
      const tier = tierById.get(id) ?? 2;
      return { radius: tier === 0 ? 6 : tier === 1 ? 4.5 : 3.5, color: '#0f172a', weight: tier === 0 ? 2.5 : 2, fillColor: '#ffffff', fillOpacity: 1 };
    };
    const made = new Map<number, L.CircleMarker>();
    const make = (id: number): L.CircleMarker => {
      let m = made.get(id);
      if (!m) {
        const n = net.nodes[id];
        m = tapMarker([n.lat as number, n.lon as number], { renderer: canvas, ...base(id), bubblingMouseEvents: false })
          .on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            selRef.current({ kind: 'stop', nodeId: id });
          });
        // a tooltip on touch would cover the stop panel that opens at the same tap
        if (!touch) m.bindTooltip(localStopName(n.name, lang));
        made.set(id, m);
      }
      return m;
    };
    const group = L.layerGroup().addTo(map);
    const shown = new Set<number>();
    // "Via X" places (Ilha, Ribeiro Serrão ...): no stops, so no timetable of their own, but the buses of the trips with the note pass them; same layer and lifecycle as the stops
    const viaMade = new Map<number, L.Marker>();
    const viaShown = new Set<number>();
    const viaMarker = (idx: number) => {
      let m = viaMade.get(idx);
      if (!m) {
        const p = (overview?.places ?? [])[idx];
        m = L.marker([p.la / 1e5, p.lo / 1e5], { icon: viaIcon, keyboard: false, bubblingMouseEvents: false })
          .on('click', (e) => {
            L.DomEvent.stopPropagation(e);
            selRef.current({ kind: 'via', idx });
          });
        if (!touch) m.bindTooltip(p.n);
        viaMade.set(idx, m);
      }
      return m;
    };
    let lit: number | null = null;
    const refresh = () => {
      const z = map.getZoom();
      const view = map.getBounds().pad(0.25);
      (overview?.places ?? []).forEach((p, idx) => {
        const want = z >= VIA_ZOOM && view.contains([p.la / 1e5, p.lo / 1e5]);
        if (want && !viaShown.has(idx)) (group.addLayer(viaMarker(idx)), viaShown.add(idx));
        else if (!want && viaShown.has(idx)) (group.removeLayer(viaMarker(idx)), viaShown.delete(idx));
      });
      const want = new Set<number>();
      ids.forEach((list, i) => {
        if (z < TIER_ZOOM[i]) return;
        for (const id of list) {
          const n = net.nodes[id];
          if (view.contains([n.lat as number, n.lon as number])) want.add(id);
        }
      });
      if (selStop.current !== null && tierById.has(selStop.current)) want.add(selStop.current);
      for (const id of shown) if (!want.has(id)) (group.removeLayer(made.get(id)!), shown.delete(id));
      for (const id of want) if (!shown.has(id)) (group.addLayer(make(id)), shown.add(id));
    };
    /** the tapped stop is large and yellow, the one tapped before goes back to its size */
    const light = (id: number | null) => {
      refresh();
      if (lit !== null && lit !== id) made.get(lit)?.setStyle(base(lit));
      lit = id;
      if (id === null) return;
      const m = made.get(id);
      if (!m) return;
      m.setStyle({ radius: 9, fillColor: '#facc15' });
      m.bringToFront();
      map.panTo(m.getLatLng(), { animate: !reducedMotion() });
    };
    /** a highlighted line is brought to the front of the shared canvas, over the stops: the stops go back on top so they can still be tapped */
    const raise = () => {
      for (const id of shown) made.get(id)?.bringToFront();
      if (lit !== null) made.get(lit)?.bringToFront();
    };
    stopApi.current = { light, raise };
    refresh();
    if (selStop.current !== null) light(selStop.current);
    map.on('moveend', refresh);
    return () => {
      map.off('moveend', refresh);
      stopApi.current = null;
      group.remove();
    };
  }, [net, linesAt, fill, lang, overview]);

  // the selected stop or line stands out
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const lineId = sel?.kind === 'line' ? sel.id : null;
    for (const [id, polys] of lineLayers.current) for (const p of polys) p.setStyle({ opacity: lineId === null || id === lineId ? 0.9 : 0.25, weight: (baseWeight.current.get(p) ?? 3) + (id === lineId ? 3 : 0) });
    if (lineId !== null) lineLayers.current.get(lineId)?.forEach((p) => p.bringToFront());
    const stopId = sel?.kind === 'stop' ? sel.nodeId : null;
    selStop.current = stopId;
    stopApi.current?.light(stopId);
    if (lineId !== null) stopApi.current?.raise();
  }, [sel, overview]);

  // the user's position
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userPos) return;
    // the live watch (useLiveLocation) draws its own dot and ring: this one stands in only until it has a fix, so there are never two
    if (liveFix) return;
    const dot = L.marker([userPos.lat, userPos.lon], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), zIndexOffset: 1000, keyboard: false }).bindTooltip(t('yourPosition')).addTo(map);
    const ring = L.circle([userPos.lat, userPos.lon], { renderer: L.svg(), interactive: false, radius: Math.min(userPos.acc, 500), color: '#2563eb', weight: 1, fillOpacity: 0.08 }).addTo(map);
    return () => {
      dot.remove();
      ring.remove();
    };
  }, [userPos?.seq, liveFix, fill, t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const map = mapRef.current;
    if (map && userPos) map.flyTo([userPos.lat, userPos.lon], Math.max(map.getZoom(), 15), { duration: 0.6, animate: !reducedMotion() });
  }, [userPos?.seq, fill]); // eslint-disable-line react-hooks/exhaustive-deps

  const node = sel?.kind === 'stop' ? net.nodes[sel.nodeId] : null;
  const picked = sel?.kind === 'line' ? lineById.get(sel.id) : null;
  const viaPlace = sel?.kind === 'via' ? overview?.places?.[sel.idx] : undefined;

  return (
    <div className={full ? 'fixed inset-0 z-1000 bg-white dark:bg-slate-950' : 'relative h-full w-full'} data-testid="network-map">
      <div ref={el} className="isolate size-full bg-slate-200 dark:bg-slate-800" style={{ touchAction: touch ? 'none' : undefined }} />
      <div className="pointer-events-none absolute bottom-7 left-[max(0.5rem,env(safe-area-inset-left))] z-500 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded-lg bg-white/75 px-2 py-1 text-xs font-medium leading-4 text-slate-600 backdrop-blur-sm dark:bg-slate-900/70 dark:text-slate-300" data-testid="network-legend">
        {OPERATORS.map((o) => (
          <span key={o.id} className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3 rounded-full" style={{ background: o.color }} />
            {o.name}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rotate-45 border-[1.5px] border-dashed border-slate-500 bg-white dark:border-slate-400" aria-hidden="true" />
          {t('mapLegendVia')}
        </span>
      </div>
      <div role="group" aria-label={t('mapIslands')} data-testid="island-switch" className="absolute left-[max(3.5rem,calc(env(safe-area-inset-left)+3.5rem))] top-3 z-500 flex overflow-hidden rounded-xl bg-white text-xs font-semibold shadow-md ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
        {(['madeira', 'portoSanto'] as const).map((id) => (
          <button
            key={id}
            type="button"
            data-testid={`island-${id}`}
            aria-pressed={island === id}
            onClick={() => mapRef.current?.flyToBounds(id === 'madeira' ? ISLAND : PORTO_SANTO, { duration: 0.8, animate: !reducedMotion() })}
            className={`min-h-10 px-3 ${island === id ? 'bg-sky-600 text-white' : 'text-sky-700 dark:text-sky-300'}`}
          >
            {id === 'madeira' ? 'Madeira' : 'Porto Santo'}
          </button>
        ))}
      </div>
      <LocateFab status={loc.status} following={loc.following} onClick={loc.locate} className="right-[max(0.75rem,env(safe-area-inset-right))] top-16" />
      <LocateHint status={loc.status} />
      <button
        type="button"
        onClick={() => setFull((v) => !v)}
        aria-label={full ? t('mapExitFullscreen') : t('mapFullscreen')}
        title={full ? t('mapExitFullscreen') : t('mapFullscreen')}
        data-testid="map-fullscreen"
        className="absolute right-[max(0.75rem,env(safe-area-inset-right))] top-3 z-500 flex size-10 cursor-pointer items-center justify-center rounded-xl bg-white text-sky-700 shadow-md ring-1 ring-slate-200 dark:bg-slate-900 dark:text-sky-300 dark:ring-slate-700"
      >
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {full ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
        </svg>
      </button>
      <KofiSupport variant="fab" message={t('kofiCta')} className="absolute bottom-[5.5rem] right-[max(0.75rem,env(safe-area-inset-right))] z-500 sm:bottom-7" />
      {!overview && !failed && (
        <p role="status" className="absolute bottom-16 left-1/2 z-500 -translate-x-1/2 rounded-xl bg-white/95 px-3 py-2 text-xs font-medium text-slate-600 shadow-md dark:bg-slate-900/95 dark:text-slate-300" data-testid="network-loading">
          {t('mapLoadingLines')}
        </p>
      )}
      {failed && <p className="absolute bottom-4 left-4 z-500 rounded-xl bg-white/95 px-3 py-2 text-xs text-amber-700 shadow-md dark:bg-slate-900/95 dark:text-amber-300">{t('mapUnavailable')}</p>}
      {node && <StopPanel shared={shared} nodeId={node.id} lines={[...(linesAt.get(node.id)?.values() ?? [])]} onClose={() => setSel(null)} />}
      {picked && <LinePanel shared={shared} line={picked} onClose={() => setSel(null)} />}
      {viaPlace && <ViaPanel shared={shared} lines={viaPlace.i.flatMap((id) => lineById.get(id) ?? [])} name={viaPlace.n} onClose={() => setSel(null)} />}
    </div>
  );
}

const panelCls = 'absolute inset-x-2 bottom-2 z-600 max-h-[55%] overflow-auto rounded-2xl border border-slate-200/70 bg-white p-3.5 shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:right-auto sm:w-96';

function CloseButton({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  return (
    <button type="button" onClick={onClose} aria-label={t('close')} className="flex size-9 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
      <Icon name="close" className="size-5" />
    </button>
  );
}

/** Tapped stop: the lines that call there, the next departures and "From / To" buttons for the planner. */
function StopPanel({ shared, nodeId, lines, onClose }: { shared: Shared; nodeId: number; lines: Line[]; onClose: () => void }) {
  const { t, lang } = useT();
  const node = shared.net.nodes[nodeId];
  const deps = useMemo(() => departuresFrom(shared.net, shared.lines, { nodeId, key: node.key }, shared.ctx, 6), [shared.net, shared.lines, shared.ctx, nodeId, node.key]);
  const sorted = useMemo(() => [...lines].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })), [lines]);
  const panel = useRef<HTMLDivElement>(null);
  // not modal (the map stays usable): the focus moves into the panel and returns when it closes
  useFocusScope(panel, true, false);
  return (
    <div ref={panel} className={panelCls} role="dialog" aria-label={node.name} data-testid="stop-panel">
      <div className="flex items-start gap-2">
        <Icon name="bus" className="mt-1 size-5 shrink-0 text-sky-600" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-6">{localStopName(node.name, lang)}</h3>
          {(node.par || node.muni) && <p className="text-xs text-slate-500 dark:text-slate-400">{node.par ?? node.muni}</p>}
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label={t('stopLines')}>
        {sorted.map((l) => (
          <button key={l.id} type="button" onClick={() => shared.openLine(l.id)} aria-label={`${l.number} ${l.name}`} className="rounded-lg transition-opacity hover:opacity-80 active:opacity-70">
            <LineBadge line={l} />
          </button>
        ))}
      </div>
      <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{t('stopNextDepartures')}</h4>
      <ul className="mt-1.5 flex flex-col gap-1.5 text-sm" data-testid="stop-panel-departures">
        {!deps.length && <li className="text-slate-500">{t('noDeparturesHere')}</li>}
        {deps.map((d, i) => (
          <li key={i}>
            <button type="button" onClick={() => shared.openLine(d.line.id, d.dirIndex)} className="flex w-full items-center gap-2 text-left">
              <LineBadge line={d.line} />
              <span className="min-w-0 flex-1 truncate text-slate-500">{d.line.directions[d.dirIndex].to}</span>
              <span className="font-semibold tabular-nums">{d.estimated ? <EstTag>~{d.next.t}</EstTag> : d.next.t}</span>
              <span className="w-14 text-right text-xs text-slate-400">{t('durMin', { n: d.next.inMin })}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" data-testid="stop-set-from" onClick={() => shared.useStopAs('from', localStopName(node.name, lang), node.key)} className="min-h-10 rounded-xl bg-sky-600 px-3 text-sm font-semibold text-white active:bg-sky-700">
          {t('setAsFrom')}
        </button>
        <button type="button" data-testid="stop-set-to" onClick={() => shared.useStopAs('to', localStopName(node.name, lang), node.key)} className="min-h-10 rounded-xl px-3 text-sm font-semibold text-sky-700 ring-1 ring-sky-200 active:bg-sky-50 dark:text-sky-300 dark:ring-sky-500/30">
          {t('setAsTo')}
        </button>
      </div>
    </div>
  );
}

/** Tapped "Via" place: the lines that pass it (no departures: it is not a stop). */
function ViaPanel({ shared, name, lines, onClose }: { shared: Shared; name: string; lines: Line[]; onClose: () => void }) {
  const { t } = useT();
  const sorted = [...lines].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  return (
    <div className={panelCls} role="dialog" aria-label={name} data-testid="via-panel">
      <div className="flex items-start gap-2">
        <Icon name="bus" className="mt-1 size-5 shrink-0 text-slate-500" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-6">{name}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('viaPlaceNote')}</p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5" aria-label={t('stopLines')}>
        {sorted.map((l) => (
          <button key={l.id} type="button" onClick={() => shared.openLine(l.id)} aria-label={`${l.number} ${l.name}`} className="rounded-lg transition-opacity hover:opacity-80 active:opacity-70">
            <LineBadge line={l} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Tapped line: name, route and the way to its timetable. */
function LinePanel({ shared, line, onClose }: { shared: Shared; line: Line; onClose: () => void }) {
  const { t } = useT();
  return (
    <div className={panelCls} role="dialog" aria-label={`${line.number} ${line.name}`} data-testid="line-panel">
      <div className="flex items-start gap-2">
        <LineBadge line={line} large />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-6">{line.name}</h3>
          <p className="text-sm text-slate-500 dark:text-slate-400">{line.route}</p>
        </div>
        <CloseButton onClose={onClose} />
      </div>
      <button type="button" onClick={() => shared.openLine(line.id)} className="mt-3 min-h-10 w-full rounded-xl bg-sky-600 px-3 text-sm font-semibold text-white active:bg-sky-700">
        {t('openTimetable')}
      </button>
    </div>
  );
}
