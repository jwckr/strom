import { laneRows, type Rows } from './dataLanes'
import { clamp, type Size } from './lanes'
import { isTight, leaningEnd } from './reportLayout'

/** An upright tablet is as wide as a design at a larger scale, but not tall enough for its lanes. */
export function trendSize(size: Size): Size {
  const { height, narrow } = size
  return narrow ? { ...size, u: clamp(height / 1030, 0.6, size.u) } : size
}

export type TrendLayout = {
  rows: Rows
  /** Height of the cards at the lower edge. */
  film: number
  /** Distance of the hint from the lower edge. */
  hint: number
  /** The hint has a line of its own, because the other figures need the whole width. */
  tight: boolean
  /** Two lines for the other figures instead of one that scrolls sideways as on phones. */
  upright: boolean
}

/** Everything in the dashboard that has to keep clear of the lanes on the canvas. */
export function trendLayout(size: Size, big: number): TrendLayout {
  const { u, width, height, narrow } = size
  const tight = isTight(size)
  const upright = narrow && width >= 680
  // The two rows of buttons above the lanes are 34 px tall at any scale.
  const top = narrow ? 288 * u : Math.max((tight ? 216 : 196) * u, 110 * u + 68)
  const foot = upright ? 124 : narrow ? 106 : tight ? 140 : 78
  // A short landscape window needs space for a two-line summary as well
  // as the number itself. Crop the thumbnails first.
  const film = narrow ? 150 * u : clamp(height - top - (foot + 380) * u, 132 * u, 196 * u)
  const rows = laneRows(size, big, top, height - film - foot * u)
  // The upper lanes lean towards the right edge, where the latest rides are.
  if (upright) rows.to = leaningEnd(rows, 0, width, 12 * u)
  return { rows, film, hint: film + 14 * u + (tight ? 36 : 0), tight, upright }
}

/** Highest point of a chosen lane. In upright windows the numbers above it reach the summary. */
export const peakRoom = (rows: Rows, lane: number, { u, narrow }: Size) => {
  const h = rows.heights[lane]
  return narrow ? Math.max(0, Math.min(h * 0.84, h - 36 * u)) : h * 0.84
}
