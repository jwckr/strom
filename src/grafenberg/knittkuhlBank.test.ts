import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { surface } from './groundContact'
import { grassyBank, knittkuhlHedge } from './knittkuhlBank'
import { course, field } from './site.fixture'
import { slopeCover } from './slopeCover'

it('separates the hillside from the two cultivated plots above Knittkuhl', () => {
  const cover = slopeCover(field)
  for (let s = 14505; s <= 14680; s++) {
    const p = course.at(s)
    for (const side of [10, 12, 14, 16]) {
      const { x, z } = offset(p, side)
      expect(cover(x, z), s + ' / ' + side).toBe(1)
    }
    for (const side of [4, 21]) {
      const { x, z } = offset(p, side)
      expect(grassyBank(x, z)).toBe(false)
    }
  }
})

it('roots the hedge above the road and beyond the eight metre finish survey', () => {
  const land = surface(field)
  const bushes = knittkuhlHedge(field)
  expect(bushes.length).toBeGreaterThan(50)
  for (const p of bushes) {
    expect(course.project(p).separation - 1.43 * p.height).toBeGreaterThan(8)
    const r = p.height * 0.12
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8
      expect(p.y).toBeLessThan(land(p.x + r * Math.cos(a), p.z + r * Math.sin(a)).y)
    }
  }
})
