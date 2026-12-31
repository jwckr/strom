import type { Plant } from '../trees'
import { offset, Path, seeded } from '../world/path'
import type { Field } from './field'
import { surface } from './groundContact'

// Green verge between Knittkuhler Straße and the fields. Estimated axis
// under the hedge, Geobasis NRW DOP 351/5681 (7 April 2025).
const edge = new Path(
  [
    [7386.6, -4246.4],
    [7377.9, -4270.8],
    [7367.3, -4299.1],
    [7358, -4322.5],
    [7350.3, -4341.1],
    [7341.5, -4360.2],
    [7330.7, -4378.7],
    [7317.9, -4395.6],
    [7300.8, -4413.6],
  ].map(([x, z]) => ({ x, z, y: 0 })),
  false,
)
const vergeRadius = 4.8
const spacing = 2.45

export function grassyBank(x: number, z: number) {
  return (
    x > 7295 && x < 7392 && z > -4419 && z < -4241 && edge.project({ x, z }).separation <= vergeRadius
  )
}

export function knittkuhlHedge(field: Field) {
  const land = surface(field)
  const random = seeded(14568)
  const plants: Plant[] = []
  // The first field has an open grassy margin. Low growth starts before
  // the existing taller crowns, which already follow the DOM1 maxima.
  for (let s = 33; s < edge.length; s += spacing * (0.8 + 0.4 * random())) {
    const { x, z } = offset(edge.at(s), (random() - 0.5) * 1.8)
    const height = (s < 60 ? 0.8 : 1.15) + random() * 0.82
    const { y, dx, dz } = land(x, z)
    plants.push({ x, z, kind: 'bush', height, y: y - 0.08 - 0.12 * height * Math.hypot(dx, dz) })
  }
  return plants
}
