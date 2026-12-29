import { describe, expect, it } from 'vitest'
import { mapPennants } from './mapPennants'
import { partnerOffset } from './PartnerPin'

const layout = { width: 1080, u: 0.7, top: 60, bottom: 540, live: true, combined: false }

describe('screen-space live route flags', () => {
  it('lets the upper flag point up and the lower one down when each could hide a ring', () => {
    const low = { x: 965, y: 385 },
      high = { x: 968, y: 355 }
    for (const [a, b] of [
      [low, high],
      [high, low],
    ]) {
      const flags = mapPennants(a, b, layout)
      expect(flags.start.below).toBe(a === low)
      expect(flags.finish?.below).toBe(b === low)
    }
  })
  it('uses a single wide sign for a lap ahead if the lower flag would cover the profile', () => {
    const pt = { x: 22, y: 522 }
    const flags = mapPennants(pt, pt, layout)
    expect(flags.finish).toBeUndefined()
    expect(flags.start.below).toBe(false)
    expect(flags.start.label[0]).toBeGreaterThanOrEqual(7.99)
    const { dx, dy } = partnerOffset(pt.x, pt.y, pt, pt, layout.width, layout.bottom, flags.obstacles)
    expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(22)
    expect(pt.y + dy).toBeLessThan(layout.bottom - 9.2)
  })
  it('keeps the fixed-size blue ring outside the scaled rings at either end on 4K', () => {
    const me = { x: 2320, y: 1140 },
      goal = { x: 3030, y: 900 }
    const size = { ...layout, width: 3840, u: 2.4, bottom: 1640 }
    const flags = mapPennants(me, goal, size)
    for (const pin of [me, goal]) {
      const { dx, dy } = partnerOffset(pin.x, pin.y, me, goal, size.width, size.bottom, flags.obstacles)
      expect(Math.hypot(dx, dy)).toBeGreaterThan(15 * size.u + 9.2)
    }
  })
  it('allows unimpeded locations and does not invent a second flag after the line', () => {
    const me = { x: 840, y: 85 }
    const flags = mapPennants(me, undefined, { ...layout, combined: true })
    expect(flags.start.below).toBe(true)
    expect(flags.finish).toBeUndefined()
    expect(partnerOffset(650, 120, me, undefined, layout.width, layout.bottom, flags.obstacles)).toEqual(
      { dx: 0, dy: 0 },
    )
  })
})

describe('planned routes', () => {
  it('keeps both signs below the last course name when leaving the Theodor-Heuss bridge', () => {
    const picker = [36, 70, 455, 135] as const
    const signs = mapPennants(
      { x: 439, y: 220 },
      { x: 449, y: 149 },
      { ...layout, top: 0, live: false, picker },
    )
    expect(signs.finish?.label[1]).toBeGreaterThan(picker[3])
    expect(signs.start.label[1]).toBeGreaterThan(signs.finish!.label[3])
  })
  it('reserves the distance on the start sign when only a sliver of the finish is visible', () => {
    const signs = mapPennants(
      { x: 210, y: 227 },
      { x: 214, y: 227 },
      { width: 320, u: 0.6, top: 129, bottom: 253, live: false, combined: false },
    )
    expect(signs.finish).toBeUndefined()
    expect(signs.start.label[2] - signs.start.label[0]).toBeGreaterThanOrEqual(145)
    expect(signs.start.label[2]).toBeLessThan(320)
    expect(signs.start.label[3]).toBeLessThan(227)
  })

  it('shares a distance sign for overlapping rings and clears the controls', () => {
    const view = { ...layout, live: false, left: 655 }
    const start = { x: 700, y: 210 }
    const near = mapPennants(start, { x: 703, y: 211 }, view)
    expect(near.finish).toBeUndefined()
    expect(near.start.label[0]).toBeGreaterThan(view.left)
    expect(near.start.label[2] - near.start.label[0]).toBeGreaterThan(180)
    expect(mapPennants(start, { x: 730, y: 211 }, view).finish).toBeDefined()
  })
})
