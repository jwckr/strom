import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dataBands, leaning, strip } from './dataLanes'
import { refit } from './lanePage'
import { measure } from './lanes'
import { reportLayout, reportSize } from './reportLayout'

const css = readFileSync(new URL('./data-page.css', import.meta.url), 'utf8').replace(
  /\/\*.*?\*\//gs,
  '',
)
/** Reads a length such as `max(12px, calc(var(--u) * 17))` from the last rule with this selector. */
function length(selector: string, property: string, u: number) {
  let found: string | undefined
  for (const [, names, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (names.trim() === selector)
      found = body.match(new RegExp(`(?:^|[\\s;])${property}:([^;]+)`))?.[1] ?? found
  if (!found) throw new Error(`${selector} has no ${property}`)
  const scaled = Number(found.match(/var\(--u\) \* ([\d.]+)/)?.[1] ?? 0) * u
  return Math.max(Number(found.match(/max\(([\d.]+)px/)?.[1] ?? 0), scaled)
}

const wide = [
  [1440, 760],
  [1440, 830],
  [1280, 643],
  [1170, 660],
  [1600, 900],
  [1920, 1080],
  [1024, 768],
  [1024, 600],
  [1180, 820],
  [1366, 600],
] as const
const upright = [
  [390, 844],
  [320, 640],
  [600, 900],
  [768, 1024],
  [844, 390],
] as const
const cases = [...wide, ...upright].flatMap(([w, h]) => [0, 1, 2].map((big) => [w, h, big] as const))

/** Text at the left end of a lane, from the font sizes in the stylesheet. Buttons have line height 1.25. */
function text(width: number, height: number, big: number, lane: number) {
  const size = reportSize(measure(width, height))
  const { u, narrow } = size
  const layout = reportLayout(size, big)
  const label = Math.max(13, 18 * u) * 1.25
  const pressed = ".lane-value[aria-pressed='true'] strong"
  const box = layout.values[lane]
  const bottom = box.top + box.height
  let tall: number
  if (lane === big) {
    const digits = length(narrow ? '.report[data-narrow] ' + pressed : pressed, 'font-size', u)
    const summary = length('.lane-value em', 'font-size', u)
    tall = label + 0.95 * digits + 1.55 * summary
  } else tall = narrow ? Math.max(label, 30 * u) : label + 44 * u
  return { size, layout, top: bottom - tall, bottom }
}

describe('ride report', () => {
  it.each(wide)(
    'keeps the top tick clear of the legend and the right edge at %i × %i',
    (width, height) => {
      const size = reportSize(measure(width, height))
      for (const big of [0, 1, 2]) {
        const { rows, legendTop } = reportLayout(size, big)
        const y = rows.bases[big] - rows.heights[big]
        const room = 10 + 34 * Math.max(size.u, 0.86)
        expect(leaning(rows, rows.to, y) + room).toBeLessThanOrEqual(width + 0.01)
        expect(y - legendTop).toBeGreaterThanOrEqual(42)
      }
    },
  )
  it.each(cases)('keeps the lanes out of the values at %i × %i with lane %i', (width, height, big) => {
    for (const lane of [0, 1, 2]) {
      const { size, layout, top, bottom } = text(width, height, big, lane)
      const { rows } = layout
      // Every lane at the top of its scale, as the painter gets it.
      const bands = dataBands(size, rows, (k, x) =>
        x < rows.from ? 0 : rows.heights[k] - strip(rows, k, size.u),
      )
      const end = size.narrow ? 0 : rows.from
      bands.forEach(({ left, right }, k) => {
        for (let i = 0; i < left.length; i += 2) {
          if (left[i] > end) continue
          const clear = Math.max(left[i + 1] - bottom, top - right[i + 1])
          expect(clear, `value ${lane}, band ${k}`).toBeGreaterThan(size.narrow ? 0.5 : 3)
        }
      })
      if (lane) expect(top - rows.bases[lane - 1]).toBeGreaterThan(size.narrow ? 0.5 : 3)
    }
  })

  it.each(wide)(
    'leaves room between the map credit and the measurements at %i × %i',
    (width, height) => {
      const size = reportSize(measure(width, height))
      const { u } = size
      const map = length('.report-map', 'top', u) + length('.report-map', 'height', u)
      // The credit starts 3 px below the map: 9 px type with line height 1.5.
      for (const big of [0, 1, 2])
        expect(reportLayout(size, big).legendTop).toBeGreaterThanOrEqual(map + 3 + 13.5)
    },
  )

  it.each(wide.flatMap(([width, height]) => [0, 1, 2].map((big) => [width, height, big])))(
    'ends the heading above power at %i × %i on lane %i',
    (width, height, big) => {
      const { size, layout, top } = text(width, height, big, 0)
      const { u } = size
      const px = (selector: string, property: string) => length(selector, property, u)
      const heading =
        px('.report-head', 'top') +
        32 +
        px('.report-head h1', 'margin-top') +
        0.95 * px('.report-head h1', 'font-size') +
        px('.report-status', 'margin') +
        13 * 1.57 +
        px('.report .dash-metrics', 'margin') +
        1.05 * px('.report .dash-metrics dd', 'font') +
        1.3 * px('.report .dash-metrics dt', 'font-size') +
        px('.ride-sections', 'margin-top') +
        34 +
        px('.section-row', 'margin') +
        36
      // A climb has up to four facts: its own, two references and the rides that were left out.
      const facts = 1.6 * px('.section-facts p', 'font-size') * (layout.flat ? 1 : 4)
      expect(heading + facts).toBeLessThan(top)
      expect(px('.report-head h1', 'margin-top')).toBeGreaterThan(12)
    },
  )

  it('shows why a drawing must not be stretched to a window that has changed meanwhile', () => {
    const old = measure(1440, 830)
    const { top, bottom, layout } = text(1440, 830, 0, 0)
    const { rows } = layout
    const drawn = (rows.bases[0] - strip(rows, 0, old.u)) * (760 / 830)
    expect(drawn).toBeGreaterThan(top)
    expect(drawn).toBeLessThan(bottom)
    expect(refit(old, 1440, 760)).toEqual(measure(1440, 760))
    expect(refit(old, 1440, 830)).toBe(old)
  })
})
