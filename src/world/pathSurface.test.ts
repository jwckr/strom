import { Group, Mesh, Texture, TextureLoader } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { cycleMark } from '../deichweg/cycleMark'
import { circuits } from './course'
import { citySurface, cyclingSymbols, vergeWeight } from './pathSurface'
import { createRoad } from './road'

describe('Rheinradweg · top layer and verge', () => {
  it.each([circuits.city, circuits.north])(
    'covers every section outside the quay exactly once in $id',
    (course) => {
      const loader = vi
        .spyOn(TextureLoader.prototype, 'load')
        .mockImplementation(() => new Texture<HTMLImageElement>())
      const road = createRoad(course, () => 0)
      try {
        const path = road.root.getObjectByName('Radweg') as Mesh
        expect(road.root.getObjectByName('Randmarkierung')).toBeUndefined()
        const { geometry } = path
        const { position, normal, uv, paving } = geometry.attributes
        const seen = new Set<number>()
        let length = 0,
          minUp = 1,
          stationEnd = 0
        for (let i = 0; i < position.count; i += 4) {
          if (paving.getX(i) < 0) continue
          minUp = Math.min(
            minUp,
            normal.getY(i),
            normal.getY(i + 1),
            normal.getY(i + 2),
            normal.getY(i + 3),
          )
          const s = uv.getY(i),
            t = uv.getY(i + 2)
          if (s < stationEnd || t < s || uv.getX(i) !== -2 || uv.getX(i + 1) !== 2)
            throw new Error('inverted path at ' + s)
          stationEnd = t
          length += t - s
          const mark = paving.getZ(i)
          if (mark > 0 && s <= mark && mark < t) seen.add(mark)
        }
        const expected = course.distances
          .slice(1)
          .reduce(
            (total, d, i) => total + (course.werft(course.distances[i]) ? 0 : d - course.distances[i]),
            0,
          )
        expect(length).toBeCloseTo(expected, 2)
        expect(minUp).toBeGreaterThan(0.93)
        expect([...seen]).toEqual(cyclingSymbols(course).map(Math.fround))
        expect(vergeWeight(course, 3970)).toBe(0)
        expect(vergeWeight(course, course.length - 1000)).toBe(1)
        expect(vergeWeight(course, course.length - 1540)).toBe(0)
      } finally {
        road.dispose()
        loader.mockRestore()
      }
    },
  )
  it.each([circuits.city, circuits.north])('builds the lane along the riding line in $id', (course) => {
    const loader = vi
      .spyOn(TextureLoader.prototype, 'load')
      .mockImplementation(() => new Texture<HTMLImageElement>())
    const road = createRoad(course, () => 0)
    try {
      const { position, uv, paving } = (road.root.getObjectByName('Radweg') as Mesh).geometry.attributes
      const stations = new Set<number>()
      let sag = 0,
        lanes = 0
      for (let i = 0; i < position.count; i += 4) {
        if (paving.getX(i) < 0) continue
        lanes++
        stations.add(uv.getY(i))
        // Middle of the built quad against the wheels at the same station.
        const p = course.ride((uv.getY(i) + uv.getY(i + 2)) / 2)
        let x = 0,
          z = 0
        for (let j = 0; j < 4; j++) {
          x += position.getX(i + j) / 4
          z += position.getZ(i + j) / 4
        }
        sag = Math.max(sag, Math.hypot(p.x - x, p.z - z))
      }
      // Undivided, the lane swings by 5 cm under the bike every four metres.
      expect(sag).toBeLessThan(0.008)
      const surveyed = course.distances.slice(0, -1).filter((d) => !course.werft(d))
      expect(surveyed.every((d) => stations.has(Math.fround(d)))).toBe(true)
      expect(lanes).toBeLessThan(surveyed.length * 1.6)
      // The bridge finish starts with the railing and blends over the whole surveyed edge.
      for (let i = 0; i < position.count; i += 4) {
        if (paving.getX(i) < 0) continue
        for (const k of [i, i + 2]) {
          const s = uv.getY(k)
          const n = course.distances.findIndex((d) => d > s + 0.002)
          if (n < 1) continue
          const [a, b] = [course.distances[n - 1], course.distances[n]]
          const [from, to] = [+course.viaduct(a), +course.viaduct(b)]
          expect(paving.getW(k), 'deck at ' + s).toBeCloseTo(from + ((to - from) * (s - a)) / (b - a), 2)
        }
      }
    } finally {
      road.dispose()
      loader.mockRestore()
    }
  })
  it('uses a filtered one-channel paint mask and no symbol at its borders', () => {
    const mask = cycleMark()
    const { data, width, height } = mask.image
    const values = Array.from(data!)
    expect(values.length).toBe(width * height)
    expect(values.filter((v) => v > 128).length).toBeGreaterThan(3000)
    expect(values.some((v) => v > 0 && v < 255)).toBe(true)
    expect(
      values.every(
        (v, i) =>
          v === 0 ||
          (i >= width && i < values.length - width && i % width !== 0 && i % width !== width - 1),
      ),
    ).toBe(true)
    mask.dispose()
  })
  it('does not paint on a neighbouring quad across a grade change', () => {
    const course = circuits.city
    const road = citySurface(course)
    const widths = { left: 2.35, right: 2.35, deck: 0 }
    const at = cyclingSymbols(course)[1]
    for (const s of [-12, -8, -4, 0, 4])
      road.add(course.at(at + s), course.at(at + s + 4), widths, widths, false)
    const path = road.build(new Group())
    const { paving, uv } = path.geometry.attributes
    for (let i = 0; i < uv.count; i += 4) {
      if (paving.getX(i) <= 0) continue
      const paint = uv.getY(i + 2) < at - 2 || uv.getY(i) > at + 2 ? 0 : at
      for (let j = 0; j < 4; j++) expect(paving.getZ(i + j)).toBe(paint)
    }
    path.material.dispose()
    path.geometry.dispose()
  })
})
