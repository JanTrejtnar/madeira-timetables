// Lines that the SIGA journey planner knows but SIGA publishes no PDF timetable for (mostly school runs of Rodoeste): built from the planner dump
// (data/sources/siga/siga-otp-dump.json). Every pattern is a direction of its own with the planner's full stop list, every trip carries the time
// at every stop. The day comes from the trip id (`op2_222_A_1_0800_0829_0_UE`): UE = weekdays in school term, UNE = weekdays outside it, S, D (`day` v záznamu linky, když id dne nemá: CAM 605).
// Lines are listed in PLANNER_LINES; `npm run add:planner-lines` merges them into data/schedules.json (parse.mjs does the same after the PDF parsers).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const PLANNER_LINES = {
  222: { name: 'Ribeira Brava – Tabúa – Candelária', municipality: 'Ribeira Brava' },
  229: { name: 'Ribeira Brava – Terreiros / Jardim (Campanário)', municipality: 'Ribeira Brava' },
  230: { name: 'Campanário – Fontainhas / Cruz da Caldeira', municipality: 'Ribeira Brava' },
  231: { name: 'Campanário – Pedregal / Espigão / São Paulo', municipality: 'Ribeira Brava' },
  233: { name: 'Ribeira Brava – Pico – Tabúa (circuito)', municipality: 'Ribeira Brava' },
  249: { name: 'Ponta do Sol – Madalena do Mar', municipality: 'Ponta do Sol' },
  243: { name: 'Ponta do Pargo – Escola Calheta (Prazeres)', municipality: 'Calheta' },
  560: { name: 'Funchal (Teleférico) – Café Jardim / Reis Magos (Cristo Rei)', municipality: 'Santa Cruz' }, // CAM (Garajau, Caniço); dia ze služby OTP
  605: { name: 'Camacha – Santo da Serra (escola)', municipality: 'Santa Cruz', day: 'weekday_school' }, // CAM; id spoje bez dne, služba OTP „DU (PE)“ = všední dny ve škole
  247: { name: 'Ponta do Sol – Carvalhal / Salões / Lombo de São João', municipality: 'Ponta do Sol' },
  251: { name: 'Porto Moniz – Seixal', municipality: 'Porto Moniz' },
  252: { name: 'Porto Moniz – Achadas da Cruz', municipality: 'Porto Moniz' },
  264: { name: 'Calheta – Arco da Calheta / Lombos / Loreto', municipality: 'Calheta' },
  265: { name: 'São Vicente – Terra Chã – Ginjas / Lameiros', municipality: 'São Vicente' },
  266: { name: 'São Vicente – Arco de São Jorge / Falca', municipality: 'São Vicente' },
  256: { name: 'Quinta Grande – Carmo', municipality: 'Câmara de Lobos' },
  257: { name: 'Carmo – Caldeira – Francelheira', municipality: 'Câmara de Lobos' },
};
// Planner services that SIGA numbers as part of a published line (renumbering notice): no line of their own, the directions are appended to that line
// (`Direction.number` = the planner number, `plannerNumber` marks them so that the merge is repeatable). 286 São Paulo – Espigão is in the cell of old line 127.
export const PLANNER_INTO = {
  286: { lineId: '2015', name: 'São Paulo – Espigão', municipality: 'Ribeira Brava' },
  // 701 Machico – Funchal: the planner runs the former "Via Rápida" express (Estação Machico ⇄ Penteada, 11–16 stops) as patterns of route 701; `codes` limits the merge to those patterns
  701: { lineId: '4001', name: 'Machico', municipality: 'Machico', codes: /701(EI|EV|FI|FV|GV)(:|$)/ },
  // Lines whose PDF prints only a few trips: the planner trips that the PDF does not print (same day, first-stop time within `tol` minutes of a printed one) are added as directions
  // marked "SIGA planner"; what the PDF prints stays as it is (`dedupe`)
  221: { lineId: '2005', name: 'Furna', municipality: 'Ribeira Brava', dedupe: true, tol: 10, keep: ['19:20', '19:40'] }, // planner times of the Furna trips are 5-10 min before the printed ones (another timing point); the Fonte Cruzada school trips are real extras
  258: { lineId: '2023', name: 'Torre – Covão', municipality: 'Câmara de Lobos', dedupe: true, tol: 5 },
  260: { lineId: '2025', name: 'Estreito – Castelejo', municipality: 'Câmara de Lobos', dedupe: true },
  261: { lineId: '2026', name: 'Estreito – Jardim da Serra', municipality: 'Câmara de Lobos', dedupe: true },
  262: { lineId: '2027', name: 'Estreito – Corrida', municipality: 'Câmara de Lobos', dedupe: true },
  527: { lineId: '4016', name: 'Moinhos – Remédios', municipality: 'Santa Cruz', dedupe: true, tol: 12 },
  // Santana lines 56 / 103 / 138 (CAM): every printed trip has its own planner pattern (the "Via X" notes are different roads), so the planner trips REPLACE the printed ones
  801: { lineId: '5000', name: 'Santana', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  802: { lineId: '5000', name: 'Santana', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  803: { lineId: '5000', name: 'Santana', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  804: { lineId: '5000', name: 'Santana', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  850: { lineId: '5004', name: 'Santana – Funchal', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  860: { lineId: '5004', name: 'Santana – Funchal', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  875: { lineId: '5011', name: 'Arco de São Jorge – Funchal', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  885: { lineId: '5011', name: 'Arco de São Jorge – Funchal', municipality: 'Santana', replace: true, group: ['5000', '5004', '5011'], tol: 3 },
  263: { lineId: '2028', name: 'Escola da Calheta – Paúl do Mar', municipality: 'Calheta', dedupe: true, tol: 5 },
  702: { lineId: '4007', name: 'Baía d\'Abra', municipality: 'Machico', dedupe: true, tol: 5 },
  703: { lineId: '4008', name: 'Ribeira Seca', municipality: 'Machico', dedupe: true, tol: 5 },
  704: { lineId: '4011', name: 'Maroços', municipality: 'Machico', dedupe: true, tol: 5 },
  825: { lineId: '4005', name: 'Porto da Cruz – Faial', municipality: 'Machico', dedupe: true, tol: 5 },
  785: { lineId: '4017', name: 'Porto da Cruz', municipality: 'Porto da Cruz', dedupe: true, tol: 5 },
  220: { lineId: '2011', name: 'Ribeira Brava – Serra de Água', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  253: { lineId: '2022', name: 'Funchal – Fontainhas', municipality: 'Câmara de Lobos', dedupe: true, tol: 5 },
  254: { lineId: '2022', name: 'Funchal – Fontainhas', municipality: 'Câmara de Lobos', dedupe: true, tol: 5 },
  255: { lineId: '2022', name: 'Funchal – Fontainhas', municipality: 'Câmara de Lobos', dedupe: true, tol: 5 },
  202: { lineId: '2001', name: 'Funchal – Castelejo', municipality: 'Câmara de Lobos', dedupe: true, tol: 5 },
  203: { lineId: '2001', name: 'Funchal – Castelejo', municipality: 'Câmara de Lobos', dedupe: true, tol: 5 },
  226: { lineId: '2015', name: 'São Paulo – Espigão', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  227: { lineId: '2015', name: 'São Paulo – Espigão', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  232: { lineId: '2015', name: 'São Paulo – Espigão', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  300: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  301: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  304: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  305: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  306: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  307: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  310: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  311: { lineId: '2004', name: 'Arco de São Jorge', municipality: 'São Vicente', dedupe: true, tol: 5 },
  200: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  207: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  209: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  267: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  277: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  283: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
  287: { lineId: '2006', name: 'Funchal – Ribeira Brava', municipality: 'Ribeira Brava', dedupe: true, tol: 5 },
};
// CAM trips carry no day in the id; their OTP service does ("DU (PE)" school-term weekdays, "DU (PNE)" weekdays out of term)
const SERVICE_DAY = { 'DU (PE)': 'weekday_school', 'DU (PNE)': 'weekday_holiday', Sabado: 'saturday', 'Dom. e Fer.': 'sunday' };
const serviceDay = (id) => SERVICE_DAY[String(id ?? '').replace(/^1:op\d+_/, '').replace(/\s*\/.*$/, '').trim()];
const DAY = { UE: 'weekday_school', UNE: 'weekday_holiday', S: 'saturday', D: 'sunday' };
const clean = (n) => String(n).replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim();
const place = (n) => (/^Estacao R Brava$/i.test(n) ? 'Ribeira Brava' : n);
const hhmm = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`;
const sk = (t) => +t.slice(0, 2) * 60 + +t.slice(3);

/** the planner lines as `Line` objects of data/schedules.json (family "planner"); `numbers` limits them */
export function plannerLines(root, numbers = Object.keys(PLANNER_LINES), table = PLANNER_LINES) {
  const file = path.join(root, 'data', 'sources', 'siga', 'siga-otp-dump.json');
  if (!existsSync(file)) return [];
  const routes = JSON.parse(readFileSync(file, 'utf8')).routes;
  return numbers.map((number) => {
    const meta = table[number];
    const dirs = new Map();
    for (const r of routes.filter((x) => x.shortName === number)) {
      for (const p of r.patterns ?? []) {
        if (!p.trips?.length || p.stops.length < 2) continue;
        if (meta.codes && !meta.codes.test(p.code)) continue;
        const key = p.stops.map((s) => s.code).join(',');
        const [head, via] = String(p.headsign ?? '').split('|').map((x) => x.trim());
        const d = dirs.get(key) ?? {
          variant: via || null,
          from: place(clean(p.stops[0].name)),
          to: head || place(clean(p.stops.at(-1).name)),
          longName: r.longName,
          shapeId: null,
          stopSource: 'siga-planner',
          stops: p.stops.map((s) => ({ code: String(s.code), name: clean(s.name), lat: +s.lat, lon: +s.lon, locationPrecision: 'exact' })),
          departures: {},
          trips: [],
          rows: new Map(),
        };
        dirs.set(key, d);
        for (const t of p.trips) {
          const day = DAY[t.gtfsId.match(/_(UE|UNE|S|D)$/)?.[1]] ?? serviceDay(t.serviceId) ?? meta.day;
          if (!day || t.stoptimes.length !== p.stops.length) continue;
          const times = t.stoptimes.map((x) => hhmm(x.scheduledDeparture));
          const k = times.join(' ');
          const row = d.rows.get(k) ?? { days: [], times };
          if (!row.days.includes(day)) row.days.push(day);
          d.rows.set(k, row);
        }
      }
    }
    const directions = [...dirs.values()].filter((d) => d.rows.size).map((d) => {
      d.trips = [...d.rows.values()].sort((a, b) => sk(a.times[0]) - sk(b.times[0]));
      for (const t of d.trips) for (const day of t.days) (d.departures[day] ??= []).push({ t: t.times[0] });
      for (const l of Object.values(d.departures)) l.sort((a, b) => sk(a.t) - sk(b.t));
      return d;
    });
    // two patterns between the same ends need a distinguishing label: the planner's "via ..." text, else the route name
    const seen = new Map();
    for (const d of directions) {
      const k = `${d.from}|${d.to}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const used = new Map();
    for (const d of directions) {
      const k = `${d.from}|${d.to}`;
      if (seen.get(k) > 1) {
        d.variant ??= d.longName;
        const v = `${k}|${d.variant}`;
        used.set(v, (used.get(v) ?? 0) + 1);
        if (used.get(v) > 1) d.variant = `${d.variant} (${used.get(v)})`;
      }
      delete d.longName;
      delete d.rows;
    }
    return {
      id: 9000 + +number,
      number,
      newNumber: null,
      oldNumber: number,
      name: meta.name,
      route: meta.name,
      municipality: meta.municipality,
      type: 'interurbano',
      pdfUrl: '',
      jpgUrl: null,
      family: 'planner',
      hasParsedSchedule: directions.length > 0,
      notes: {},
      directions,
      warnings: ['timetable from the SIGA journey planner (no PDF published)'],
      manualSource: 'SIGA journey planner (OTP), no published PDF timetable',
    };
  });
}

/** appends the directions of PLANNER_INTO services to their published lines (repeatable); returns the number of directions added */
export function mergePlannerInto(lines, root) {
  let n = 0;
  for (const [number, meta] of Object.entries(PLANNER_INTO)) {
    const target = lines.find((l) => String(l.id) === meta.lineId);
    if (!target) continue;
    // earlier merge of this number: its notes / numbers survive a repeat (printed trips that it replaced are gone from the line)
    const prev = new Map();
    for (const l of lines) for (const d of l.directions) if (d.plannerNumber === number) for (const t of d.trips ?? []) for (const day of t.days) prev.set(`${day}|${t.times[0]}`, t);
    target.directions = target.directions.filter((d) => d.plannerNumber !== number);
    const [built] = plannerLines(root, [number], PLANNER_INTO);
    // trips the PDF already prints (same day, first-stop time within meta.tol minutes) are not added again
    const min = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    const printed = {};
    if (meta.dedupe) for (const d of target.directions) for (const [day, list] of Object.entries(d.departures ?? {})) for (const x of list) (printed[day] ??= []).push(min(x.t));
    const covered = (day, t) => !meta.keep?.includes(t) && (day.startsWith('weekday_') ? [day, 'weekday'] : [day]).some((k) => printed[k]?.some((m) => { const x = Math.abs(m - min(t)) % 1440; return Math.min(x, 1440 - x) <= (meta.tol ?? 0); }));
    const pool = meta.replace ? (meta.group ?? [meta.lineId]).flatMap((id) => lines.find((l) => String(l.id) === id)?.directions.filter((x) => !x.plannerNumber) ?? []) : [];
    for (const d of built?.directions ?? []) {
      if (meta.replace) { replaceTrips(d, pool, meta.tol ?? 2, prev); if (!d.trips.length) continue; }
      if (meta.dedupe) {
        d.trips = d.trips.map((t) => ({ ...t, days: t.days.filter((day) => !covered(day, t.times[0])) })).filter((t) => t.days.length);
        d.departures = {};
        for (const t of d.trips) for (const day of t.days) (d.departures[day] ??= []).push({ t: t.times[0] });
        for (const l of Object.values(d.departures)) l.sort((a, b) => min(a.t) - min(b.t));
        if (!d.trips.length) continue;
        d.variant = d.variant ? `${d.variant} (SIGA planner)` : 'SIGA planner';
      }
      target.directions.push({ ...d, variant: number === '286' && d.variant === 'Ribeira Brava' ? null : d.variant, number, plannerNumber: number });
      n++;
    }
  }
  for (const meta of Object.values(PLANNER_INTO)) if (meta.replace) for (const id of meta.group ?? [meta.lineId]) {
    const l = lines.find((x) => String(x.id) === id);
    if (l) l.directions = l.directions.filter((d) => d.plannerNumber || Object.keys(d.departures ?? {}).length || d.trips?.length);
  }
  return n;
}

// Santana lines of the CAM renumbering: SIGA prints old lines 56 / 103 / 138 in three PDFs, but the traveller sees 801–804, 850 / 860, 875 / 885 (Google Maps,
// the bus). `splitSantana` turns each old line into one line per new number (id 9000 + number, `Line.number` = the new number, `oldNumber` = "formerly"),
// every one with the PDF link of the original; a printed direction that the planner does not replace goes to the number it is printed under (`leftover`).
// Repeatable: when the old line is gone (schedules.json already split) nothing happens, and the split lines keep the family of the original (not `planner`).
export const SPLIT_LINES = {
  5000: { old: '56', numbers: { 801: 'Funchal – Santana', 802: 'Porto da Cruz – Achada do Cedro Gordo', 803: 'Santana (escola) – Faial / Achada do Cedro Gordo', 804: 'Santana – Arco de São Jorge / Ilha' }, oldOf: { 802: '133' }, leftover: { 'Arco de S. Jorge>Funchal': '885', 'Lº Galego>Santana': '801', 'Santana>Lº Galego': '801' } },
  5004: { old: '103', numbers: { 850: 'Funchal – Santana – Arco de São Jorge', 860: 'Arco de São Jorge – Santana – Funchal' }, leftover: { 'Funchal>Arco de S. Jorge': '850' } },
  5011: { old: '138', numbers: { 875: 'Funchal – Arco de São Jorge (Cabanas)', 885: 'Arco de São Jorge (Cabanas) – Funchal' }, leftover: {} },
  // 127 Boa Morte: the notice gives 226 / 227 / 232 / 286 for one cell of the old sheet and not which printed direction is which; by the place names
  // (`rules`: first match wins, tested on "from>to|variant"): Lugar da Serra / São Paulo = 226, Boa Morte / São João = 227, Moreno = 232
  2015: { old: '127', keepOld: true, numbers: { 226: 'Ribeira Brava – Lugar da Serra / São Paulo', 227: 'Ribeira Brava – Boa Morte / São João', 232: 'Ribeira Brava – Moreno', 286: 'Espigão – São Paulo' }, leftover: {}, rules: [[/Lugar da Serra|São Paulo/, '226'], [/^Moreno>|>Moreno/, '232'], [/Boa Morte|São João/, '227']] },
};

/** splits the old Santana lines in `lines` in place (see SPLIT_LINES); returns the number of lines created */
export function splitSantana(lines) {
  // a printed direction goes to another old line's number when that is where it belongs (885 Arco > Funchal is printed in the sheet of 56)
  const home = (d, spec) => d.plannerNumber ?? spec.leftover[`${d.from}>${d.to}`] ?? spec.rules?.find(([re]) => re.test(`${d.from}>${d.to}|${d.variant ?? ''}`))?.[1];
  const pool = new Map(); // number -> directions
  const specOf = new Map();
  for (const [id, spec] of Object.entries(SPLIT_LINES)) for (const n of Object.keys(spec.numbers)) specOf.set(n, id);
  for (const [id, spec] of Object.entries(SPLIT_LINES)) {
    const src = lines.find((l) => String(l.id) === id);
    if (!src) continue;
    for (const d of src.directions) {
      const n = home(d, spec);
      if (!n) throw new Error(`splitSantana: direction ${d.from} > ${d.to} of line ${id} has no new number`);
      // a printed direction that the planner does not replace keeps its printed stops (the planner pattern of the new number is another route)
      (pool.get(n) ?? pool.set(n, []).get(n)).push({ ...d, number: n, ...(d.plannerNumber ? {} : { keepPrintedStops: true }) });
    }
  }
  let made = 0;
  for (const [id, spec] of Object.entries(SPLIT_LINES)) {
    const at = lines.findIndex((l) => String(l.id) === id);
    if (at < 0) continue;
    const src = lines[at];
    const created = Object.entries(spec.numbers).filter(([n]) => pool.get(n)?.length).map(([n, name]) => ({
      ...src, id: 9000 + Number(n), number: n, newNumber: null, oldNumber: spec.oldOf?.[n] ?? spec.old, name, route: name, newNumbers: undefined, splitFrom: spec.old, directions: pool.get(n),
    }));
    lines.splice(at, 1, ...created);
    made += created.length;
  }
  return made;
}

const TELE = /telef/i;
const PDF_DAY = { weekday: ['weekday_school', 'weekday_holiday'] };
const dayKeys = (day) => PDF_DAY[day] ?? [day];
const firstT = (t) => t.times.find(Boolean);
const lastT = (t) => [...t.times].reverse().find(Boolean);
/**
 * A planner direction takes over the printed trips it runs: an outbound pattern (starts at the Teleférico terminal) matches a printed trip by its departure
 * time, an inbound one (ends there) by its arrival time, on the same day (a printed "weekday" covers school days and holidays). The matched printed
 * trip is removed from its direction (its notes and number go to the planner trip), the days the planner does not run stay printed.
 */
function replaceTrips(d, pool, tol, prev) {
  const out = TELE.test(d.stops[0].name);
  const inn = TELE.test(d.stops.at(-1).name);
  const notes = [];
  for (const t of d.trips) {
    const keep = [];
    let hit = null;
    for (const day of t.days) {
      const covered = pool.some((pd) => (pd.trips ?? []).some((pt) => {
        if (out ? !/^Funchal/.test(pd.from) : inn ? !/^Funchal/.test(pd.to) : /^Funchal/.test(pd.from) || /^Funchal/.test(pd.to)) return false;
        const left = pt.days.flatMap(dayKeys);
        if (!left.includes(day) || pt.__done?.includes(day)) return false;
        // the first printed time equals the pattern's first stop; an inbound trip may also start at another printed point, then the arrival in Funchal decides
        const same = (x, y) => x && y && Math.abs(sk(x) - sk(y)) <= tol;
        if (!same(firstT(pt), t.times[0]) && !(inn && same(lastT(pt), t.times.at(-1)))) return false;
        hit ??= pt;
        (pt.__done ??= []).push(day);
        return true;
      }));
      if (!covered) keep.push(day);
    }
    const old = prev.get(`${t.days[0]}|${t.times[0]}`);
    const src = hit ?? old;
    if (src) { t.notes = src.notes ?? []; t.number = src.number; notes.push(...(src.notes ?? [])); }
    t.__matched = !!hit || !!old;
  }
  // printed trips: drop the covered days
  for (const pd of pool) {
    pd.trips = (pd.trips ?? []).map((pt) => {
      if (!pt.__done) return pt;
      const rest = pt.days.flatMap(dayKeys).filter((x) => !pt.__done.includes(x));
      delete pt.__done;
      const days = [...new Set(rest)];
      const merged = days.includes('weekday_school') && days.includes('weekday_holiday') ? ['weekday', ...days.filter((x) => !x.startsWith('weekday_'))] : days;
      return { ...pt, days: merged };
    }).filter((pt) => pt.days.length);
    const keepDep = {};
    for (const pt of pd.trips) for (const day of pt.days) (keepDep[day] ??= new Set()).add(firstT(pt));
    for (const [day, list] of Object.entries(pd.departures ?? {})) {
      pd.departures[day] = list.filter((x) => keepDep[day]?.has(x.t));
      if (!pd.departures[day].length) delete pd.departures[day];
    }
  }
  const text = [...new Set(notes)].filter((x) => /^(Via|Até)/.test(x));
  if (text.length === 1) d.variant = text[0];
  if (!d.trips.some((t) => t.__matched)) d.variant = d.variant ? `${d.variant} (SIGA planner)` : 'SIGA planner';
  for (const t of d.trips) delete t.__matched;
}
