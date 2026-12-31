import type { Field } from './field'

/** Interpolate the actual NW–SE triangles of the two-metre roadside mesh.
 * The underlying continuous DGM sampler can be several cm off the visible bank. */
export function surface({ ground }: Pick<Field, 'ground'>) {
  const samples = new Map<number, number>()
  function vertex(x: number, z: number) {
    const key = x * 65536 + z
    let y = samples.get(key)
    if (y === undefined) {
      y = ground(x, z)
      samples.set(key, y)
    }
    return y
  }
  return (x: number, z: number) => {
    const a = 2 * Math.floor(x / 2),
      b = 2 * Math.floor(z / 2)
    const nw = vertex(a, b),
      se = vertex(a + 2, b + 2)
    const east = x - a > z - b
    const corner = east ? vertex(a + 2, b) : vertex(a, b + 2)
    const dx = (east ? corner - nw : se - corner) / 2,
      dz = (east ? se - corner : corner - nw) / 2
    return { y: nw + (x - a) * dx + (z - b) * dz, dx, dz }
  }
}
