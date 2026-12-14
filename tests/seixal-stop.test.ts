import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('Seixal stop has the verified exact position in every direction', () => {
  const ds = JSON.parse(readFileSync('public/data/schedules.json', 'utf8'))
  let n = 0
  for (const l of ds.lines) for (const d of l.directions) for (const s of d.stops) {
    if (s.name !== 'Seixal') continue
    n++
    expect(s.lat).toBeCloseTo(32.822805426205846, 8)
    expect(s.lon).toBeCloseTo(-17.10690484638595, 8)
    expect(s.locationPrecision).toBe('exact')
  }
  expect(n).toBeGreaterThan(0)
})
