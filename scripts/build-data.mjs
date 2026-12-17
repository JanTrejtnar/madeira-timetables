// Copies parsed data into public/ for the app: schedules.json, route geometries and (small) original PDFs
// of lines whose schedule could not be parsed. Everything else links to the original siga.madeira.gov.pt PDF.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEstimates, estimateTripEnds } from './lib-estimate.mjs';
import { classifyLine } from './lib-classify.mjs';
import { buildStopIndex, fillCoords, inheritSameSpot, inheritSplitStops } from './lib-coords.mjs';
import { interpolateStops } from './lib-interpolate.mjs';
import { snapShapeEnds } from './lib-shape-ends.mjs';
import { applyOsm } from './lib-osm.mjs';
import { prepareAreas } from './lib-areas.mjs';
import { cleanTexts } from './lib-text.mjs';
import { addViaPlaces, attachViaRoutes } from './lib-via.mjs';
import { attachRoutes } from './lib-routes.mjs';
import { addTerminalStops, estimateTerminals } from './lib-terminals.mjs';
import { applyExpressRules } from './lib-express.mjs';
import { applyConnections } from './lib-connections.mjs';
import { enrichStops, fillSparseStops, fillAutoStops, dropRoadMarkers, enrichedKm, addPlannerDepartures, pinPatternStops, splitDirectionsByNote, mergeExpressInto701, extendByNote, joinConnectionPieces, addConnectionTrips } from './lib-enrich.mjs';
import { applyOverrides, applyFunchalTerminals, terminalWalks } from './lib-overrides.mjs';
import { applyGtfs, assignMunicipalities, gtfsAsLine } from './lib-gtfs.mjs';
import { buildPois } from './lib-pois.mjs';
import { buildOverview } from './lib-overview.mjs';
import { buildShapesPack } from './lib-shapes-pack.mjs';
import { loadNoteFixes, recodeNotes } from './lib-note-fixes.mjs';
import { applyLineNumberOverrides } from './lib-line-numbers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public');
const MAX_LOCAL_PDF = 1_000_000;
const data = JSON.parse(await readFile(path.join(ROOT, 'data', 'schedules.json'), 'utf8'));

// new line numbers printed on the timetables before SIGA's index has them (data/line-number-overrides.json); `number` itself stays the technical key
const lineNumberOverrides = JSON.parse(await readFile(path.join(ROOT, 'data', 'line-number-overrides.json'), 'utf8')).lines;
console.log('lines given their new number(s) from data/line-number-overrides.json:', applyLineNumberOverrides(data.lines, lineNumberOverrides));

await rm(path.join(OUT, 'data'), { recursive: true, force: true });
await rm(path.join(OUT, 'pdf'), { recursive: true, force: true });
await mkdir(path.join(OUT, 'data'), { recursive: true });
await mkdir(path.join(OUT, 'pdf'), { recursive: true });

