import { circuits, type RouteId } from '../world/course'

/** Edit of the film behind the welcome page, in seconds. tools/welcome/cut.mjs joins it from the same
 * list, so the maps always show the place that is on the screen. */
export const shotLength = 5.2
export const shotFade = 0.7
const step = shotLength - shotFade

type Shot = { route: RouteId; from: number; place: string }
type City = { name: string; routes: RouteId[]; shots: Shot[] }
const shot = (route: RouteId, from: number, place: string): Shot => ({ route, from, place })
export const cities: City[] = [
  {
    name: 'Düsseldorf',
    routes: ['city', 'north', 'long'],
    shots: [
      shot('city', 9064, 'Altstadt'),
      shot('city', 1574, 'Medienhafen'),
      shot('city', 6146, 'Theodor-Heuss-Brücke'),
      shot('long', 28128, 'Kaiserswerth'),
    ],
  },
  {
    name: 'Berlin',
    routes: ['havel'],
    shots: [
      shot('havel', 4000, 'Grunewald'),
      shot('havel', 11180, 'Grunewaldturm'),
      shot('havel', 8446, 'Große Steinlanke'),
      shot('havel', 18486, 'Heerstraße'),
    ],
  },
]
export const filmLength = cities.reduce((n, c) => n + c.shots.length, 0) * step

/** What the film shows at a time. It starts right after a dissolve and ends with one. The names
 * change in the middle of each. */
export function filmAt(seconds: number) {
  const time = (((seconds + shotFade / 2) % filmLength) + filmLength) % filmLength
  let index = Math.floor(time / step)
  for (const [i, { shots }] of cities.entries()) {
    if (index < shots.length) return { city: i, shot: index }
    index -= shots.length
  }
  return { city: 0, shot: 0 }
}

/** Outlines of a city's routes in a box of `height`, and the points of its shots. North is up. */
export function outline({ routes, shots }: City, height: number) {
  const tracks = routes.map((id) => circuits[id].sections(circuits[id].length / 420))
  const all = tracks.flat()
  const x0 = Math.min(...all.map((p) => p.x)),
    x1 = Math.max(...all.map((p) => p.x)),
    z0 = Math.min(...all.map((p) => p.z)),
    z1 = Math.max(...all.map((p) => p.z))
  const scale = height / (z1 - z0)
  const put = ({ x, z }: { x: number; z: number }) => ({ x: (x - x0) * scale, y: (z - z0) * scale })
  return {
    width: (x1 - x0) * scale,
    lines: tracks.map(
      (track) =>
        'M' +
        track
          .map(put)
          .map(({ x, y }) => x.toFixed(1) + ' ' + y.toFixed(1))
          .join('L') +
        'Z',
    ),
    points: shots.map(({ route, from }) => put(circuits[route].position(from))),
  }
}
