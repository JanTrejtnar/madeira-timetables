// End-to-end test of the route map: generated road line (139), map -> list click sync, "Via" place of a trip (208).
// Needs the dev server (npx vite --port 5173).   Usage: node scripts/e2e-map.mjs [baseUrl]
import puppeteer from 'puppeteer-core';
import { freezeClock, waitForServer } from './lib-e2e-clock.mjs';

const base = process.argv[2] ?? `http://localhost:${process.env.E2E_PORT ?? process.env.PORT ?? 5173}/`;
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
await waitForServer();
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--lang=cs-CZ'] });
freezeClock(browser);
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const data = await (await fetch(`${base}data/schedules.json`)).json();
const line = (n) => data.lines.find((l) => l.number === n);

for (const [label, vp] of [['phone', { width: 390, height: 844, isMobile: true, hasTouch: true }], ['desktop', { width: 1400, height: 900 }]]) {
  console.log('---', label);
  const page = await browser.newPage();
  await page.setViewport(vp);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/tile\.openstreetmap|cartocdn|ERR_|Failed to load resource/.test(m.text()) && errors.push(m.text()));
  const open = async (id, dir = 0) => {
    await page.goto(`${base}#/line/${id}/${dir}`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('.leaflet-container', { timeout: 8000 });
    await sleep(900);
  };
  // map pane: on desktop the big map beside the list, on a phone the inline one
  const polyline = () => page.evaluate(() => {
    const p = [...document.querySelectorAll('.leaflet-overlay-pane path')].filter((x) => +x.getAttribute('stroke-width') === 4);
    return p.length ? { n: p.length, len: p[0].getAttribute('d').length } : null;
  });
  const markers = () => page.$$('.leaflet-overlay-pane path.leaflet-interactive');

  // 1) line 139: a continuous road line is drawn although SIGA has no geometry
  const l139 = line('139');
  await open(l139.id);
  const pl = await polyline();
  check('139: route polyline drawn on the map', !!pl && pl.len > 300, JSON.stringify(pl));

  // 2) map -> list: clicking a stop marker opens that stop in the list and scrolls to it
  const ms = await markers();
  check('139: stop markers on the map', ms.length > 10, String(ms.length));
  const target = Math.floor(ms.length / 2);
  // the marker's centre may lie outside the viewport on a phone: scroll it into view first
  await ms[target].evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await sleep(300);
  const box = await ms[target].boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(1200);
  const info = await page.evaluate(() => {
    const open = document.querySelector('[data-testid="stop-details"]');
    if (!open) return null;
    const li = open.closest('li');
    const r = li.getBoundingClientRect();
    return { name: li.querySelector('button')?.innerText.split('\n')[0], top: r.top, bottom: r.bottom, vh: innerHeight, active: li.querySelector('button[aria-pressed="true"]') !== null };
  });
  check('139: marker click expands the stop in the list', !!info, JSON.stringify(info));
  check('139: the list is scrolled so the stop is in the viewport', !!info && info.top >= 0 && info.bottom <= info.vh + 4, info ? `${Math.round(info.top)}..${Math.round(info.bottom)} of ${info.vh}` : '');
  check('139: the clicked stop is highlighted', !!info?.active);

  // 3) 208: the stops come from the SIGA planner pattern (no "Via Aeroporto" row is inserted for a single trip any more)
  const l208 = line('208');
  const di = l208.directions.findIndex((d) => d.stops[0].name === 'Funchal' && d.stops.length > 40);
  check('208: a Funchal direction with the full planner stop list exists', di >= 0 && l208.directions[di].stopsFrom === 'siga-planner', `${di}`);
  await open(l208.id, di);
  await sleep(500);
  const rows = await page.evaluate(() => [...document.querySelectorAll('ol li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()));
  check('208: the stop list shows the planner stops (those the trips of the day call at)', rows.length >= 40, `${rows.length} rows vs ${l208.directions[di].stops.length}`);
  check('208: no inserted "Letiště / Via" row', !rows.some((x) => x.startsWith('Letiště')), rows.slice(0, 3).join(' | '));
  const marks = await page.evaluate(() => document.querySelectorAll('.leaflet-overlay-pane path.leaflet-interactive').length);
  check('208: stops are drawn as markers on the map', marks >= 30, `${marks} markers`);
  // Via Rápida is only a note: 139 never gets a fictitious stop
  await open(l139.id);
  const t139 = await page.evaluate(() => [...document.querySelectorAll('ol li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()));
  check('139 (note VR = Via Rápida): no inserted stop', t139.length === l139.directions[0].stops.length, `${t139.length} vs ${l139.directions[0].stops.length}`);
  await page.close();
}
check('no console errors', errors.length === 0, errors.slice(0, 3).join(' || '));
await browser.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
