import { describe, expect, it } from 'vitest'
import { leaning } from './dataLanes'
import { measure } from './lanes'
import { peakRoom, trendLayout, trendSize } from './trendLayout'

const layout = (width: number, height: number, big: number) => {
  const size = trendSize(measure(width, height))
  return { size, ...trendLayout(size, big) }
}
describe('dashboard', () => {
  it.each([0, 1, 2])(
    'fits the selected metric and two lines of context in short landscape, lane %i',
    (big) => {
      const { rows, film, size } = layout(1024, 600, big)
      expect(rows.heights[big]).toBeGreaterThanOrEqual(200 * size.u)
      expect(film).toBeGreaterThanOrEqual(132 * size.u)
    },
  )
  it.each([
    [1024, 768],
    [1180, 820],
    [1280, 800],
    [1440, 900],
  ])('starts the lanes below the buttons for the period at %i × %i', (width, height) => {
    const { size, rows } = layout(width, height, 0)
    // Two rows of at least 34 px with a gap between them, see .data-tools and .data-choice button.
    expect(rows.top).toBeGreaterThanOrEqual((106 + 4) * size.u + 2 * 34)
  })
  it.each([0, 1, 2])('keeps bars, numbers and dates apart on an upright tablet, lane %i', (big) => {
    const { size, rows, film } = layout(768, 1024, big)
    const { u, width, height } = size
    expect(leaning(rows, rows.to, rows.bases[0] - rows.heights[0])).toBeLessThan(width)
    const peak = peakRoom(rows, big, size)
    expect(peak).toBeGreaterThan(60)
    expect(rows.heights[big] - peak).toBeGreaterThan((8 + 21) * u)
    // Dates, then two lines of other figures above the cards.
    expect(height - film - 14 * u - 2 * 34 - rows.base).toBeGreaterThan(10 * u + 1.3 * 15 * u)
  })
  it.each([
    [1280, 800],
    [1440, 900],
    [1728, 1080],
  ])('leaves the design as it is at %i × %i', (width, height) => {
    const { size, rows, film, tight, upright } = layout(width, height, 0)
    const { u } = size
    expect(size).toEqual(measure(width, height))
    expect([tight, upright]).toEqual([false, false])
    expect(rows).toMatchObject({ top: 196 * u, to: width - 190 * u, base: height - film - 78 * u })
  })
})
