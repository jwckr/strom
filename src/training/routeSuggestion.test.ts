import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { Journal } from '../storage/journal'
import { readGoal, usualPace } from '../ui/goals'
import { routeStops } from '../ui/routeModel'
import { circuits, type RouteId } from '../world/course'
import { defaults, normalize } from './profile'
import { coursePoint, placeText, suggestRoutes, type RideWish } from './routeSuggestion'
import { Workout } from './session'

const pace = usualPace
const ids = Object.keys(circuits) as RouteId[]
const lapKm = (id: RouteId) => circuits[id].length / 1000
const best = (wish: RideWish, options = {}) => suggestRoutes(wish, { pace, ...options })[0]

describe('exact goals on all circuits', () => {
  const wishes: RideWish[] = [
    { km: 0.1 },
    { km: 5 },
    { km: 23.7 },
    { km: 100 },
    { km: 500 },
    { minutes: 5 },
    { minutes: 47 },
    { minutes: 120 },
    { minutes: 720 },
  ]
  it.each(wishes)('keeps %o and puts the finish at the right spot', (wish) => {
    const rides = suggestRoutes(wish, { pace })
    expect(rides.map((r) => r.route).sort()).toEqual([...ids].sort())
    for (const ride of rides) {
      const course = circuits[ride.route]
      const expected = readGoal(ride.goal, course, pace)
      expect(ride.km).toBeCloseTo(expected.km, 9)
      expect(ride.minutes).toBeCloseTo(expected.minutes, 9)
      expect(normalize(ride.goal)).toMatchObject(ride.goal)
      if ('km' in wish) {
        expect(ride).toMatchObject({ km: wish.km, estimated: 'minutes', goal: { targetMinutes: 0 } })
      } else {
        expect(ride).toMatchObject({ minutes: wish.minutes, estimated: 'km', goal: { targetKm: 0 } })
      }
      expect(ride.fullLaps * course.length + ride.restM).toBeCloseTo(ride.km * 1000, 5)

      const end = course.position(ride.start.at + ride.km * 1000)
      const finish = course.position(ride.finish.at)
      expect(Math.hypot(end.x - finish.x, end.y - finish.y, end.z - finish.z)).toBeLessThan(1e-4)
      for (const point of [ride.start, ride.finish]) {
        expect(point.at).toBeGreaterThanOrEqual(0)
        expect(point.at).toBeLessThan(course.length)
        const distances = routeStops(course)
          .filter((s) => s.name === point.name)
          .map((s) => {
            const apart = Math.abs(s.at - point.at)
            return Math.min(apart, course.length - apart)
          })
        expect(Math.min(...distances)).toBeCloseTo(Math.abs(point.offsetM), 5)
      }
    }
  })

  it('matches the climbing sampled along the road', () => {
    for (const ride of suggestRoutes({ km: 41.3 }, { pace })) {
      const course = circuits[ride.route]
      let up = 0
      for (let m = 0; m < ride.km * 1000; m++) {
        const a = course.position(ride.start.at + m).y
        up += Math.max(0, course.position(ride.start.at + m + 1).y - a)
      }
      expect(Math.abs(ride.ascentM - up)).toBeLessThan(0.5)
    }
  })
})

