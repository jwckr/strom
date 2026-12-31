import { Texture, TextureLoader } from 'three'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Ground } from '../../src/cycling-life/traffic'
import { circuits } from '../../src/world/course'
import { offset, Path } from '../../src/world/path'
import { athlete, encounters, fleet, footprint, lap, player, separation } from './bikes'
import { berlinVehicles, berlinVisitors } from './berlin'
import { groundFor } from './ground'
import { paderbornVisitors } from './paderborn'
import { people } from './people'
import { sweep } from './sweep'
import { bridges, ferry, flight, ships } from './vehicles'

let models: ReturnType<typeof fleet>
beforeAll(() => {
  models = fleet()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('bounds both leaning athletes including bars, sprint and bottle reach', () => {
  const bounds = athlete()
  console.info('Player reach', bounds)
  expect(bounds.left).toBeLessThan(player.left)
  expect(bounds.right).toBeLessThan(player.right)
  expect(bounds.length).toBeLessThan(0.9)
  expect(bounds.height).toBeLessThan(1.8)
}, 15000)

it.each(Object.values(circuits))(
  '$id detects an unsafe overtake at the lap seam and separates decks',
  (course) => {
    // Same direction at 8 and 6 m/s. Include a safe stagger and a
    // deliberately displaced bar near the centreline as a positive control.
    function pass(lane: number, height: number) {
      let minimum = Infinity
      for (let i = -40; i <= 40; i++) {
        const t = i / 20
        const s = course.length + t * 8
        const line = course.at(course.length + t * 6)
        const other = {
          ...offset(line, lane, height),
          style: 'gravel' as const,
          seed: 0,
          station: line.distance,
          travel: 0,
          greeting: 0,
          pitch: 0,
          roll: 0,
          yaw: Math.atan2(-line.dx, -line.dz),
        }
        minimum = Math.min(minimum, separation(course.at(s, 3.8), footprint(other, models.gravel)))
      }
      return minimum
    }
    expect(pass(-1.12, 0)).toBeGreaterThan(0)
    expect(pass(-0.4, 0)).toBeLessThan(0)
    expect(pass(0, 5)).toBeGreaterThan(2)
  },
)

it('catches a walk through the closing edge even when both endpoints are clear', () => {
  const path = new Path([
    { x: 0, y: 0, z: 0 },
    { x: 8, y: 0, z: 0 },
    { x: 8, y: 0, z: 8 },
    { x: 0, y: 0, z: 8 },
  ])
  expect(() =>
    sweep(path, (test) => test.walk('runner', { x: -3, y: 0, z: 4 }, { x: 3, y: 0, z: 4 }, 0.7, 2)),
  ).toThrow(/runner.*24/)
})

const expected = {
  city: [14, 15],
  north: [19, 21],
  long: [46, 50],
  havel: [32, 37],
  seentour: [33, 38],
  haxterberg: [33, 38],
  grafenberg: [33, 38],
}
for (const course of Object.values(circuits))
  describe(course.title, () => {
    let ground: Ground
    const long = course.id === 'long'
    const [events, count] = expected[course.id]
    beforeAll(async () => {
      ground = await groundFor(course)
    }, 15000)

    it('sweeps the complete approaches including stopped and staggered passes', () => {
      const result = encounters(course, ground, models)
      console.info(course.id, result)
      expect(result).toMatchObject({ events, count, checked: count })
      expect(result.closest.gap, JSON.stringify(result.closest)).toBeGreaterThan(0)
    }, 15000)

    it.each([5, 12, 22])(
      'passes each rider and crosses the timing line at %i m/s',
      (speed) => {
        const result = lap(course, ground, models, speed)
        console.info(course.id, speed, result)
        expect(result.passes).toBe(count + 1)
        expect(result.gap).toBeGreaterThan(0)
        expect(result.lateral).toBeGreaterThan(0)
      },
      15000,
    )

    if (course.id === 'havel') {
      it('keeps walkers, jogging groups, the dog and its lead off the full rider corridor', () => {
        sweep(course, (test) => {
          const counts = berlinVisitors(course, ground, test)
          console.info(course.id, counts)
          expect(counts).toEqual({ walk: 72, run: 17, sit: 4, stand: 34, dogs: 1 })
        })
      })
      it('sweeps the S-Bahn, parked cars, AVUS and Heerstraße traffic at deck height', () => {
        const poses = sweep(course, (test) => berlinVehicles(course, ground, test))
        console.info(course.id, 'Vehicle poses', poses)
        for (const group of [
          'AVUS · Pkw',
          'AVUS · Transporter',
          'S-Bahn · Messe Süd',
          'Eichkamp · Parkbucht',
        ])
          expect(poses[group], group).toBeGreaterThan(0)
        if (process.env.STROM_ASSETS) expect(poses['Eichkamp · Verkehr']).toBeGreaterThan(0)
      }, 60_000)
      return
    }
    if (course.region === 'paderborn')
      it('keeps walkers, runners and dogs off the full rider corridor', () => {
        sweep(course, (test) => {
          const counts = paderbornVisitors(course, test)
          console.info(course.id, counts)
          expect(counts).toEqual(
            course.id === 'seentour'
              ? { walk: 81, run: 21, sit: 14, stand: 0, dogs: 0 }
              : { walk: 111, run: 17, sit: 43, stand: 57, dogs: 3 },
          )
        })
      })
    if (course.region !== 'duesseldorf') return
    it('sweeps every walking segment and turn, including stationary visitors', () => {
      // Only the quay artwork needs a browser.
      vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
      const context = new Proxy({}, { get: () => () => {} })
      vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
      sweep(course, (test) => {
        const result = people(course, ground, test)
        console.info(course.id, result)
        expect(result.counts).toEqual(
          long
            ? { walk: 25, run: 9, sit: 8, stand: 18, fans: 18, waiting: 6 }
            : course.id === 'grafenberg'
              ? { walk: 72, run: 18, sit: 10, stand: 24, fans: 0, waiting: 0 }
              : { walk: 38, run: 2, sit: 144, stand: 109, fans: 0, waiting: 0 },
        )
        expect(result.reach).toBeLessThan(result.radius)
        expect(result.top).toBeLessThan(2.2)
      })
    }, 15000)

    if (course.id === 'grafenberg') return
    it('checks both directions of traffic at the actual deck heights', () => {
      const counts = sweep(course, (test) => {
        bridges(course, ground, test)
        if (long) {
          ferry(course, ground, test)
          flight(ground, test)
        }
        ships(course, test)
      })
      for (const bridge of course.geography.bridges) {
        if (bridge.name === 'Drehbrücke') continue
        for (const type of long ? ['Pkw', 'Transporter'] : ['Kompaktwagen', 'Kombi'])
          expect(counts[bridge.name + ' / ' + type]).toBeGreaterThan(0)
      }
      if (long) {
        for (const name of ['Doppelendfähre', 'Pkw', 'Radgruppe'])
          expect(counts['Fähre / ' + name]).toBeGreaterThan(0)
        expect(counts['Düsseldorf · Anflug 05L']).toBeGreaterThan(0)
      } else expect(counts['Oberkasseler Brücke / Stadtbahn']).toBeGreaterThan(0)
      for (const direction of ['Bergfahrt', 'Talfahrt'])
        for (const kind of ['bulk', 'container', 'salon'])
          expect(counts[direction + ' / ' + kind]).toBeGreaterThan(0)
      console.info(course.id, 'Vehicle poses', counts)
    }, 30000)
  })