const reclassified = [];
let local = 0;
// legend texts the parser cut off (data/note-fixes.json)
const { fixes: noteFixes, recode: noteRecode } = loadNoteFixes(path.join(ROOT, 'data', 'note-fixes.json'));
let estimated = 0;
const rejected = [];
const fullLegend = new Map(); // the whole legend of a line before the unused entries are dropped: a mark added later (data/connections.json) may need one
for (const l of data.lines) {
  Object.assign((l.notes ??= {}), noteFixes[l.number] ?? {});
  recodeNotes(l, noteRecode[l.number]);
  // a trailing "/" is the separator in front of the English half of a bilingual legend entry
  for (const [k, v] of Object.entries(l.notes)) l.notes[k] = String(v).replace(/\s*\/\s*$/, '');
  delete l.warnings; // parser diagnostics are not needed in the app
  const why = classifyLine(l, path.join(ROOT, 'data', 'shapes'));
  if (why) reclassified.push(`${l.number}: ${why}`);
  estimated += addEstimates(l, path.join(ROOT, 'data', 'shapes'));
  fullLegend.set(l.id, { ...l.notes });
  // keep only the legend entries that some departure refers to (SAM sheets carry a 30-line legend)
  const used = new Set();
  for (const d of l.directions) {
    for (const list of Object.values(d.departures)) for (const x of list) (x.notes ?? []).forEach((n) => used.add(n));
    for (const tr of d.trips ?? []) {
      (tr.notes ?? []).forEach((n) => used.add(n));
      Object.values(tr.rowNotes ?? {}).forEach((m) => used.add(String(m).replace(/\)\s*$/, '').trim())); // "a)" printed in a cell: legend letter a
    }
  }
  l.notes = Object.fromEntries(Object.entries(l.notes ?? {}).filter(([k]) => used.has(k)));
  for (const d of l.directions) if (d.estimateRejected) rejected.push(`${l.number}: ${d.estimateRejected}`);
  // data/raw is not in git (CI has no scrape cache): PDFs of unparsed lines are kept in data/pdf-fallback (committed copy)
  const name = l.pdfFile ? path.basename(l.pdfFile) : null; // null: a line SIGA publishes no PDF for (family "planner")
  const rawSrc = name ? path.join(ROOT, 'data', 'raw', l.pdfFile) : null;
  const fallbackSrc = name ? path.join(ROOT, 'data', 'pdf-fallback', name) : null;
  const src = name && (await stat(rawSrc).then(() => true, () => false)) ? rawSrc : fallbackSrc;
  if (name && !l.hasParsedSchedule && (await stat(src).then((x) => x.size <= MAX_LOCAL_PDF, () => false))) {
    if (src === rawSrc) { await mkdir(path.dirname(fallbackSrc), { recursive: true }); await cp(rawSrc, fallbackSrc); }
    await cp(src, path.join(OUT, 'pdf', name));
    l.pdfLocal = `pdf/${name}`;
    local++;
  }
  delete l.pdfFile;
}
// lines from other operators (data/external/<id>.json, not in SIGA), already in the app's format
for (const f of (await readdir(path.join(ROOT, 'data', 'external'))).filter((x) => x.endsWith('.json')).sort()) {
  const ext = JSON.parse(await readFile(path.join(ROOT, 'data', 'external', f), 'utf8'));
  ext.isInterurbano = ext.type === 'interurbano';
  data.lines.push(ext);
}
// HTML entities ("D&#039;Abra") and ALL CAPS names ("CANIÇAL") of the scraped text, before anything is matched by name
const cleaned = cleanTexts(data.lines);
// official positions from the Horários do Funchal GTFS feed (matched by stop code; data/gtfs/stops.json, `npm run fetch:gtfs`)
const gtfs = JSON.parse(await readFile(path.join(ROOT, 'data', 'gtfs', 'stops.json'), 'utf8'));
const gtfsStats = applyGtfs(data.lines, gtfs);
// hand-checked positions (data/stop-overrides.json) win over GTFS, SIGA and every name match below
const overridden = applyOverrides(data.lines, JSON.parse(await readFile(path.join(ROOT, 'data', 'stop-overrides.json'), 'utf8')));
// stops known only by name: borrow coordinates from stops of other routes (and feed stops) that carry the same name
const osm = JSON.parse(await readFile(path.join(ROOT, 'data', 'osm', 'stops.json'), 'utf8'));
const areas = prepareAreas(JSON.parse(await readFile(path.join(ROOT, 'data', 'osm', 'areas.json'), 'utf8')));
const coords = fillCoords(data.lines, buildStopIndex([...data.lines, gtfsAsLine(gtfs)]));
// still without a position: OpenStreetMap bus stops (data/osm/stops.json, `npm run fetch:osm`), matched by name
const osmPlaces = JSON.parse(await readFile(path.join(ROOT, 'data', 'osm', 'places.json'), 'utf8')).places;
const osmStats = applyOsm(data.lines, osm, areas, path.join(ROOT, 'data', 'shapes'), osmPlaces);
// what name matching could not place: evenly spaced along the route polyline between two known stops
const interpolated = interpolateStops(data.lines, path.join(ROOT, 'data', 'shapes'));
// timetables without a stop list: the two terminals (data/terminals.json) become the stops, so routes and estimates below apply
const terminalStops = addTerminalStops(data.lines, ROOT);
const pinned = pinPatternStops(data.lines, ROOT);
console.log('directions given the stops of a pinned planner route:', pinned);
console.log('directions split by note onto another planner route:', splitDirectionsByNote(data.lines, ROOT));
console.log('line "Via Rápida" merged into 701:', JSON.stringify(mergeExpressInto701(data.lines)));
// Rodoeste prints a change at Ribeira Brava as two columns (head to the hub, tail from it): one journey, joined into one trip so the planner can find it
console.log('connection pieces joined at the hub (Rodoeste):', joinConnectionPieces(data.lines));
console.log('connections printed on rodoeste.com.pt but missing in the SIGA table added:', addConnectionTrips(data.lines));
// the Funchal end of each line sits at the terminal of its operator (data/stop-overrides.json funchalTerminals), before the routes are drawn from it
const stopOverrides = JSON.parse(await readFile(path.join(ROOT, 'data', 'stop-overrides.json'), 'utf8'));
const funchalMoved = applyFunchalTerminals(data.lines, stopOverrides);
data.terminalWalks = terminalWalks(stopOverrides);
console.log('Funchal ends moved to the operator terminal:', funchalMoved, '- walking links:', JSON.stringify(data.terminalWalks));
// OSRM road routes (data/routes.json, `npm run fetch:routes`) for directions without a SIGA polyline
console.log('"Via Rápida" rows (the expressway, not a stop) dropped:', dropRoadMarkers(data.lines));
const routed = attachRoutes(data.lines, ROOT);
const terminalTimes = estimateTerminals(data.lines, path.join(ROOT, 'data', 'shapes'));
const tripEnds = data.lines.reduce((n, l) => n + estimateTripEnds(l, path.join(ROOT, 'data', 'shapes')), 0);
console.log('trips given an estimated arrival at the final destination (no printed time):', tripEnds);
// directions that print only a few timing points (96) get the road's intermediate stops from the planner, with estimated times between the printed ones
const sparse = fillSparseStops(data.lines, ROOT);
console.log('sparse directions given the planner stops between their printed ones:', sparse.n, 'of', sparse.report.length);
const auto = fillAutoStops(data.lines, ROOT);
console.log('directions with a few printed stops given the full stop list of the planner pattern:', auto.n, 'of', auto.report.length);
if (process.env.ENRICH_REPORT) for (const r of auto.report) console.log(`  ${r.ok ? 'OK  ' : 'MISS'} ${r.line}:${r.dir} ${r.from} > ${r.to}: ${r.why}`);
if (process.env.ENRICH_REPORT) for (const r of sparse.report) console.log(`  ${r.ok ? 'OK  ' : 'MISS'} ${r.line} ${r.from} > ${r.to}: ${r.why}`);
// intermediate stops of the terminal-only directions from the SIGA planner (data/siga-patterns.json, `npm run enrich:stops`)
const enrichReport = [];
const enriched = enrichStops(data.lines, ROOT, enrichReport);
enrichedKm(data.lines, path.join(ROOT, 'data', 'shapes'));
const plannerTimes = addPlannerDepartures(data.lines, ROOT);
console.log('directions without printed departures given the planner trips:', plannerTimes);
// trips that run on past the printed terminus (line 3 "FG": Fajã das Galinhas): a direction of their own, one derived stop longer; its road line is drawn like the others
console.log('directions extended past the printed terminus (derived stop):', extendByNote(data.lines, ROOT));
// after the stop lists are final (line 7 gets its stops from the planner patterns): the rules name stops of the direction
const expressRules = JSON.parse(await readFile(path.join(ROOT, 'data', 'express-rules.json'), 'utf8')).lines;
console.log('directions with express departures (data/express-rules.json):', applyExpressRules(data.lines, expressRules));
// trips that are two buses (a bus of another line to Ribeira Brava, a change there): data/connections.json; after the stop lists are final (indexes are rows of the stops)
console.log('trips marked as a change of bus (data/connections.json):', applyConnections(data.lines, JSON.parse(await readFile(path.join(ROOT, 'data', 'connections.json'), 'utf8')), fullLegend));
attachRoutes(data.lines, ROOT);
console.log('terminal-only directions given the planner stops:', enriched, 'of', enrichReport.length);
if (process.env.ENRICH_REPORT) for (const r of enrichReport) console.log(`  ${r.ok ? 'OK  ' : 'MISS'} ${r.line} ${r.from} > ${r.to}: ${r.why}`);
console.log('terminal-only directions given stops / routed and estimated:', terminalStops.done, '/', terminalTimes, '- terminals unknown for:', terminalStops.skipped.length);
// "Via Aeroporto"-style notes: where the place lies in each direction (the app inserts it for the trips with the note); after the routes, whose polylines tell the stretch
const viaPlaces = addViaPlaces(data.lines, osm, osmPlaces, JSON.parse(await readFile(path.join(ROOT, 'data', 'via-places.json'), 'utf8')), null, areas, path.join(ROOT, 'data', 'shapes'));
const sameSpot = inheritSameSpot(data.lines);
console.log('estimated stops that took the position of an official namesake within 250 m:', sameSpot);
console.log('estimated stops that took the position of an official stop of a differently printed name within 150 m (inherited_split_stop):', inheritSplitStops(data.lines));
// precision of every position (the OSM step already set settlement_center / exact for its stops)
const precision = { exact: 0, interpolated: 0, settlement_center: 0, name_match: 0, manual_osm_match: 0, corridor_osm_match: 0, interpolated_road_point: 0, place_centroid: 0, inherited_split_stop: 0 };
for (const l of data.lines) {
  for (const d of l.directions) {
    for (const s of d.stops) {
      if (s.lat === undefined) continue;
      s.locationPrecision ??= s.isEstimatedLocation ? 'interpolated' : s.approx ? 'name_match' : 'exact';
      precision[s.locationPrecision]++;
    }
  }
}
// road routes through the via places and around skipped stretches (data/via-routes.json, `npm run fetch:via-routes`), so the map line passes them.
// After every step that moves a stop (same-spot / split-stop inheritance, overrides): a stored skip route is valid only for the final end positions.
const viaRoutesFile = path.join(ROOT, 'data', 'via-routes.json');
const viaRouted = existsSync(viaRoutesFile) ? attachViaRoutes(data.lines, JSON.parse(await readFile(viaRoutesFile, 'utf8'))) : 0;
console.log('via stretches routed through their places:', viaRouted);
console.log('OSRM routes attached to directions without a shape:', JSON.stringify(routed));
console.log('"Via X" notes resolved to a place:', viaPlaces, data.lines.flatMap((l) => Object.entries(l.via ?? {}).map(([c, v]) => `${l.number}:${c}=${v.map((x) => x.name).join('+')}`)).join(' '));
console.log('texts cleaned (entities, capitals):', cleaned);
console.log('reclassified urbano -> interurbano:', reclassified.length ? reclassified.join('; ') : 'none');
console.log('stop coordinates matched by name:', coords.filled, '(still without coordinates:', coords.missing + ')');
console.log('stop coordinates interpolated along the route:', interpolated);
console.log('OpenStreetMap', osm.fetched, '- stops placed by name:', JSON.stringify(osmStats));
console.log('position precision:', JSON.stringify(precision));
console.log('manual overrides (data/stop-overrides.json) applied to stops:', overridden);
console.log('GTFS', gtfs.feedVersion, '- stops by code:', JSON.stringify(gtfsStats));
console.log('municipality of stops:', JSON.stringify(assignMunicipalities(data.lines, gtfs, areas)));
await cp(path.join(ROOT, 'data', 'shapes'), path.join(OUT, 'data', 'shapes'), { recursive: true });
// places for the planner's autocomplete (towns, beaches, peaks, viewpoints, harbours, malls ...)
const poiFile = path.join(ROOT, 'data', 'osm', 'pois.json');
const osmPois = existsSync(poiFile) ? JSON.parse(await readFile(poiFile, 'utf8')).places : [];
const curatedPois = JSON.parse(await readFile(path.join(ROOT, 'data', 'pois-curated.json'), 'utf8')).places;
const pois = buildPois(osmPois, osmPlaces, curatedPois);
await writeFile(path.join(OUT, 'data', 'pois.json'), JSON.stringify({ places: pois }));
console.log('places for the autocomplete:', pois.length, '(OSM', osmPois.length + ', curated', curatedPois.length + ')');
// the whole network on one map: simplified line geometries, one per line
const overview = await buildOverview(data.lines, path.join(OUT, 'data', 'shapes'));
await writeFile(path.join(OUT, 'data', 'overview.json'), JSON.stringify(overview));
console.log('overview map:', overview.lines.length, 'lines,', overview.lines.reduce((n, l) => n + l.p.reduce((m, s) => m + s.length, 0), 0), 'points');
// the drawn route must leave from / arrive at the pins of the first and last stop
const snapped = await snapShapeEnds(data.lines, path.join(OUT, 'data', 'shapes'));
console.log('route lines joined to the end stops:', snapped.joined, '(gap over', snapped.maxGapM, 'm left alone:', snapped.skipped.length + ')');

