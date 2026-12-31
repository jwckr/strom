import type { Circuit, RouteId } from './course'
import { wrap } from './path'

// These sections are deliberately limited to sustained climbs. A short
// undulation in the sampled surface shouldn't take over the route profile.
// The start usually matches the start picker, the finish is the surveyed
// crest of the ridden line, which can differ from a landmark's position.
const sections: Record<RouteId, readonly [name: string, from: string | number, to: number][]> = {
  city: [
    ['Rheinkniebrücke', 'Auffahrt Rheinknie', 2877],
    ['Theodor-Heuss-Brücke', 'Auffahrt Nordbrücke', 6366],
  ],
  north: [
    ['Rheinkniebrücke', 'Auffahrt Rheinknie', 2880],
    ['Theodor-Heuss-Brücke', 'Auffahrt Nordbrücke', 10442],
  ],
  long: [
    ['Flughafenbrücke', 'Auffahrt Flughafenbrücke', 5792],
    ['Uerdinger Brücke', 'Auffahrt Uerdingen', 18300],
  ],
  seentour: [],
  haxterberg: [
    ['Michaelstraße und Markt', 'Michaelstraße', 934.33],
    ['Haxterberg', 'Rosentor', 5281.36],
    ['Schloß Hamborn', 'Anstieg Schloß Hamborn', 8536.34],
  ],
  grafenberg: [
    ['Côte de Grafenberg', 'Fahneburgstraße', 6569],
    ['Bergische Landstraße', 'Bergische Landstraße', 13333],
  ],
  havel: [
    ['Havelchaussee', 'Havelchaussee', 7286],
    ['Willi', 'Willi', 11298],
    ['Havelweg', 'Havelweg', 12885],
    ['Angerburger Allee', 16042, 16766],
    ['Heerstraße', 18494, 19218],
  ],
}

export type Climb = Readonly<{
  name: string
  from: number
  to: number
  rise: number
  summit: number
}>

const cache = new WeakMap<Circuit, readonly Climb[]>()

export function climbs(course: Circuit): readonly Climb[] {
  const known = cache.get(course)
  if (known) return known
  const result = sections[course.id].map(([name, place, to]) => {
    const from = typeof place === 'number' ? place : course.splits.find((s) => s.name === place)?.at
    if (from === undefined) throw new Error('Unbekannter Einstieg auf ' + course.title + ' · ' + place)
    const summit = course.position(to).y
    const rise = summit - course.position(from).y
    return { name, from, to, rise, summit }
  })
  cache.set(course, result)
  return result
}

/** Distance on the circuit includes the offset of the chosen start point. */
export function climbAt(course: Circuit, distance: number) {
  const s = wrap(distance, course.length)
  const hill = climbs(course).find((c) => s >= c.from - 1e-6 && s < c.to - 1e-6)
  if (!hill) return
  const at = Math.max(s, hill.from)
  return {
    hill,
    distanceLeft: hill.to - at,
    ascentLeft: Math.max(0, hill.summit - course.position(at).y),
  }
}
