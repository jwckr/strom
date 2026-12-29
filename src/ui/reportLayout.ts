import { laneRows, type Rows } from './dataLanes'
import { lean, type Size } from './lanes'

/** In a short window keep enough room for the enlarged measurement and scroll the
 * sheet, never compress a curve into the value above it. */
export function reportSize(size: Size): Size {
  const { width, height } = size
  const narrow = size.narrow || width < 960
  const u = narrow ? Math.max(0.6, Math.min(1.5, width / 540, height / 1030)) : size.u
  return { width, u, narrow, height: Math.max(height, Math.ceil((narrow ? 1030 : 900) * u)) }
}

/** Too narrow for the design at its smallest scale, as on a tablet held sideways. No Mac window
 * from 1120 px on is, so its layout stays as it was. */
export const isTight = ({ width, u, narrow }: Size) => !narrow && width < 1590 * u

/** The furthest end of the lanes at which `lane` with its lean still ends `room` before the edge. */
export const leaningEnd = (rows: Rows, lane: number, width: number, room: number) =>
  width - room - lean * (rows.base - rows.bases[lane] + rows.heights[lane])

export type ReportLayout = {
  rows: Rows
  /** Line above the lanes with the other measurements. Starts below the credit of the map. */
  legendTop: number
  /** Boxes of the values at the left end. The text stands on the lower edge of its box. */
  values: { top: number; height: number }[]
  /** The facts of a section share one line, because several would reach the large value. */
  flat: boolean
  /** The 3D button stands below a smaller map instead of beside it. */
  tight: boolean
}

/** Everything in the ride report that has to keep clear of the lanes on the canvas. */
export function reportLayout(size: Size, big: number): ReportLayout {
  const { u, width, height, narrow } = size
  // Leave the legend its real button height plus half a tick label. It cannot
  // shrink with the desktop design after the type reaches its minimum size.
  const legendGap = narrow || big !== 0 ? 36 * u : Math.max(43, 39 * u)
  const top = narrow ? 520 * u : Math.max((big ? 514 : 470) * u, 404 * u + 17 + legendGap)
  const rows = laneRows(size, big, top, height - 58 * u)
  const tight = isTight(size)
  // The numbers of the axis stand behind the end of the chosen lane.
  rows.to = Math.min(
    rows.to,
    leaningEnd(rows, 0, width, 12 * u),
    leaningEnd(rows, big, width, 10 + 34 * Math.max(u, 0.86)),
  )
  const values = rows.bases.map((base, lane) => {
    const h = rows.heights[lane]
    // On phones the values stand above their lane, otherwise above the strip that runs below them.
    if (narrow) {
      const room = (lane === big ? 104 : 44) * u
      return { top: base - h - room, height: room - 3 * u }
    }
    return { top: base - h - 10 * u, height: h - (lane === big ? 12 : 1) * u }
  })
  return {
    rows,
    legendTop: rows.top - legendGap,
    values,
    flat: narrow || big > 0 || u < 1.3,
    tight,
  }
}
