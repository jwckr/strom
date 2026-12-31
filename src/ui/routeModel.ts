import { datum } from '../paderborn-course'
import { waterLevelNHN as berlinLevel } from '../havel-course'
import { waterLevelNHN } from '../long-course'
import { circuits, type Circuit } from '../world/course'
import type { XYZ } from '../world/path'

export { routeStops, type Stop } from '../world/stops'

export function elevation(course: Circuit, metres: number) {
  const { y, z } = course.position(metres)
  if (course.region === 'paderborn') return y + datum
  return (
    y + (course.region === 'berlin' ? berlinLevel(z) : course.id === 'long' ? waterLevelNHN(z) : 27.7)
  )
}

function shape(points: readonly XYZ[], hop = 1) {
  let path = ''
  for (let i = 0; i < points.length; i += hop) {
    const p = points[i]
    path += (i ? 'L' : 'M') + Math.round(p.x) + ' ' + Math.round(p.z)
  }
  return path
}
// The local bank datasets overlap in Golzheim. Join there, then continue both outer
// tangents schematically beyond the modelled area so the Rhine flows off the page.
export function atlasRiver() {
  const join = (bank: 'eastBank' | 'westBank') => [
    ...circuits.long.geography[bank].filter((p) => p.z < -2000),
    ...circuits.city.geography[bank].filter((p) => p.z >= -2000),
  ]
  const east = shape(join('eastBank')).slice(1)
  const west = shape(join('westBank').reverse()).slice(1)
  return (
    'M-4400 -19600 Q-4500 -16400 -7524 -14960L' +
    east +
    'C-3470 170 -3960 1380 -3570 2700L-2750 5900H-3210L-3950 2700Q-4540 300 -2816 20L' +
    west +
    'Q-4720 -16650 -4750 -19600Z'
  )
}

export function mapGeometry(circuit: Circuit) {
  const { eastBank, westBank, bridges } = circuit.geography
  const p = circuit.sections(Math.max(8, circuit.length / 1300))
  const xs = p.map((p) => p.x),
    zs = p.map((p) => p.z)
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minZ = Math.min(...zs),
    maxZ = Math.max(...zs)
  return {
    river:
      circuit.atlas !== 'duesseldorf' ? '' : shape([...eastBank, ...[...westBank].reverse()], 2) + 'Z',
    bridges: bridges.map((b) => shape(b.points)).join(''),
    line: shape(p) + 'Z',
    cx: (minX + maxX) / 2,
    cy: (minZ + maxZ) / 2,
    width: maxX - minX,
    height: maxZ - minZ,
  }
}

export type ScreenPoint = { x: number; y: number }
type GroundPoint = Pick<XYZ, 'x' | 'z'>

// Rotate the elongated river valley into the available diagonal. Keep all labels in screen pixels.
export function atlasView(
  course: Circuit,
  width: number,
  height: number,
  north: boolean,
  focus?: GroundPoint,
) {
  const compact = height < 310
  const top = compact ? 58 : 94
  const bottom = compact ? 24 : 47
  const padding = width < 500 ? 45 : 109
  const diagonal = Math.atan2(width - padding * 2, Math.max(1, height - top - bottom))
  const bearing = {
    city: 0.11,
    north: 0.54,
    long: 0.54,
    havel: 0.36,
    haxterberg: 0.88,
    grafenberg: 0.93,
    seentour: -0.52,
  }[course.id]
  const angle = north ? 0 : -Math.max(0, Math.min(1.11, diagonal) - bearing)
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const rotate = ({ x, z }: GroundPoint) => ({ x: c * x - s * z, y: s * x + c * z })
  const points = course.sections(32).map(rotate)
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y)
  const xMin = Math.min(...xs),
    xMax = Math.max(...xs),
    yMin = Math.min(...ys),
    yMax = Math.max(...ys)
  const base = Math.min(
    Math.max(100, width - 2 * padding) / (xMax - xMin),
    Math.max(80, height - top - bottom) / (yMax - yMin),
  )
  const scale = focus ? Math.max(base * 2.35, Math.min(width, height) / 1700) : base
  const center = focus ? rotate(focus) : { x: (xMin + xMax) / 2, y: (yMin + yMax) / 2 }
  const dx = width / 2 - center.x * scale,
    dy = (height + top - bottom) / 2 - center.y * scale
  const screen = (p: GroundPoint) => {
    const { x, y } = rotate(p)
    return { x: dx + x * scale, y: dy + y * scale }
  }
  const ground = ({ x, y }: ScreenPoint) => ({
    x: ((x - dx) * c + (y - dy) * s) / scale,
    z: ((y - dy) * c - (x - dx) * s) / scale,
  })
  return {
    width,
    height,
    screen,
    ground,
    angle,
    scale,
    transform: 'matrix(' + [c * scale, s * scale, -s * scale, c * scale, dx, dy].join(' ') + ')',
  }
}
export type AtlasView = ReturnType<typeof atlasView>
