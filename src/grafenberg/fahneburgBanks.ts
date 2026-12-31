import type { Circuit } from '../world/course'
import { clamp, mix } from '../world/path'
import { apronRise, columns, west } from './fahneburgBanks.json'

const step = 2
const halfLength = 110
const halfWidth = 24
// Modelled offsets from the riding line. Leave a centimetre of tolerance
// at the 4.9 m bed for projection from the straight survey strip.
const bed = 4.91
const pavingStart = 5.1
const apron = 7.8 // streetLife.ts
const garden = 8.5 // fahneburg.ts

function fade(t: number) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

/** The footpath and the gardens sit on separate terraces. Keep the original
 * road bed and the paved parking strip, including the reach of the slanted
 * mesh edges. Fade back to the district survey over the outer 4 and 10 m. */
export function fahneburgBanks(course: Circuit, ground: (x: number, z: number) => number) {
  const centre = course.at(5250)
  const { dx, dz } = centre
  function lateral(x: number, z: number, along: number) {
    const p = course.at(5250 + along)
    return (z - p.z) * p.dx - (x - p.x) * p.dz
  }
  const heights = columns.map(([north, ...cm], i) => {
    const x = west + i * step
    return cm.map((value, j) => {
      const z = north + j * step
      const along = (x - centre.x) * dx + (z - centre.z) * dz
      const side = lateral(x, z, along)
      const ends = fade((halfLength - Math.abs(along)) / 10)
      // The left verge ends at 4.4 m. Start rising a mesh edge farther out.
      if (side < 0) return mix(ground(x, z), value / 100, ends * fade((-side - 6.3) / step))

      // Join the existing road bed to the median DGM height at the edge
      // of the parking strip. Keep the 3 m paving panels clear of the slope.
      if (side >= 9.5 + step && ends === 1) return value / 100
      const level = ground(x + side * dz, z - side * dx)
      const fraction = (clamp(side, pavingStart, garden) - pavingStart) / (apron - pavingStart)
      const paving = level + (0.09 + apronRise / 100) * fraction
      const target = mix(paving, value / 100, fade((side - 9.5) / step))
      return mix(ground(x, z), target, ends)
    })
  })

  return (x: number, z: number) => {
    if (x < west || x >= west + step * (columns.length - 1)) return ground(x, z)
    const along = (x - centre.x) * dx + (z - centre.z) * dz
    if (Math.abs(along) >= halfLength) return ground(x, z)
    const side = lateral(x, z, along)
    if (Math.abs(side) >= halfWidth || Math.abs(side) <= bed) return ground(x, z)

    // Same NW–SE diagonal as terrain.ts, including between vertices at
    // tree roots and on the upper path. Columns start at different z.
    const u = (x - west) / step,
      v = z / step
    const i = Math.floor(u),
      j = Math.floor(v)
    const a = u - i,
      b = v - j
    const left = j - columns[i][0] / step
    const right = j - columns[i + 1][0] / step
    const nw = heights[i][left],
      se = heights[i + 1][right + 1]
    const other = a > b ? heights[i + 1][right] : heights[i][left + 1]
    const height = nw * (1 - Math.max(a, b)) + se * Math.min(a, b) + other * Math.abs(a - b)
    const weight =
      fade((halfLength - Math.abs(along)) / step) *
      fade((halfWidth - Math.abs(side)) / 4) *
      fade((Math.abs(side) - bed) / 0.25)
    return weight === 1 ? height : mix(ground(x, z), height, weight)
  }
}
