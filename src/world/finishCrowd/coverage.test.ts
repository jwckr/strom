import { describe, expect, it, vi } from 'vitest'
import { bays, outlet } from '../../golzheim/profile'
import { circuits, type Circuit } from '../course'
import { banner, placement, plate } from '../finishLine/placement'
import { surveyed, terrain } from '../finishLine/terrain.fixture'
import { offset } from '../path'
import { obstacle } from './openGround.fixture'
import { along, body, gather, pointAt, type Spot } from './sites'
import { track } from './survey.fixture'
import { tracks, points } from './zones'

/** The same placement with the strips alone, as it was before the single places. */
const { gather: strips } = await (async () => {
  vi.resetModules()
  vi.doMock('./zones', async (original) => ({
    ...(await original<typeof import('./zones')>()),
    points: {},
  }))
  const sites = await import('./sites')
  vi.doUnmock('./zones')
  return sites
})()

it.each(Object.values(circuits))('$title is still the course of the survey', (course) => {
  expect(track(course), 'Neu vermessen, siehe README.md').toBe(tracks[course.id])
})

it('uses the same banner as the spectators when the lap ends on a mount boundary', () => {
  const course = circuits.long
  // In the third lap floating point division puts this finish just before the new mast.
  const sides = (at: number) => placement(course, at, () => course.at(at).y).masts.map((m) => m.centre)
  for (const start of [0, 20_923]) {
    const first = sides(start)
    expect(first).toHaveLength(2)
    for (const lap of [1, 3, 5, 6, 12]) expect(sides(start + course.length * lap)).toEqual(first)
  }
})

it.each([circuits.long, circuits.havel])(
  'keeps every single place clear of the surveyed obstacles on $title',
  (course) => {
    const blocked: string[] = []
    for (let m = 0; m < course.length; m++) {
      for (const side of [-1, 1] as const) {
        const row = pointAt(course, m, side)
        if (!row) continue
        const { x, z } = offset(course.at(m, 3.8), side * row)
        const name = obstacle(course.id, x, z)
        if (name) blocked.push(`${name} at ${m} m on side ${side}`)
      }
    }
    expect(blocked).toEqual([])
  },
)

/** Finishes with an audience in percent: at most with the strips, at least with the single places. */
const share = { long: [11, 42], havel: [12, 50] } as const
const kinds = ['DGM1', 'Rückfall'] as const
const same = (a: Spot, b: Spot) => a.member === b.member && Math.hypot(a.x - b.x, a.z - b.z) < 1e-6

it.each(kinds)(
  'fills gaps beside both ends of the Golzheim walk on %s',
  async (kind) => {
    const course = circuits.city
    if (kind === 'DGM1' && !surveyed(course)) return
    const ground = await terrain(course, kind)
    for (const back of [bays[0].from, bays[bays.length - 1].to]) {
      const end = Math.floor(course.length - back)
      let recovered = 0
      for (let s = end - outlet - along; s <= end + outlet + along; s += 0.25) {
        const old = strips(course, s, ground)
        const now = gather(course, s, ground)
        expect(old.every((p) => now.some((q) => same(p, q)))).toBe(true)
        if (!old.length && now.length) {
          recovered++
          // View from beyond the finish: a group in line with the left panel
          // needs the raised lettering. The new places on the right stand outside the mast.
          for (const m of placement(course, s, ground).masts)
            for (const p of now) {
              if (p.right > 0 && m.side > 0)
                expect(p.right - m.pole).toBeGreaterThan(plate.half + body.reach)
              if (m.side < 0 && p.along > 0 && Math.abs(p.right - m.centre) < body.feet)
                expect(m.bottom).toBe(banner.raised)
            }
        }
        for (const p of now) {
          const neighbours = now.filter((q) => q !== p)
          const distance = Math.min(...neighbours.map((q) => Math.hypot(p.x - q.x, p.z - q.z)))
          expect(distance).toBeGreaterThanOrEqual(0.9)
          expect(distance).toBeLessThan(2.1)
        }
      }
      expect(recovered).toBeGreaterThan(0)
    }
  },
  30_000,
)

