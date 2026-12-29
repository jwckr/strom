import type { Size } from './lanes'

/**
 * Fit the rider between the rotation controls and the shirts. The narrow
 * header also appears on small landscape screens, where putting the whole
 * studio above the titles would leave no room for the bike.
 */
export function studioLayout({ width, height, u, narrow }: Size, rowTop: number) {
  const stacked = narrow && height >= width
  const compact = !stacked && (width < 1530 * u || height < 810 * u)
  // The actual shirt controls still work as text if the photos do not fit.
  const textOnly = stacked ? height < 540 : compact && (height < (narrow ? 395 : 448) || width < 540)
  const copy = {
    bottom: height - rowTop + (textOnly ? 21 : 126) * u,
    height: (stacked ? 208 : compact ? (textOnly ? 180 : 222) : 286) * u,
  }
  const controlsBottom = copy.bottom + copy.height + 6 * u
  // Leave the bottom left corner to all seven jerseys even when the bike
  // turns broadside. Compact layouts place the whole rack below the wheel.
  const hanger = (compact || stacked ? 116 : 106) * u
  const left = stacked ? 0 : compact ? width * 0.54 : 1000 * u
  const right = stacked ? width : width - (compact ? 30 : 25) * u
  const top = stacked ? 124 * u : compact ? (narrow ? 126 : 94) * u + 42 : 165 * u
  const bottom = stacked ? height - controlsBottom - 40 : rowTop - (compact && !textOnly ? 102 : 10) * u
  // During a resize a nearly empty slot used to put the camera behind
  // its 24 m far plane. The studio needs at least 3.3/22 of the viewport.
  const minSpan = height * 0.155
  const frame = {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: Math.max(right - left, minSpan),
    height: Math.max(bottom - top, minSpan),
  }
  return { stacked, compact, textOnly, hanger, copy, controlsBottom, frame }
}