describe('whole laps', () => {
  it.each(ids)('starts and ends %s at the line, also just over or under the lap', (route) => {
    const course = circuits[route]
    for (const laps of [1, 2, 3])
      for (const extra of [-0.2, 0, 0.2]) {
        const km = laps * lapKm(route) + extra
        const ride = best({ km }, { keep: { route } })
        expect(ride).toMatchObject({ km, start: { at: 0, offsetM: 0 } })
        expect(ride.fullLaps).toBe(extra < 0 ? laps - 1 : laps)
        expect(ride.start.name).toBe(course.splits[0].name)
        expect(ride.restM).toBeCloseTo(extra < 0 ? course.length - 200 : extra * 1000, 5)
        expect(ride.shortM).toBeCloseTo(extra < 0 ? 200 : 0, 5)
        if (!extra) {
          expect(ride.finish).toEqual(ride.start)
          expect(ride.ascentM).toBeCloseTo(laps * course.ascent, 5)
        }
      }
  })

  it('counts a clearly missed lap as a part', () => {
    const ride = best({ km: lapKm('city') - 1 }, { keep: { route: 'city' } })
    expect(ride.fullLaps).toBe(0)
    expect(ride.restM).toBeCloseTo(ride.km * 1000)
    expect(ride.shortM).toBe(0)
  })

  it.each(ids)('never counts a lap of %s that the goal does not finish', (route) => {
    const { length } = circuits[route]
    const keep = { route }
    for (const laps of [1, 2, 3, 4, 5])
      for (const shortM of [0.01, 3, 249]) {
        const km = (laps * length - shortM) / 1000
        const rides = [best({ km }, { keep }), best({ minutes: km / pace }, { keep })]
        for (const ride of rides) {
          expect(ride.fullLaps).toBe(laps - 1)
          expect(ride.restM).toBeCloseTo(length - shortM, 5)
          expect(ride.shortM).toBeCloseTo(shortM, 5)
          expect(ride.finish.at).toBeCloseTo(length - shortM, 5)
        }
      }
    // Rounding in the wish itself does not take away a lap.
    for (let laps = 1; laps * length <= 500_000; laps++) {
      const ride = best({ km: (laps * length) / 1000 }, { keep })
      expect(ride).toMatchObject({ fullLaps: laps, shortM: 0 })
      expect(ride.restM).toBeCloseTo(0, 5)
    }
  })

  it('leads to the course whose lap fits', () => {
    const region = 'duesseldorf'
    expect(best({ km: 9 }, { region }).route).toBe('city')
    expect(best({ km: 13 }, { region }).route).toBe('north')
    expect(best({ km: 18.3 }, { region }).route).toBe('city')
    expect(best({ km: 37 }, { region }).route).toBe('long')
    expect(best({ minutes: 60 }).route).toBe('haxterberg')
    expect(best({ km: 22.13 }).route).toBe('havel')
  })

  it('separates the end of PB 1 from the second finish in Lörick for a distance wish', () => {
    expect(best({ km: 25.88 })).toMatchObject({ route: 'seentour', fullLaps: 1, start: { at: 0 } })
    // 242 m short of two Lörick laps, but already 334 m past the end of PB 1.
    expect(best({ km: 26.21 })).toMatchObject({ route: 'north', fullLaps: 1, start: { at: 0 } })
  })

  it('prefers new roads to many short laps', () => {
    expect(best({ minutes: 120 }, { region: 'duesseldorf' }).route).toBe('grafenberg')
    expect(best({ minutes: 92 }, { region: 'duesseldorf' }).route).toBe('long')
    expect(best({ km: 11 * lapKm('city') }).route).not.toBe('city')
  })
})

describe('a wish for whole laps', () => {
  /** Metres to the nearest line of at least one lap. */
  const missing = (route: RouteId, km: number) => {
    const { length } = circuits[route]
    const metres = km * 1000
    return Math.abs(metres - Math.max(1, Math.round(metres / length)) * length)
  }

  it.each([
    [18.3, 'city'],
    [27.45, 'city'],
    [36.6, 'city'],
    [45.75, 'city'],
    [26.45, 'north'],
    [39.68, 'north'],
    [22.04, 'grafenberg'],
    [22.13, 'havel'],
    [44.08, 'grafenberg'],
    [66.13, 'grafenberg'], // Three Grafenberg laps end within 6 m of five Lörick laps.
    [44.26, 'havel'],
    [184.51, 'long'],
  ] as const)('leads with %f km to %s, in its city and in all of them', (km, route) => {
    expect(best({ km }).route).toBe(route)
    expect(best({ km }, { region: circuits[route].region }).route).toBe(route)
    expect(best({ minutes: km / pace }).route).toBe(route)
  })

  it('keeps the distance window across two neighbouring Düsseldorf finishes', () => {
    const region = 'duesseldorf'
    expect(best({ km: 66.13 }, { region })).toMatchObject({ route: 'grafenberg', fullLaps: 3 })
    // 249.7 m past five Lörick laps but 255.4 m past three Grafenberg laps.
    expect(best({ km: 66.38 }, { region })).toMatchObject({ route: 'north', fullLaps: 5 })
  })

  it.each(ids)('puts up to five laps of %s before parts of other courses', (route) => {
    for (const region of [undefined, circuits[route].region])
      for (const laps of [1, 2, 3, 4, 5])
        for (const extra of [-0.25, -0.1, 0, 0.1, 0.25]) {
          const km = laps * lapKm(route) + extra
          const first = best({ km }, { region }).route
          // Only another course that also closes its lap may lead.
          if (first !== route) expect(missing(first, km)).toBeLessThanOrEqual(250)
        }
  })

  it.each(ids)('does not switch back and forth around the line of %s', (route) => {
    for (const region of [undefined, circuits[route].region])
      for (const laps of [1, 2, 3, 4, 5]) {
        const leaders: RouteId[] = []
        for (let extra = -250; extra <= 250; extra += 10) {
          const first = best({ km: laps * lapKm(route) + extra / 1000 }, { region }).route
          if (first !== leaders.at(-1)) leaders.push(first)
        }
        // At 110.65 km there are three lines within this sweep. Switch to
        // each later finish at most once as the requested distance increases.
        const km = laps * lapKm(route)
        const lines = leaders.map((id) => Math.round(km / lapKm(id)) * lapKm(id))
        expect(lines).toEqual([...lines].sort((a, b) => a - b))
        if (route === 'havel' && laps === 5 && !region)
          expect(leaders).toEqual(['grafenberg', 'havel', 'long'])
        else expect(leaders.length).toBeLessThanOrEqual(2)
        expect(new Set(leaders).size).toBe(leaders.length)
      }
  })
})