describe.each([circuits.long, circuits.havel])('$title', (course: Circuit) => {
  it.each(kinds)('keeps clear positions at the lap finish on %s', { timeout: 30_000 }, async (kind) => {
    if (kind === 'DGM1' && !surveyed(course)) return
    const ground = await terrain(course, kind)
    const minimum = course.id === 'long' ? 8 : 3
    for (const lap of [0, 1, 2, 5, 12]) {
      const centre = lap * course.length
      expect(gather(course, centre, ground).length, `lap ${lap}`).toBeGreaterThanOrEqual(minimum)
      for (let d = -60; d <= 60; d++) {
        const people = gather(course, centre + d, ground)
        const first = gather(course, d, ground)
        expect(people.length, `lap ${lap}, ${d} m`).toBe(first.length)
        for (const p of people) {
          expect(
            first.some((q) => same(p, q)),
            `lap ${lap}, ${d} m`,
          ).toBe(true)
          for (const q of people)
            if (p !== q) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(0.9)
        }
      }
    }
  })

  it.each(kinds)('finds an audience for many more finishes on %s', { timeout: 60_000 }, async (kind) => {
    if (kind === 'DGM1' && !surveyed(course)) return
    const ground = await terrain(course, kind)
    let count = 0,
      before = 0,
      after = 0,
      full = 0
    for (let s = 3; s < course.length; s += 17) {
      const old = strips(course, s, ground),
        spots = gather(course, s, ground)
      count++
      if (old.length) before++
      if (spots.length) after++
      if (spots.length === 8) full++
      // Everyone from the strips keeps the place.
      expect(old.every((p) => spots.some((q) => same(p, q)))).toBe(true)
      // Nobody stands alone.
      for (const p of spots)
        expect(
          Math.min(...spots.map((q) => (q === p ? Infinity : Math.hypot(p.x - q.x, p.z - q.z)))),
        ).toBeLessThan(2.1)
    }
    const percent = (n: number) => (100 * n) / count
    console.info(
      `${course.id}, ${kind}: ${count} Ziele, vorher ${percent(before).toFixed(1)} %, ` +
        `jetzt ${percent(after).toFixed(1)} %, alle acht ${percent(full).toFixed(1)} %`,
    )
    const [most, least] = share[course.id as keyof typeof share]
    expect(percent(before)).toBeLessThan(most)
    expect(percent(after)).toBeGreaterThan(least)
  })

  it('stands in the same places in every lap and across the seam', { timeout: 30_000 }, async () => {
    const ground = await terrain(course, 'Rückfall')
    for (const s of [0, 0.4, 5, 10.7, 700.3, 6400, course.length - 10.7, course.length - 0.4]) {
      const first = gather(course, s, ground),
        third = gather(course, s + 2 * course.length, ground)
      expect(third.length).toBe(first.length)
      first.forEach((p, i) => expect(same(p, third[i])).toBe(true))
    }
  })
})

it('reads each surveyed seat at the exact metre and lateral offset', () => {
  for (const course of [circuits.city, circuits.long, circuits.havel]) {
    for (const [key, side] of [
      ['left', -1],
      ['right', 1],
    ] as const) {
      // Independent, readable expansion of the survey notation. Include the
      // empty final stretch, which is not written out by the generator.
      const table = points[course.id]![key]
      const raw = (table.match(/\d+|[A-Za-z]/g) ?? []).flatMap((entry) =>
        /\d/.test(entry)
          ? new Array<number>(Number(entry)).fill(0)
          : [(29 + 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.indexOf(entry)) / 10],
      )
      const decoded = Array.from({ length: Math.ceil(course.length) }, (_, i) =>
        pointAt(course, i, side),
      )
      expect(decoded.slice(0, raw.length)).toEqual(raw)
      expect(decoded.slice(raw.length).every((n) => n === 0)).toBe(true)
    }
  }
})
