import type { Field } from '../grafenberg/field'
import { point as p, site } from '../grafenberg/site'

// Excavation at the junction, OSM 1060098276 and DOP 2025. The worksite
// touches the smoothed bend, so the hoarding follows a 4.35 m inset.
const perimeter = [
  [2198.1, -2339.2],
  [2213.7, -2325.4],
  [2221.3, -2323.4],
  [2225.5, -2324.8],
  [2281.7, -2372],
  [2283.5, -2378.7],
  [2281.7, -2384.2],
  [2257.4, -2410],
]
const canal = [
  [2128.6, -2324.8],
  [2137.9, -2339.9],
]

export function junction({ ground }: Field) {
  const centre = p(2222, 0, -2350)
  const { frame, trim, finish } = site('Mörsenbroicher Ei', centre, 0, 925, 315)
  for (const [i, [x, z]] of perimeter.entries()) {
    const [u, v] = perimeter[(i + 1) % perimeter.length]
    const length = Math.hypot(u - x, v - z)
    const n = Math.ceil(length / 2.5),
      w = length / n
    const heading = Math.atan2(z - v, u - x)
    for (let k = 0; k < n; k++) {
      const a = x + ((k + 0.5) * (u - x)) / n,
        b = z + ((k + 0.5) * (v - z)) / n
      const top = Math.max(13.45, ground(a, b) + 2.13)
      const at = (h: number) => p(a - centre.x, h, b - centre.z)
      frame.box(at(top / 2 + 2.5), w + 0.024, top - 5, 0.12, heading, k % 2 ? 0x72838a : 0x85969a)
      trim.box(at(top), w + 0.06, 0.087, 0.17, heading, 0xc3c6bd)
      trim.box(at(top - 0.42), w * 0.94, 0.14, 0.139, heading, k % 2 ? 0xf0ebe0 : 0xc5533f)
    }
  }
  const [[x, z], [u, v]] = canal
  function at(i: number, h: number) {
    const east = x + (u - x) * i,
      south = z + (v - z) * i
    return p(east - centre.x, Math.max(11.22, ground(east, south)) + h, south - centre.z)
  }
  for (let i = 0; i < 14; i++) {
    const a = i / 14,
      b = (i + 1) / 14
    frame.beam(at(a, -1.7), at(b, -1.7), 0.23, 0x939183, false)
    frame.box(at((a + b) / 2, -2.36), 1.4, 5.08, 0.52, Math.atan2(z - v, u - x), 0x959494)
    for (const h of [0.44, 0.82, 1.22]) trim.beam(at(a, h), at(b, h), 0.044, 0x565e5e)
    trim.beam(at(a, 0), at(a, 1.22), 0.056, 0x515859)
  }
  return finish()
}
