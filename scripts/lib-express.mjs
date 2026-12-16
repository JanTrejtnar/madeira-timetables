// data/express-rules.json: departures noted as express call only at the two ends of their direction and at the stops the rule keeps (see Direction.express)
import { norm } from '../shared/geo.mjs';

/** Sets `Direction.express` from the rules; a rule that names a stop the direction does not have stops the build. Returns the number of directions marked. */
export function applyExpressRules(lines, rules) {
  let n = 0;
  for (const [id, rule] of Object.entries(rules)) {
    const line = lines.find((l) => String(l.id) === id);
    if (!line) throw new Error(`express rule: no line ${id}`);
    for (const [di, cfg] of Object.entries(rule.dirs ?? {})) {
      const d = line.directions[Number(di)];
      if (!d) throw new Error(`express rule: line ${id} has no direction ${di}`);
      const at = (name) => {
        const i = d.stops.findIndex((s) => norm(s.name) === norm(name));
        if (i < 0) throw new Error(`express rule: line ${id} direction ${di} has no stop "${name}"`);
        return i;
      };
      d.express = { notes: rule.notes, ...(cfg.from ? { fromIdx: at(cfg.from) } : {}), ...(cfg.to ? { toIdx: at(cfg.to) } : {}), ...(cfg.minutes ? { minutes: cfg.minutes } : {}) };
      n++;
    }
  }
  return n;
}
