import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RODOESTE_FUNCHAL_PDF, rodoesteHref } from '../src/lib/operators';
import type { Dataset } from '../src/types';

const file = 'public/data/schedules.json';
describe.skipIf(!existsSync(file))('a link to the Rodoeste sheet for Rodoeste lines', () => {
  const data: Dataset = JSON.parse(readFileSync(file, 'utf8'));
  it('lines 7, 142, 27 have it; HF 6x, SAM 20 and CAM 801 do not', () => {
    const href = (n: string) => rodoesteHref(data.lines.find((l) => l.number === n)!);
    for (const n of ['7', '142', '27', '96']) expect(href(n), n).toBe(RODOESTE_FUNCHAL_PDF);
    for (const n of ['20', '801', '503']) expect(href(n), n).toBeNull();
  });
  it('the address is the operator\'s own PDF on www.rodoeste.com.pt', () => {
    expect(RODOESTE_FUNCHAL_PDF).toMatch(/^https:\/\/www\.rodoeste\.com\.pt\/assets\/front\/pdf\/schedules\/locality\/.+\.pdf$/);
  });
});
