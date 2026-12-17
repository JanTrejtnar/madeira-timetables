// Merges the planner lines (lib-planner-lines.mjs) into data/schedules.json; safe to repeat. Usage: node scripts/add-planner-lines.mjs (`npm run add:planner-lines`)
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plannerLines, mergePlannerInto, splitSantana } from './lib-planner-lines.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(ROOT, 'data', 'schedules.json');
const data = JSON.parse(readFileSync(file, 'utf8'));
const add = plannerLines(ROOT);
data.lines = [...data.lines.filter((l) => l.family !== 'planner'), ...add];
const into = mergePlannerInto(data.lines, ROOT);
console.log('Santana lines split:', splitSantana(data.lines));
writeFileSync(file, JSON.stringify(data));
console.log('directions added to published lines:', into);
console.log('planner lines:', add.map((l) => `${l.number} (${l.directions.length} dir, ${l.directions.reduce((n, d) => n + d.trips.length, 0)} trips)`).join(', '));
