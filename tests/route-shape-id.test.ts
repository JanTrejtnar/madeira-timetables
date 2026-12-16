import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module
import { routeShapeId } from '../scripts/lib-routes.mjs';

describe('routeShapeId', () => {
  it('never gives two directions the same id (a line with 10+ directions must not run into the next line)', () => {
    const seen = new Map<number, string>();
    for (const line of [2015, 2016, 9247, 9248, 9264, 9265])
      for (let d = 0; d < 14; d++) {
        const id = routeShapeId(line, d) as number;
        expect(seen.get(id), `${line}#${d} = ${seen.get(id)}`).toBeUndefined();
        seen.set(id, `${line}#${d}`);
      }
  });
});