describe('a time wish close to whole laps', () => {
  const { city, long, havel } = circuits
  /** The nearest line of at least one lap, seen from the end of the ride. */
  const line = (route: RouteId, km: number) => {
    const { length } = circuits[route]
    const laps = Math.max(1, Math.round((km * 1000) / length))
    return { route, laps, missing: Math.abs(km * 1000 - laps * length) }
  }
  const windowM = (km: number) => Math.min(1500, Math.max(250, km * 30))

  it('plans 45 minutes as almost two laps from Burgplatz', () => {
    const ride = best({ minutes: 45 }, { pace: 0.4 })
    expect(ride).toMatchObject({
      route: 'city',
      start: { at: 0, name: 'Burgplatz' },
      goal: { targetMinutes: 45, targetKm: 0 },
      minutes: 45,
      km: 18,
      estimated: 'km',
      fullLaps: 1,
    })
    expect(ride.restM).toBeCloseTo(18000 - city.length, 5)
    expect(ride.restM).toBeCloseTo(8850.1, 1)
    expect(ride.shortM).toBeCloseTo(299.8, 1)
    expect(ride.finish.at).toBeCloseTo(city.length - ride.shortM, 5)
    expect(ride.ascentM).toBeCloseTo(63.3, 1)
  })

  it('uses the nearer of Grafenberg and Havel for 110 minutes and respects a Berlin filter', () => {
    const wish = { minutes: 110 }
    const nearest = best(wish, { pace: 0.4 })
    expect(nearest).toMatchObject({ route: 'grafenberg', start: { at: 0 }, fullLaps: 1 })
    expect(nearest.shortM).toBeCloseTo(2 * circuits.grafenberg.length - 44000, 5)
    const ride = best(wish, { pace: 0.4, region: 'berlin' })
    expect(ride).toMatchObject({
      route: 'havel',
      start: { at: 0, name: 'S Grunewald' },
      goal: { targetMinutes: 110, targetKm: 0 },
      minutes: 110,
      km: 44,
      fullLaps: 1,
    })
    expect(ride.restM).toBeCloseTo(44000 - havel.length, 5)
    expect(ride.restM).toBeCloseTo(21869.6, 1)
    expect(ride.shortM).toBeCloseTo(260.8, 1)
    expect(ride.ascentM).toBeCloseTo(306.3, 1)
  })

  it('keeps the narrow window for the same distances', () => {
    expect(best({ km: 44 })).toMatchObject({ route: 'grafenberg', start: { at: 0 } })
    for (const km of [18, 44]) {
      const ride = best({ km }, km === 44 ? { region: 'berlin' } : {})
      expect(ride).toMatchObject({ km, shortM: 0, goal: { targetMinutes: 0, targetKm: km } })
      expect(ride.start.at).toBeGreaterThan(0)
    }
  })

  it('keeps every minute of the wish', () => {
    for (const minutes of [44.7, 45, 45.75, 109.3, 110.65])
      for (const ride of suggestRoutes({ minutes }, { pace: 0.4 })) {
        expect(ride).toMatchObject({ minutes, goal: { targetMinutes: minutes, targetKm: 0 } })
        expect(ride.km).toBe(minutes * 0.4)
      }
  })

  it.each([
    ['3 percent of the ride', 'city', 3, (0.03 * 3 * city.length) / 1.03],
    ['at most 1500 m', 'long', 2, 1500],
  ] as const)('reaches %s before the line', (_, route, laps, edgeM) => {
    const at = (shortM: number) =>
      best({ minutes: (laps * circuits[route].length - shortM) / 1000 / pace }, { keep: { route } })
    expect(at(edgeM - 1).shortM).toBeCloseTo(edgeM - 1, 5)
    expect(at(edgeM - 1).start.at).toBe(0)
    expect(at(edgeM + 1).shortM).toBe(0)
  })

  it('leads with a closed lap wherever up to five laps are in reach', () => {
    for (const region of ['duesseldorf', 'berlin', 'paderborn', undefined] as const)
      for (let km = 4; km <= 200; km += 0.1) {
        const near = ids
          .filter((id) => !region || circuits[id].region === region)
          .map((id) => line(id, km))
          .filter((l) => l.laps <= 5 && l.missing <= windowM(km))
        if (!near.length) continue
        const first = line(best({ minutes: km / pace }, { region }).route, km)
        expect(first.missing).toBeLessThanOrEqual(windowM(km))
        // New roads and climbing decide only between lines that are about equally close.
        const closest = Math.min(...near.map((l) => l.missing))
        expect(first.missing - closest).toBeLessThan(0.15 * windowM(km))
      }
  })

  it('prefers the closer line to the longer lap', () => {
    // 36 km end 600 m before four laps of the city and 903 m before one of the long course.
    const [first, second] = suggestRoutes({ minutes: 90 }, { pace: 0.4, region: 'duesseldorf' })
    expect([first.route, second.route]).toEqual(['city', 'long'])
    expect(first.shortM).toBeCloseTo(4 * city.length - 36000, 5)
    expect(second.shortM).toBeCloseTo(long.length - 36000, 5)
  })

  it('leaves a chosen course and start alone', () => {
    const [ride, ...others] = suggestRoutes(
      { minutes: 45 },
      { pace: 0.4, region: 'berlin', keep: { route: 'city', startM: 5000 } },
    )
    expect(others).toEqual([])
    expect(ride).toMatchObject({ route: 'city', start: { at: 5000 }, minutes: 45, fullLaps: 1 })
    expect(ride.finish.at).toBeCloseTo(5000 - ride.shortM, 5)
    expect(best({ minutes: 45 }, { pace: 0.4, keep: { route: 'north' } }).route).toBe('north')
  })
})