// The client loads the big, rarely needed parts on demand, so schedules.json stays small:
// - public/data/via/<lineId>.json = line.viaRoutes (detour geometry, opened with the line's detail; precached by the service worker),
// - dir.shapeRev = content hash of the (snapped) route file: the client's cache key of a route, so a cached route is dropped only when its geometry changed.
const viaDir = path.join(OUT, 'data', 'via');
await rm(viaDir, { recursive: true, force: true });
await mkdir(viaDir, { recursive: true });
let viaFiles = 0;
for (const l of data.lines) {
  if (!l.viaRoutes) continue;
  await writeFile(path.join(viaDir, `${l.id}.json`), JSON.stringify(l.viaRoutes));
  l.hasViaRoutes = true;
  delete l.viaRoutes;
  viaFiles++;
}
const shapeRev = new Map();
for (const l of data.lines) {
  for (const d of l.directions) {
    if (d.shapeId === null || d.shapeId === undefined) continue;
    if (!shapeRev.has(d.shapeId)) shapeRev.set(d.shapeId, createHash('sha1').update(await readFile(path.join(OUT, 'data', 'shapes', `${d.shapeId}.json`))).digest('hex').slice(0, 8));
    d.shapeRev = shapeRev.get(d.shapeId);
  }
}
const shapesPack = await buildShapesPack(shapeRev, path.join(OUT, 'data'));
console.log('offline route pack (shapes-all.json):', shapesPack.count, 'routes,', shapesPack.raw, 'bytes,', shapesPack.bytes, 'gzipped');
await writeFile(path.join(OUT, 'data', 'schedules.json'), JSON.stringify(data));
console.log('schedules.json:', (await stat(path.join(OUT, 'data', 'schedules.json'))).size, 'bytes; via-route files:', viaFiles, '; route revisions:', shapeRev.size);
console.log('estimated directions:', estimated, rejected.length ? `(rejected: ${rejected.join('; ')})` : '');
console.log('public/ updated:', data.lines.length, 'lines,', (await readdir(path.join(OUT, 'data', 'shapes'))).length, 'shapes,', local, 'local pdfs');
// stops without (or with only estimated) coordinates -> data/missing-stops.json
await import('./audit-stops.mjs');
(await import('./audit-split-stops.mjs')).printSplitStops();
