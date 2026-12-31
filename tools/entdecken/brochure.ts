import { circuits } from '../../src/world/course'

type Vertex = [number, number]

/** Simplify in screen space, keeping the start point and any bend visible at
 * the printed size. Only a small outline goes into the product page. */
function thin(path: Vertex[]): Vertex[] {
  const [x, y] = path[0]
  const [a, b] = path[path.length - 1]
  const dx = a - x,
    dy = b - y
  let split = 0,
    greatest = 0.65
  for (let i = 1; i < path.length - 1; i++) {
    const [u, v] = path[i]
    const t = Math.max(0, Math.min(1, ((u - x) * dx + (v - y) * dy) / (dx * dx + dy * dy || 1)))
    const distance = Math.hypot(u - x - dx * t, v - y - dy * t)
    if (distance > greatest) {
      split = i
      greatest = distance
    }
  }
  if (!split) return [path[0], path[path.length - 1]]
  return [...thin(path.slice(0, split + 1)).slice(0, -1), ...thin(path.slice(split))]
}

export function brochure() {
  return [
    circuits.city,
    circuits.north,
    circuits.long,
    circuits.havel,
    circuits.haxterberg,
    circuits.grafenberg,
    circuits.seentour,
  ].map((c) => {
    const points = c.sections(8)
    const xs = points.map((p) => p.x),
      zs = points.map((p) => p.z)
    const left = Math.min(...xs),
      top = Math.min(...zs)
    const width = Math.max(...xs) - left,
      height = Math.max(...zs) - top
    const factor = Math.min(436 / width, 336 / height)
    const path = thin(
      points.map((p) => [
        240 + (p.x - left - width / 2) * factor,
        190 + (p.z - top - height / 2) * factor,
      ]),
    )
    const [x, y] = path[0].map(Math.round)
    return {
      id: c.id,
      name: c.title,
      city: c.cityName,
      km: (c.length / 1000).toFixed(2),
      rise: Math.round(c.ascent),
      x,
      y,
      d:
        'M' +
        path
          .slice(0, -1)
          .map(([x, y]) => Math.round(x) + ' ' + Math.round(y))
          .join('L') +
        'Z',
    }
  })
}