describe('more than five laps', () => {
  it('leads with six laps of the city for 54.9 km', () => {
    for (const wish of [{ km: 54.9 }, { minutes: 54.9 / pace }])
      expect(best(wish)).toMatchObject({ route: 'city', fullLaps: 6, start: { at: 0 }, shortM: 0 })
  })

  it.each([
    ['city', 9],
    ['north', 9],
  ] as const)('retains a whole-lap preference on %s through lap %i', (route, most) => {
    const leader = (laps: number) => best({ km: laps * lapKm(route) }).route
    for (let laps = 1; laps <= most; laps++) {
      // The eighth Rheinrunde is also within the window of three Haxterberg laps.
      // Five Lörick laps are within six metres of three Grafenberg laps.
      if (route === 'city' && laps === 8) expect(leader(laps)).toBe('haxterberg')
      else if (route === 'north' && laps === 5) expect(leader(laps)).toBe('grafenberg')
      else expect(leader(laps)).toBe(route)
    }
    for (let laps = most + 1; laps <= 15; laps++) expect(leader(laps)).not.toBe(route)
  })

  it('lets two long laps lead before eight short ones for a time wish', () => {
    // 73.2 km also end about 600 m before the second line of the long course.
    const wish = { minutes: (8 * lapKm('city')) / pace }
    const ride = best(wish, { region: 'duesseldorf' })
    // Across all cities, three Haxterberg laps finish even closer to 73.2 km.
    expect(best(wish)).toMatchObject({ route: 'haxterberg', fullLaps: 2, start: { at: 0 } })
    expect(ride).toMatchObject({ route: 'long', fullLaps: 1, start: { at: 0 } })
    expect(ride.shortM).toBeCloseTo(2 * circuits.long.length - 8 * circuits.city.length, 5)
  })
})

describe('partial laps', () => {
  it('starts and ends at a named place where the course allows it', () => {
    for (const km of [12, 24, 30, 48])
      for (const ride of suggestRoutes({ km }, { pace })) {
        const course = circuits[ride.route]
        const sections = routeStops(course).filter((s) => course.splits.some((p) => p.name === s.name))
        expect(sections).toContainEqual({ name: ride.start.name, at: ride.start.at })
        expect(course.progress(ride.start.at).segment).toBe(ride.start.name)
        const gaps = sections.map(({ at: startM }) =>
          Math.abs(best({ km }, { keep: { route: ride.route, startM } }).finish.offsetM),
        )
        expect(Math.abs(ride.finish.offsetM)).toBeLessThanOrEqual(Math.max(100, Math.min(...gaps)))
      }
  })
})

