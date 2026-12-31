import type { Group, MeshStandardMaterial } from 'three'
import type { Circuit } from '../world/course'
import { offset } from '../world/path'
import type { Field } from './field'
import { PathSurface, terrainProjector } from './paths'
import { flachsmarkt, footwayTint } from './flachsmarkt'
import { islandCrossings } from './islandCrossings'
import { tramFork } from './tramFork'

// Floated centre lines in streets.json run alongside the cycleway at the
// stops. Connect the two asphalt strips under the rails. Outer pavement
// edges in metres to the left of the rider, interpolated from the outer
// track plus its verge. Checked against DOP 348/5678 and 349–350/5678.
const shoulders = [
  [
    [3767, 10.4],
    [3775, 8.5],
    [3790, 8.1],
    [3815, 8.1],
    // The projected crossing takes over where the two tracks curve away.
    [3825, 7.3],
  ],
  [
    [8375, 3.8],
    [8380, 4.2],
    [8390, 7.1],
    [8400, 8.3],
    [8415, 8.1],
    [8430, 7.5],
    [8450, 8.3],
    [8460, 6.7],
    [8472, 4.1],
  ],
  [
    [8641, 4.1],
    [8650, 8.1],
    [8660, 10.6],
    [8665, 10.8],
    [8675, 10],
    [8690, 8.5],
    [8705, 8],
    [8720, 8.4],
    [8734, 4.1],
  ],
]

export function trackBed(
  course: Circuit,
  field: Field,
  road: { root: Group; asphalt: MeshStandardMaterial; junction?: { paving: MeshStandardMaterial } },
) {
  // Below the 66 mm rail heads, above the 54 mm path layer. Project on
  // every crease just as for the side streets, including at the far kerb.
  const bed = new PathSurface(4, 0.058)
  const project = terrainProjector(field)
  tramFork(project, bed)
  const stones = new PathSurface(3, 0.058)
  flachsmarkt(project, bed, stones)
  for (const profile of shoulders) {
    for (let i = 1; i < profile.length; i++) {
      const [from, left] = profile[i - 1],
        [to, right] = profile[i]
      const n = Math.ceil((to - from) / 2)
      const row = (t: number) => {
        const p = course.at(from + (to - from) * t, 3.8)
        return [offset(p, -left + (left - right) * t), offset(p, -3)]
      }
      let [a, b] = row(0)
      for (let j = 1; j <= n; j++) {
        const [d, c] = row(j / n)
        project([a, b, c, d], bed)
        a = d
        b = c
      }
    }
  }
  const tracks = bed.build(road.root, road.asphalt, 'Gleisbett')
  if (!road.junction) return tracks
  const crossings = islandCrossings(project, road.root, road.asphalt, road.junction.paving)
  const square = stones.build(road.root, road.junction.paving, 'Neusser Tor', footwayTint(course))
  return (x: number, z: number) => {
    tracks?.(x, z)
    square?.(x, z)
    for (const update of crossings) update(x, z)
  }
}
