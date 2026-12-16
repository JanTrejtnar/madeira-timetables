// Refreshes the SIGA planner dump (OpenTripPlanner GraphQL at sigadev): every route with its patterns, stops and trips (stop times).
// `NODE_USE_ENV_PROXY=1 node scripts/fetch-siga-dump.mjs [out.json] [--scan]`; default output data/sources/siga/siga-otp-dump.json.
// The route list comes from the previous dump (a query for all routes at once times out); --scan also tries every number 1-999 and the
// 3-digit codes of the renumbering, so routes that are new in the planner are found.
import { readFileSync, writeFileSync } from 'node:fs';
const URL_ = 'https://sigadev.imt.madeira.gov.pt/otp/otp/gtfs/v1';
const dumpFile = 'data/sources/siga/siga-otp-dump.json';
const out = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? dumpFile;
const scan = process.argv.includes('--scan');
const names = new Set(JSON.parse(readFileSync(dumpFile, 'utf8')).routes.map((r) => r.shortName));
if (scan) for (let i = 1; i < 1000; i++) names.add(String(i));
const Q = (n) => `{ routes(name:${JSON.stringify(n)}){ gtfsId shortName longName agency{name} patterns{ code headsign stops{ gtfsId code name lat lon } trips{ gtfsId serviceId stoptimes{ scheduledDeparture stop{ gtfsId code } } } } } }`;
async function one(n) {
  for (let k = 0; k < 4; k++) {
    try {
      const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: Q(n) }), signal: AbortSignal.timeout(90000) });
      const j = await r.json();
      return j.data.routes.filter((x) => x.shortName === n);
    } catch (e) { await new Promise((r) => setTimeout(r, 1500 * (k + 1))); }
  }
  return null;
}
const list = [...names]; const routes = []; const bad = []; let i = 0;
await Promise.all(Array.from({ length: 6 }, async () => { while (i < list.length) { const n = list[i++]; const r = await one(n); if (r) routes.push(...r); else bad.push(n); } }));
const seen = new Set(); const uniq = routes.filter((r) => !seen.has(r.gtfsId) && seen.add(r.gtfsId));
uniq.sort((a, b) => a.gtfsId.localeCompare(b.gtfsId, 'en', { numeric: true }));
writeFileSync(out, JSON.stringify({ source: 'sigadev.imt.madeira.gov.pt OTP GraphQL', fetched: new Date().toISOString(), routes: uniq }));
console.log('routes', uniq.length, 'numbers asked', list.length, 'failed', bad.join(',') || '-');
