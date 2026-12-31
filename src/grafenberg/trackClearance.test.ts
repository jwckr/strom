import { expect, it } from 'vitest'
import { offset, Path } from '../world/path'
import { lampSites } from './roadsideSites'
import { course, field } from './site.fixture'
import sites from './sites.json'
import { parkingSites } from './parkingSites'
import data from './streets.json'
import { clearOfTracks, shelterClearOfTracks, treeClearOfTracks, walkSections } from './trackClearance'
import { trees } from './wood.json'

function path(row: number[]) {
  const nodes = []
  for (let i = 0; i < row.length; i += 2) nodes.push({ x: row[i] / 10, y: 0, z: row[i + 1] / 10 })
  return new Path(nodes, false)
}

function point([a, b]: number[]) {
  return { x: a / 10, z: b / 10 }
}

it('reserves the full track bed along every branch, including the clipped ends', () => {
  expect(data.rails).toHaveLength(37)
  for (const row of data.rails) {
    const sections = path(row).sections(1.8, 1)
    for (const p of sections) {
      for (const side of [-1, 0, 1]) {
        if (clearOfTracks(offset(p, side * 1.69), 0))
          throw new Error('Unprotected track at ' + [p.x, p.z])
      }
    }
  }
})

it('rejects both large trunks by the crossing and retains the trees away from the tracks', () => {
  const blocked = trees.filter((row) => !treeClearOfTracks(row))
  expect(blocked).toContainEqual([35945, -9479, 278])
  expect(blocked).toContainEqual([35958, -9400, 270])
  expect(blocked).toHaveLength(37)
})

it('checks posts, signs and complete shelters including the integral seats', () => {
  expect(lampSites.filter(([s, l]) => !clearOfTracks(offset(course.at(s), l / 10), 0.07))).toEqual([
    [7919, 51],
    [8659, -104],
  ])
  expect(sites.stops.filter((row) => !clearOfTracks(point(row), 0.3))).toEqual([[39494, -12658, 3.934]])
  expect(sites.shelters.filter(([s, l]) => !shelterClearOfTracks(course.at(s), l / 10))).toEqual([
    [3791, -78],
    [3820, -65],
    [22032, 59],
  ])
  expect(sites.benches.every((row) => clearOfTracks(point(row), 1))).toBe(true)
  expect(data.waiting.every((row) => clearOfTracks(point(row), 0.45))).toBe(true)
})

it('leaves room for parked cars, fittings and the return turn on every walk', () => {
  expect(parkingSites.every((row) => clearOfTracks(point(row), Math.hypot(2.45, 1.1)))).toBe(true)
  // Bollard, bin, post box, bike stands including handlebars, traffic signal.
  const radii = [0.07, 0.26, 0.4, 1.04, 0.47]
  expect(data.furniture.filter(([type, ...row]) => !clearOfTracks(point(row), radii[type]))).toEqual([])
  for (const row of [...sites.walks, ...data.walks]) {
    const sections = walkSections(path(row))
    // Include half the waypoint spacing so the segments are clear between samples.
    expect(sections.every((p) => clearOfTracks(p, 0.45 + 1.05 / 2))).toBe(true)
  }
  const crossing = walkSections(path([38446, -37080, 38525, -37077, 38648, -37034]))
  expect(crossing.length).toBeGreaterThan(10)
  expect(crossing.at(-1)).toMatchObject({ x: 3852.5, z: -3707.7 })
  const y = crossing.map((p) => field.ground(p.x, p.z))
  expect(y.slice(1).every((v, i) => Math.abs(v - y[i]) <= 0.18)).toBe(true)
})
