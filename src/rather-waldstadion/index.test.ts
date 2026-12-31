import { expect, it } from 'vitest'
import { field, visit } from '../grafenberg/site.fixture'
import { waldstadion } from '.'
import { pitch, straight, stadiumGround } from './footprint'

it('levels the track and preserves the wooded embankment outside it', () => {
  const { x, y, z, angle } = pitch
  for (const sign of [-1, 1]) {
    const along = sign * (straight + 42)
    expect(field.ground(x + along * Math.cos(angle), z - along * Math.sin(angle))).toBeCloseTo(
      y - 0.09,
      2,
    )
    expect(stadiumGround(x + sign * 56 * Math.sin(angle), z + sign * 56 * Math.cos(angle), 32)).toBe(32)
  }
  const box = visit(waldstadion(), 19050, 3000, 6)
  expect(box.max.y - y).toBeCloseTo(28.1, 0)
})
