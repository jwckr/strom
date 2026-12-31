import { circuits } from '../world/course'
import type { XYZ } from '../world/path'
import { eastSteps, westSteps } from './stadiumSteps'

// At tight turns the riding line cuts inside the shared OSM node. Keep
// that node and join only the surveyed branches, never nearby dead ends.
// Keys are the original endpoints in sites.streets, in scene metres.
// Intermediate points follow OSM. Stations on the smoothed line are estimates.
const point = (x: number, z: number) => ({ x, z, y: 0 })
function join(station: number) {
  const { x, z } = circuits.grafenberg.position(station)
  return point(x, z)
}

// landscape.py excludes an entire way even if the ride takes just part
// of it. Restore the unused legs up to the shared nodes in itinerary.CLIPS.
const starts = new Map<string, XYZ[]>([
  ['2313.8,-1892.6', [join(636)]], // Hansaplatz
  ['2270.4,-1750.6', [join(765), point(2308.7, -1755.1), point(2289.6, -1753)]], // Sybelstraße
  ['2658.9,-1470.9', [join(1292)]], // Hallbergstraße at Mathildenstraße
  ['2612.6,-1392.2', [join(1375), point(2610.3, -1401.1), point(2612.3, -1396.2)]], // 1017644205
  ['2439.4,-1251.6', [join(1619)]],
  ['2390.1,-1140.7', [join(1738), point(2385.5, -1158.2)]], // 145342552
  // 145342556 crosses the riding line between the two paths at the exit.
  ['2411.6,-1153.4', [point(2390.1, -1140.7), point(2401.8, -1147.2), point(2409, -1151.7)]],
  ['2375.7,-1106.3', [join(1785), point(2422.3, -1141.9), point(2378.2, -1112.1)]], // Faunastraße
  // Waldstraße: short footway 695726404 and the steps up to the tracks.
  ['3835,-3708.4', [point(3821.7, -3708.3), westSteps[0]]],
])
const ends = new Map<string, XYZ[]>([
  ['2541.1,-1763', [join(983)]], // Sybelstraße at Im Rottfeld
  ['2612.2,-1420.1', [join(1364)]],
  ['2549.3,-1381.9', [join(1437)]],
  ['2534.2,-1326.6', [join(1487)]],
  ['2375.7,-1207.5', [join(1691)]], // Both paths share node 253363730.
  ['2465.4,-1172.4', [join(1815)]], // Faunastraße at Tiergartenstraße
  // Gerricusstraße continues from the eastern aisle past the western
  // one to the bend by the Pillebach. Both aisle ends are OSM nodes.
  ['6605.6,-871.9', [point(6585.4, -867.8), join(9563)]],
  // Steps between footways 695726402 and 695726403 at Rather Waldstadion.
  ['3875.2,-3693.4', eastSteps.slice(1)],
  // OSM 1445415861: the short track from gate 1736632444 to the Boskampweg.
  ['3764.8,-3086.7', [point(3768.4, -3087.7)]],
])

const key = (p: XYZ) => `${p.x},${p.z}`

export function parkJunctions(nodes: XYZ[]) {
  const start = starts.get(key(nodes[0]))
  if (start) nodes.unshift(...start)
  const end = ends.get(key(nodes[nodes.length - 1]))
  if (end) nodes.push(...end)
}