describe('names in the app', () => {
  it('shows the suggested start on the home page after it is applied', () => {
    const app = new Workout(new Journal('test-' + crypto.randomUUID()), defaults, () => 0)
    for (let km = 1; km <= 100; km++)
      for (const ride of suggestRoutes({ km }, { pace })) {
        app.updateProfile({ route: ride.route, ...ride.goal })
        app.previewAt(ride.start.at)
        expect(app.startM).toBe(ride.start.at)
        // The same expressions as on the home page
        expect(app.course.progress(app.startM).segment).toBe(ride.start.name)
        const finish = app.course.progress(
          app.startM + readGoal(app.profile, app.course, pace).km * 1000,
        )
        const apart = Math.abs(finish.pos - ride.finish.at)
        expect(Math.min(apart, app.course.length - apart)).toBeLessThan(1e-4)
      }
  })

  it.each(ids)('names every start of the picker on %s', (route) => {
    for (const { name, at } of routeStops(circuits[route])) {
      const { start } = best({ km: 5 }, { keep: { route, startM: at } })
      expect(start).toEqual({ at, name, offsetM: 0 })
      expect(placeText(start)).toBe(name)
    }
  })

  it('always tells how far a point is from its place', () => {
    const { city, long } = circuits
    const startM = routeStops(city).find((s) => s.name === 'Medienhafen')!.at
    const { finish } = best({ km: 5 }, { keep: { route: 'city', startM } })
    expect(placeText(finish)).toBe('57 m vor Golzheim')
    expect(placeText(coursePoint(city, 40))).toBe('40 m hinter Burgplatz')
    expect(placeText(coursePoint(city, 3 * city.length - 40))).toBe('40 m vor Burgplatz')
    expect(placeText(coursePoint(city, city.length - 0.4))).toBe('Burgplatz')
    expect(placeText(coursePoint(long, 11100))).toBe('1,3 km vor Rheindeich Gellep')
  })
})

describe('choices of the rider', () => {
  it('stays within the city', () => {
    expect(suggestRoutes({ km: 25 }, { pace, region: 'paderborn' }).map((r) => r.route)).toEqual([
      'haxterberg',
      'seentour',
    ])
    const berlin = suggestRoutes({ km: 9 }, { pace, region: 'berlin' })
    expect(berlin.map((r) => r.route)).toEqual(['havel'])
    const local = suggestRoutes({ km: 22 }, { pace, region: 'duesseldorf' })
    expect(local[0].route).toBe('grafenberg')
    expect(local.map((ride) => ride.route).sort()).toEqual(['city', 'grafenberg', 'long', 'north'])
  })

  it('never replaces a chosen course or start, even if others fit better', () => {
    const keep = Object.freeze({ route: 'city' as const, startM: 5000 })
    const rides = suggestRoutes({ km: 37 }, { pace, region: 'berlin', keep })
    expect(rides).toHaveLength(1)
    expect(rides[0]).toMatchObject({ route: 'city', start: { at: 5000 } })
  })

  it('follows the usual pace for time wishes only', () => {
    expect(best({ minutes: 60 }, { pace: 0.5 }).km).toBe(30)
    expect(best({ km: 30 }, { pace: 0.5 }).minutes).toBe(60)
    const place = (p: number) => suggestRoutes({ km: 30 }, { pace: p }).map((r) => [r.route, r.finish])
    expect(place(0.2)).toEqual(place(0.8))
  })

  it.each([0, -5, NaN, Infinity])('has no suggestion for the value %s', (value) => {
    expect(suggestRoutes({ km: value }, { pace })).toEqual([])
    expect(suggestRoutes({ minutes: value }, { pace })).toEqual([])
    expect(suggestRoutes({ km: 20 }, { pace: value })).toEqual([])
  })

  it('has no suggestion beyond the limits of the profile or for a broken start', () => {
    expect(suggestRoutes({ km: 500.1 }, { pace })).toEqual([])
    expect(suggestRoutes({ minutes: 721 }, { pace })).toEqual([])
    expect(suggestRoutes({ km: 20 }, { pace, keep: { route: 'city', startM: NaN } })).toEqual([])
  })
})
