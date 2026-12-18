import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs build script
import { applyLineNumberOverrides, lineNumberProblems } from '../scripts/lib-line-numbers.mjs';
import { buildIndex, searchLines } from '../src/lib/search';
import { formerNumber, lineNumberLabel } from '../src/lib/lineNumber';
import { dirLabel } from '../src/components/common';
import type { Line } from '../src/types';

const read = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const overrides = read('line-number-overrides.json').lines as Record<string, { newNumbers: string[]; oldNumbers?: string[]; directions?: { from?: string; to?: string; number: string }[] }>;

const dir = (from: string, to: string) => ({ variant: null, from, to, shapeId: null, stopSource: 'pdf', stops: [], departures: {} });
const line = (id: number, number: string, dirs = [dir('Funchal', 'Porto Moniz'), dir('Porto Moniz', 'Funchal')]) => ({ id, number, newNumber: null, oldNumber: number, name: `L${number}`, route: '', municipality: null, type: 'interurbano', directions: dirs }) as unknown as Line;

describe('line-number-overrides.json on synthetic lines', () => {
  it('writes the new numbers and gives each direction its own, the technical number stays', () => {
    const lines = [line(1, '80')];
    const o = { '1': { newNumbers: ['380', '381'], directions: [{ from: 'Funchal', to: 'Porto Moniz', number: '380' }, { from: 'Porto Moniz', to: 'Funchal', number: '381' }] } };
    expect(applyLineNumberOverrides(lines, o)).toBe(1);
    expect(lines[0]).toMatchObject({ number: '80', newNumbers: ['380', '381'] });
    expect(lines[0]!.directions.map((d) => d.number)).toEqual(['380', '381']);
  });
  it('names every problem: unknown id, a direction that is not there, a number of another line, a number outside the list', () => {
    const lines = [line(1, '80'), line(2, '380')];
    const p = lineNumberProblems(lines, {
      '9': { newNumbers: ['390'] },
      '1': { newNumbers: ['380', 'x1'], directions: [{ from: 'Calheta', number: '380' }, { from: 'Funchal', number: '555' }] },
    });
    expect(p.join('\n')).toMatch(/9: no line with this id/);
    expect(p.join('\n')).toMatch(/"380" is already the number of line 2/);
    expect(p.join('\n')).toMatch(/"x1" is not a line number/);
    expect(p.join('\n')).toMatch(/matches no direction/);
    expect(p.join('\n')).toMatch(/"555" is not in newNumbers/);
    expect(() => applyLineNumberOverrides(lines, { '9': { newNumbers: ['390'] } })).toThrow(/no line with this id/);
  });
  it('two old lines may share a new number (the renumbering merges them), but not take one SIGA already gave to a line', () => {
    expect(lineNumberProblems([line(1, '80'), line(2, '81')], { '1': { newNumbers: ['850'] }, '2': { newNumbers: ['850'] } })).toEqual([]);
    expect(lineNumberProblems([line(1, '80'), line(2, '81')], { '1': { newNumbers: ['81'] } }).join()).toMatch(/already the number of line 2 in SIGA's index/);
  });
});

// the CAM Santana lines 56 / 103 / 138 (ids 5000 / 5004 / 5011) are split into one line per new number (scripts/lib-planner-lines.mjs SPLIT_LINES)
const SPLIT_IDS = [5000, 5004, 5011, 2015];

describe('the real overrides', () => {
  const data = read('schedules.json').lines as Line[];
  const applied = structuredClone(data);
  it('fit the parsed data (build:data would stop otherwise)', () => {
    expect(lineNumberProblems(data, overrides)).toEqual([]);
    expect(applyLineNumberOverrides(applied, overrides)).toBe(Object.keys(overrides).length);
  });
  it('line 80 is found as 380 and 381, line 139 as 340 and 341, and still as the old number', () => {
    const ix = buildIndex(applied);
    for (const [q, id] of [['380', 2009], ['381', 2009], ['80', 2009], ['340', 2017], ['341', 2017], ['139', 2017]] as const) expect(searchLines(ix, q)[0]?.id, q).toBe(id);
  });
  it('every line without a number in SIGA\'s index has its new numbers (the 26 of the notice of 2026-03-09)', () => {
    const missing = (read('lines.json') as { id: number; number: string; oldNumber: string }[]).filter((l) => !l.number && !overrides[String(l.id)] && !SPLIT_IDS.includes(l.id));
    expect(missing.map((l) => `${l.id} (${l.oldNumber})`)).toEqual([]);
  });
  it('the numbers are found: CAM Santana 801 - 885 (one line each, found by the old 56 / 103 / 138 too), 139 by 350-353, and a few of the others', () => {
    const ix = buildIndex(applied);
    const first = (q: string) => searchLines(ix, q)[0]?.id;
    for (const q of ['801', '802', '803', '804', '850', '860', '875', '885']) expect(first(q), q).toBe(9000 + +q);
    for (const [old, news] of [['56', ['801', '803', '804']], ['103', ['850', '860']], ['138', ['875', '885']]] as const) {
      const ids = searchLines(ix, old).map((r) => r.id);
      for (const n of news) expect(ids, `${old} -> ${n}`).toContain(9000 + +n);
    }
    // the old lines are gone, the new ones say "formerly 56"
    for (const id of SPLIT_IDS) expect(applied.find((x) => x.id === id)).toBeUndefined();
    expect(formerNumber(applied.find((x) => x.id === 9801)!)).toBe('56');
    expect(formerNumber(applied.find((x) => x.id === 9802)!)).toBe('133');
    for (const q of ['350', '351', '352', '353', '340']) expect(first(q), q).toBe(2017);
    for (const [q, id] of [['320', 2003], ['244', 2002], ['202', 2001], ['300', 2004], ['290', 2010], ['372', 2012], ['390', 2018], ['324', 2019], ['750', 4000], ['826', 4003], ['827', 4019], ['504', 4006], ['328', 2007]] as const) expect(first(q), q).toBe(id);
  });
  it('the numbers fit the official notice, and the notice agrees with the numbers SIGA\'s index already has', () => {
    const notice = read('sources/siga/renumbering-2026-03-09.json').operators as Record<'rodoeste' | 'cam', { old: string; new: string[] }[]>;
    const cellsOf = (id: number, olds: string[]) => (id >= 2000 && id < 3000 ? notice.rodoeste : notice.cam).filter((c) => olds.includes(c.old)).flatMap((c) => c.new);
    const index = read('lines.json') as { id: number; number: string; oldNumber: string }[];
    const old = (id: number) => overrides[String(id)]!.oldNumbers ?? [index.find((l) => l.id === id)!.oldNumber];
    for (const [id, o] of Object.entries(overrides)) for (const n of o.newNumbers) expect(cellsOf(+id, old(+id)), `${id} ${n}`).toContain(n);
    // 43 lines already carry their new number in SIGA's index: the notice lists it under their old number
    const known = index.filter((l) => /^\d{3}$/.test(l.number) && l.id >= 2000 && /^\d+[A-Z]*$/.test(l.oldNumber) && l.number !== l.oldNumber);
    expect(known.length).toBeGreaterThan(30);
    for (const l of known) expect(cellsOf(l.id, [l.oldNumber]), `${l.id} ${l.oldNumber} -> ${l.number}`).toContain(l.number);
  });
  it('the line page names both numbers and the old one, and the directions carry theirs', () => {
    const l = applied.find((x) => x.id === 2009)!;
    expect(lineNumberLabel(l)).toBe('380 / 381');
    expect(formerNumber(l)).toBe('80');
    expect(l.directions.map((d) => dirLabel(d, l.name))).toEqual(['380 Funchal → Porto Moniz', '381 Porto Moniz → Funchal']);
  });
  it('a name is no former number: line 500 stays "Aerobus", not "formerly Aerobus"', () => {
    expect(formerNumber({ number: '500', oldNumber: 'Aerobus' } as never)).toBeNull();
    expect(formerNumber({ number: '80', newNumber: '380', oldNumber: '80' } as never)).toBe('80');
  });
  it('lines that already have a new number in SIGA\'s index are untouched', () => {
    const l = applied.find((x) => x.number === '503')!;
    expect(l.newNumbers).toBeUndefined();
    expect(lineNumberLabel(l)).toBe('503');
  });
});

describe('trip numbers in the departure grid (CAM Santana)', () => {
  const data = read('schedules.json').lines as Line[];
  it('every trip of the Santana network carries the number printed in the "Car." column', () => {
    for (const id of [9801, 9802, 9803, 9804, 9850, 9860, 9875, 9885]) {
      const l = data.find((x) => x.id === id)!;
      expect(l.number, `${id}`).toBe(String(id - 9000));
      expect(l.pdfUrl, `${id} keeps the SIGA PDF of its old line`).toMatch(/horarios_pdf/);
      for (const d of l.directions) {
        expect(d.number, `${id} ${d.from}`).toBe(l.number);
        for (const t of d.trips) expect(t.number ?? l.number, `${id} ${d.from} ${t.times.find(Boolean)}`).toMatch(/^(80[1-4]|850|860|875|885)$/);
      }
    }
    // the planner trips take the number of the trip they replace (850 07:30 is a planner trip of line 850 now)
    const l = data.find((x) => x.id === 9850)!;
    const p = l.directions.filter((x) => x.plannerNumber).flatMap((x) => x.trips).find((t) => t.times[0] === '07:30' && t.number === '850');
    expect(p).toBeTruthy();
    // a printed direction that the planner does not replace goes to the number it is printed under (885 Arco > Funchal sits in the sheet of 56)
    expect(data.find((x) => x.id === 9885)!.directions.some((d) => !d.plannerNumber && d.from === 'Arco de S. Jorge')).toBe(true);
  });
});
