import type { Circuit } from '../world/course'
import { clamp, mix } from '../world/path'

// The road occupies the near bank in the tighter bends. Leave the full
// shoulder in place, but return to the surveyed bed before the far bank.
const riverPadding = 7
const transition = 12
const approach = 3.2
const lawnRadius = 20

/** Whole mapped lawns touching the bridge, including the long ones that
 * continue round the next bend. Coordinates in streets.json are decimetres. */
export function bridgeLawns(course: Circuit) {
  const { from, to } = course.geography.spans[0]
  const bridge = course.at((from + to) / 2)
  return (flat: number[]) => {
    for (let i = 0; i < flat.length; i += 2)
      if ((flat[i] / 10 - bridge.x) ** 2 + (flat[i + 1] / 10 - bridge.z) ** 2 < lawnRadius ** 2)
        return true
    return false
  }
}

// Between the two reaches the road runs well clear of the stream.
export function riverPaddingAt(station: number, regular: number) {
  const gap = Math.min(
    Math.max(2590 - station, station - 2635),
    Math.max(2780 - station, station - 3150),
  )
  if (gap >= transition) return regular
  const t = Math.max(gap, 0) / transition
  return mix(riverPadding, regular, t * t * (3 - 2 * t))
}

/** A survey vertex on the outside of a bend can be nearest to a whole
 * wedge of ground. Use continuous chainage through every joint of the deck. */
export function bridgeGrade(
  station: number,
  deck: { from: number; to: number },
  level: number,
  under: number,
) {
  const d = Math.min(station - deck.from, deck.to - station)
  const t = clamp(d / approach, 0, 1)
  return mix(level, under, t * t * (3 - 2 * t))
}
