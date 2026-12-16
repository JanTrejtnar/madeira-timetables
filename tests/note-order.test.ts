import { describe, expect, it } from 'vitest';
import { sortNoteCodes } from '../src/lib/notes';

describe('legend order', () => {
  it('letters a, b, c … come alphabetically (case ignored), longer codes keep their order after them', () => {
    expect(sortNoteCodes(['c', 'T6s', 'a', 'E', 'b', 'S96', 'd'])).toEqual(['a', 'b', 'c', 'd', 'E', 'T6s', 'S96']);
  });
  it('works on [code, text] entries as the line legend uses them', () => {
    const entries: [string, string][] = [['d', '4'], ['c', '3'], ['a', '1'], ['b', '2']];
    expect(sortNoteCodes(entries).map((e) => e[0])).toEqual(['a', 'b', 'c', 'd']);
  });
});
