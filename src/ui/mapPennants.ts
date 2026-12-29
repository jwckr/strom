import { clamp } from './lanes'
import type { PinObstacle } from './PartnerPin'

type Point = { x: number; y: number }
const overlap = (a: PinObstacle, b: PinObstacle) =>
  a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]

/** Use the same screen dimensions as route-page.css. Both the tilted sign
 * and its pole must leave the other ring visible. Neither pin moves. */
export function mapPennants(
  start: Point,
  finish: Point | undefined,
  {
    width,
    left = 0,
    u,
    top,
    bottom,
    live,
    combined,
    picker,
  }: {
    width: number
    left?: number
    u: number
    top: number
    bottom: number
    live: boolean
    combined: boolean
    picker?: PinObstacle
  },
) {
  const em = Math.max(15, 24 * u)
  const height = 1.58 * em
  const pole = 26 * u
  const radius = 15 * u
  const ring = ({ x, y }: Point): PinObstacle => [x - radius, y - radius, x + radius, y + radius]
  function sign(p: Point, below: boolean, halfEm: number) {
    const half = halfEm * em
    const right = width - half - 8
    const x = clamp(p.x, Math.min(left + half + 8, right), right)
    const y = p.y + (below ? pole : -pole - height)
    const label: PinObstacle = [x - half, y, x + half, y + height]
    const stem: PinObstacle = [p.x - 2, Math.min(p.y, y), p.x + 2, Math.max(p.y, y + height)]
    const fits =
      y >= top &&
      y + height <= bottom &&
      (!picker || (!overlap(label, picker) && !overlap(stem, picker)))
    return { below, shift: x - p.x, label, stem, fits }
  }
  const slots = [false, true]
  const starts = slots.map((b) => sign(start, b, combined ? 3.5 : live ? 1.72 : 2.25))
  const startRing = ring(start)
  const a = starts.find((s) => s.fits) ?? starts[Number(starts[0].label[1] < top)]
  if (!finish) return { start: a, finish: undefined, obstacles: [startRing, a.label, a.stem] }
  const endRing = ring(finish)
  // Overlapping rings read as one point. Keep the actual distance on its
  // sign, even when there would be room for two opposing poles.
  const together = !live && Math.hypot(start.x - finish.x, start.y - finish.y) < 2 * radius
  const ends = together ? [] : slots.map((b) => sign(finish, b, 3))
  for (const s of starts) {
    if (!s.fits || overlap(s.label, endRing)) continue
    for (const e of ends) {
      if (
        !e.fits ||
        overlap(e.label, startRing) ||
        overlap(s.label, e.label) ||
        overlap(s.stem, e.label) ||
        overlap(e.stem, s.label)
      )
        continue
      return { start: s, finish: e, obstacles: [startRing, endRing, s.label, s.stem, e.label, e.stem] }
    }
  }
  // Keep the flag and distance beside the start when no separate sign
  // fits. Reserve the entire combined sign for the other map annotations.
  const joined = slots.map((b) => sign(start, b, live ? 5.5 : 6.25))
  const single =
    joined.find((s) => s.fits && !overlap(s.label, endRing)) ??
    joined.find((s) => s.fits) ??
    joined[Number(a.below)]
  return { start: single, finish: undefined, obstacles: [startRing, endRing, single.label, single.stem] }
}
