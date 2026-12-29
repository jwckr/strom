import { fleet, footprint } from '../../../tools/encounters/bikes'
import { createTraffic } from '../../cycling-life/traffic'
import type { Circuit } from '../course'
import { segments } from '../fallback/segments'

let models: ReturnType<typeof fleet> | undefined

/** Terrain can only veto an approach. Include all of them, including the tail
 * behind a stopped rider and both members of a pair. */
function* approaches(course: Circuit) {
  const sample = createTraffic(course, () => -Infinity)
  let time = 0
  for (let k = 0; k / 10 < course.length; k++) {
    const s = k / 10
    if (!sample(0, 0, time, s).length) continue
    // Starts can be fractional. Hold just inside the 25 cm activation tolerance,
    // before even the first tenth of a metre, without wrapping the player's station.
    const here = Math.max(0, s - 0.2)
    for (let frame = 0; ; frame++) {
      const bikes = sample(0, 0, time + frame / 60, here)
      if (!frame && !bikes.length) throw new Error('Lost activation at ' + s)
      if (!bikes.length) break
      if (frame >= 60 * 60) throw new Error('Unfinished approach at ' + s)
      yield* bikes
    }
    time += 60
  }
}

/** Lateral reservations per surveyed edge for both masts and spectators. */
export function trafficSpace(course: Circuit) {
  const boxes = (models ??= fleet())
  const reach = 8
  const nearby = segments(course.points, reach + 3)
  const rows = course.points.map(() => [] as { left: number; right: number }[])
  for (const a of approaches(course)) {
    const box = footprint(a, boxes[a.style])
    // A whole frame at the fastest approach, plus room for sway between measured poses.
    const length = box.length + 0.25,
      width = box.width + 0.1
    // Use world positions, not a wrapped station. At the fork the opposite lane
    // continues into the previous lap and no longer follows the road profile.
    for (const e of nearby(a.x, a.z)) {
      // Under a bridge the traffic passes on a different level. Include the
      // entire mast down to its buried end, and the full height of the raised flag.
      if (box.top < e.a.y + Math.min(0, e.dy) - 3 || box.bottom > e.a.y + Math.max(0, e.dy) + 4.1)
        continue
      const span = 1 / Math.sqrt(e.inv)
      const dx = e.dx / span,
        dz = e.dz / span
      const c = Math.abs(dx * box.sin + dz * box.cos)
      const t = Math.abs(dx * box.cos - dz * box.sin)
      const x = a.x - e.a.x,
        z = a.z - e.a.z
      const along = dx * x + dz * z
      // Let the box reach across a joint by the full spectator radius
      // plus the planning allowance. The mast check also tests both adjacent rows.
      const end = c * length + t * width + 0.8
      if (along < -end || along > span + end) continue
      const across = dx * z - dz * x
      const half = c * width + t * length
      if (Math.abs(across) > reach + half) continue
      const row = rows[e.index]
      const left = across - half,
        right = across + half
      const overlap = row.find((r) => left <= r.right && right >= r.left)
      if (overlap) {
        overlap.left = Math.min(overlap.left, left)
        overlap.right = Math.max(overlap.right, right)
      } else row.push({ left, right })
    }
  }
  return rows
}
