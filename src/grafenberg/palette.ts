import type { BufferGeometry } from 'three'

/** TWN1 splits surfaces at every seam in the atlas. Recover adjoining
 * faces from oppositely wound edges in space, never from a shared point.
 * Ignore ambiguous edges (e.g. at party walls) and coincident back faces. */
export function shells({ attributes: { position: p, normal: n } }: BufferGeometry) {
  const adjacent = new Int32Array(p.count).fill(-1)
  const parent = new Int32Array(p.count / 3)
  function find(i: number): number {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const vertices = new Map<string, number>()
  function vertex(i: number) {
    const key =
      Math.round(p.getX(i) * 1000) +
      ',' +
      Math.round(p.getY(i) * 1000) +
      ',' +
      Math.round(p.getZ(i) * 1000)
    let id = vertices.get(key)
    if (id === undefined) {
      id = vertices.size
      vertices.set(key, id)
    }
    return id
  }
  const edges = new Map<number, number>()
  for (let i = 0; i < p.count; i += 3) {
    parent[i / 3] = i / 3
    let a = vertex(i + 2)
    for (let j = i; j < i + 3; j++) {
      const b = vertex(j)
      const key = Math.min(a, b) * p.count + Math.max(a, b)
      const first = edges.get(key)
      // Signed start of the directed edge, 1-based. Pair only the first two faces.
      const start = j === i ? i + 2 : j - 1
      if (first === undefined) edges.set(key, (a < b ? 1 : -1) * (start + 1))
      else if (first !== 0) {
        edges.set(key, 0)
        const k = Math.abs(first) - 1
        if (
          first > 0 !== a < b &&
          n.getX(i) * n.getX(k) + n.getY(i) * n.getY(k) + n.getZ(i) * n.getZ(k) > -0.98
        ) {
          parent[find(i / 3)] = find(Math.floor(k / 3))
          adjacent[start] = k
          adjacent[k] = start
        }
      }
      a = b
    }
  }
  return { adjacent, group: (i: number) => find(i / 3) }
}

// Use interior samples to avoid picking up the next photograph at a seam.
// Weight by photographed area and brightness so an occluded return cannot
// turn a pale plaster house into a brick building. Roofs vote separately.
export function palette(
  g: BufferGeometry,
  pixels: Uint8ClampedArray,
  size: number,
  group = shells(g).group,
) {
  const { uv, normal: n } = g.attributes
  const hues = new Map<number, { r: number; g: number; b: number; weight: number }>()
  const key = (i: number) => group(i) * 2 + Number(Math.abs(n.getY(i)) > 0.015)
  for (let i = 0; i < n.count; i += 3) {
    const area = Math.abs(
      (uv.getX(i + 1) - uv.getX(i)) * (uv.getY(i + 2) - uv.getY(i)) -
        (uv.getY(i + 1) - uv.getY(i)) * (uv.getX(i + 2) - uv.getX(i)),
    )
    if (!area) continue
    const id = key(i)
    const hue = hues.get(id) ?? { r: 0, g: 0, b: 0, weight: 0 }
    hues.set(id, hue)
    for (let a = 1; a < 6; a++)
      for (let b = 1; b < 7 - a; b++) {
        const c = 7 - a - b
        const x = Math.floor((size * (a * uv.getX(i) + b * uv.getX(i + 1) + c * uv.getX(i + 2))) / 7)
        const y = Math.floor((size * (a * uv.getY(i) + b * uv.getY(i + 1) + c * uv.getY(i + 2))) / 7)
        const j = 4 * (x + y * size),
          red = pixels[j],
          green = pixels[j + 1],
          blue = pixels[j + 2]
        if (red < 42 || green > red + 9 || blue > red + 36) continue
        const w = area * (red / 255) ** 2
        hue.r += red * w
        hue.g += green * w
        hue.b += blue * w
        hue.weight += w
      }
  }
  return (i: number) => {
    const h = hues.get(key(i))
    if (!h?.weight) return
    return { red: h.r / h.weight, green: h.g / h.weight, blue: h.b / h.weight }
  }
}
