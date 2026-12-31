import { offset, Path, type Section, type XYZ } from '../world/path'
import { simrockTracks } from './simrock'
import { rails } from './streets.json'

// Match the model allowance used by tools/grafenberg/streets.py and the
// 1.8 m chords in streetLife. This is measured from the axis, not a rail head.
const halfWidth = 1.7
const tracks = rails.map((line) => {
  const nodes = []
  for (let i = 0; i < line.length; i += 2) nodes.push({ x: line[i] / 10, y: 0, z: line[i + 1] / 10 })
  const axis = new Path(new Path(nodes, false).sections(1.8, 1), false)
  return bounds(axis, nodes)
})
// The two off-route extensions project straight between OSM nodes.
for (const axis of simrockTracks) tracks.push(bounds(axis, axis.points))

function bounds(axis: Path, nodes: readonly XYZ[]) {
  const xs = nodes.map((p) => p.x)
  const zs = nodes.map((p) => p.z)
  return {
    axis,
    west: Math.min(...xs),
    east: Math.max(...xs),
    north: Math.min(...zs),
    south: Math.max(...zs),
  }
}

/** Test the whole footprint once at construction, before emitting any parts. */
export function clearOfTracks(p: Pick<XYZ, 'x' | 'z'>, radius: number) {
  const gap = halfWidth + radius
  for (const t of tracks) {
    if (p.x < t.west - gap || p.x > t.east + gap || p.z < t.north - gap || p.z > t.south + gap) continue
    if (t.axis.project(p).separation < gap) return false
  }
  return true
}

/** DOM peaks can belong to a crown overhanging both tracks (DOP 347/5678).
 * Allow for the flared base of a plane tree, or the spread of a low shrub. */
export function treeClearOfTracks([a, b, h]: number[]) {
  const height = h / 10
  return clearOfTracks({ x: a / 10, z: b / 10 }, height * (height < 4 ? 1 : 0.05))
}

/** Cover the roof, fascia and bench with four overlapping discs along the
 * long axis. Do not shift a shelter into the neighbouring carriageway. */
export function shelterClearOfTracks(axis: Section, side: number) {
  const halfPanel = 3.7 / 8
  const radius = Math.hypot(halfPanel, 0.86)
  return [-3, -1, 1, 3].every((i) => clearOfTracks(offset(axis, side, 0, i * halfPanel), radius))
}

/** The mapped footway near 18.91 km crosses both tracks. Turn at the last
 * surveyed vertex before the crossing and retain a short, smooth approach. */
export function walkSections(path: Path) {
  const [start, turn] = path.points
  if (start.x === 3844.6 && start.z === -3708) return new Path([start, turn], false).sections(0.75)
  return path.sections(1.05)
}
