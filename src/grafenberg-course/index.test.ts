import { describe, expect, it } from 'vitest'
import { mapSound } from '../ambience/places'
import { climbs } from '../world/climbs'
import { circuits } from '../world/course'
import { horizontal, offset, wrap, type XYZ } from '../world/path'
import { rideCamera } from '../world/rideCamera'
import { route, spans, surfaceAt } from '.'

const course = circuits.grafenberg
function radius(a: XYZ, b: XYZ, c: XYZ) {
  const twiceArea = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x))
  return (horizontal(a, b) * horizontal(b, c) * horizontal(c, a)) / (2 * twiceArea)
}

describe('Grafenberger Bergrunde', () => {
  it('keeps the measured grades and turning radii through the closing edge', () => {
    expect(course.length).toBeCloseTo(22041.54, 1)
    expect(course.ascent).toBeCloseTo(165.15, 1)
    let tightest = Infinity,
      steepest = 0,
      shortest = Infinity,
      longest = 0
    for (let i = 0; i < route.length; i++) {
      const a = route[(i + route.length - 1) % route.length]
      const b = route[i],
        c = route[(i + 1) % route.length]
      tightest = Math.min(tightest, radius(a, b, c))
      steepest = Math.max(steepest, Math.abs((b.y - a.y) / horizontal(a, b)))
      const step = course.distances[i + 1] - course.distances[i]
      shortest = Math.min(shortest, step)
      longest = Math.max(longest, step)
    }
    expect(tightest).toBeGreaterThan(20)
    expect(steepest).toBeLessThan(0.07)
    expect(shortest).toBeGreaterThan(3.75)
    expect(longest).toBeLessThan(3.82)
  })

  it('takes the two sustained climbs to their measured crests', () => {
    const [cote, landstrasse] = climbs(course)
    expect(cote.name).toBe('Côte de Grafenberg')
    expect(cote.rise).toBeCloseTo(60.9, 1)
    expect(cote.summit + 27.7).toBeCloseTo(102.78, 1)
    expect(landstrasse.rise).toBeCloseTo(57.83, 1)
    expect(landstrasse.summit + 27.7).toBeCloseTo(125.46, 1)
  })

  it('keeps the shifted rider and each camera continuous at the arch', () => {
    for (const point of [
      (s: number) => offset(course.at(s), -1.36),
      ...(['side', 'cockpit', 'chase', 'wide'] as const).map(
        (view) => (s: number) => rideCamera(course, s, view).eye,
      ),
    ]) {
      const a = point(course.length - 3.8),
        b = point(0),
        c = point(3.8)
      expect(radius(a, b, c)).toBeGreaterThan(32)
      expect(Math.abs(a.y - c.y)).toBeLessThan(0.08)
      expect(horizontal(point(-0.02), point(course.length + 0.02))).toBeLessThan(0.05)
    }
    expect(surfaceAt(course.length - 0.1)).toBe(surfaceAt(0))
  })

  it('crosses two branches of the Düssel and Pillebach without Rhine traffic', () => {
    const sample = mapSound(course)
    expect(spans).toHaveLength(3)
    for (const span of spans) {
      const centre = (span.from + span.to) / 2
      expect(course.viaduct(centre)).toBe(true)
      const sound = sample(centre, 7, 42)
      expect(sound.water).toBeGreaterThan(0.2)
      expect(sound.ship.level).toBe(0)
      expect(sound.tram).toBeUndefined()
    }
    for (const lap of [-1, 0, 1]) {
      const park = wrap(1595 + lap * course.length, course.length)
      expect(surfaceAt(park)).toBe('gravel')
      expect(sample(park, 7, 42).paving).toBeGreaterThan(0)
    }
  })
})
