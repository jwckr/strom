import type { Street } from '../twin/facades'
import { netting, render, sash, type Edge, type Wall } from '../twin/relief'
import type { Front } from './facades'

// Düsseldorf in 3D, version 307309404745 (28 Dec 2026), tiles 17/68012/43734 and
// 17/68011/43735–43736. Edge, base and top from TWN1 in scene metres.
// Local x runs from the left in each rectified oblique. Colours, reveals,
// balcony depths and the temporary scaffold are estimates from those photos.
// Footprints cross-checked against NRW DOP 346/5679 and 346/5680 (7 Apr 2025).
// Across the ten faces the minimum clearance to the riding line is 14.64 m.
// The lowest glazing clears the terrain by 1.00 m. The scaffold stays blind.
const red = 0xad3546
const pale = 0xf3ede1
const graphite = 0x46484d
const screen = 0x8c8a86

// The two-axis return of the red corner, seen first on the approach.
// The two lower opening groups are offset slightly in the photograph.
export const avenue: Front[] = [[[2156.5, -2362.06, 2159.79, -2370.19], 11.24, 27.6, red, 4, 2, 0]]

// The pale projections interrupt the upper band at different heights.
// Keep the two sets of narrow lights independent of the main floor lines.
function corner(w: Wall, left: number, right: number, foot: number, head: number, axes: number[]) {
  w.face(0, w.width, 11.24, 27.6, 0.075, red, render)
  w.ledge(0, w.width, 10.24, 12.12, 0, 0.13, 0x8e746a)
  w.ledge(0, w.width, 27.46, 27.6, 0, 0.32, pale)
  for (const [a, b] of [
    [0, left],
    [right, w.width],
  ]) {
    w.ledge(a, b, 24.82, 25.25, 0, 0.23, pale)
    if (foot < 16.48) w.ledge(a, b, 16.1, 16.48, 0, 0.21, pale)
  }
  if (foot >= 16.48) w.ledge(0, w.width, 16.1, 16.48, 0, 0.21, pale)
  w.ledge(left, right, foot, head, 0, 0.28, 0xe7e1d6)
  for (const x of axes) {
    w.window(x, 17.56, 1.46, 2.26, pale)
    w.window(x, 21.48, 1.46, 2.21, pale)
    w.window(x, 25.46, 1.46, 1.74, pale)
  }
}

// The tree masks most of the opening below the white lintel. Its dark
// recess and warm finish are visible, the joinery is approximate. The
// terrain here is at 11.40, above the 11.24 base of the municipal wall.
function entrance(w: Wall) {
  w.ledge(8.57, 11.51, 15.1, 15.58, 0, 0.46, pale)
  for (const x of [9.02, 10.88]) w.ledge(x, x + 0.18, 11.32, 15.1, 0, 0.34, 0xc3ac91)
  w.ledge(9.2, 10.88, 11.32, 11.53, 0, 0.31, 0xa99988)
  w.face(9.2, 10.88, 11.53, 15.1, 0.17, 0x784c35, 0, 0.43)
  w.face(9.31, 10.77, 14.13, 14.99, 0.19, 0x394046, 0, 0.5)
  w.face(9.36, 10.72, 12.22, 13.87, 0.19, 0x43494b, 0, 0.67)
  w.ledge(10.73, 10.79, 12.36, 12.96, 0.17, 0.26, 0xc2b39e)
}

// The oblique shows two staggered stacks with grey parapets on pale slabs.
// Only the footprint can be checked in the orthophoto.
function balcony(w: Wall, x: number, y: number) {
  const l = x - 1.54,
    r = x + 1.54
  w.ledge(l, r, y - 0.27, y, 0, 1.27, pale)
  w.ledge(l, r, y, y + 0.83, 1.16, 1.25, 0x969fa0)
  for (const side of [l, r - 0.08]) w.ledge(side, side + 0.08, y, y + 0.83, 0, 1.16, 0x858d90)
}

// The obliques show lighter decks and braces through the fabric, but no
// identifiable windows. Tint the cloth itself: adjacent coplanar faces
// share corners across separate UV islands in the atlas.
type LightBays = [left: number, right: number, fromRail: number, toRail: number]
function net(w: Wall, top: number, levels: number[], bays?: LightBays) {
  let bottom = 10.9
  for (const y of levels) {
    // Fold each drop out to the rail, then back to the next tie.
    function drop(l: number, r: number, tint: number) {
      if (r > l)
        w.quad([l, bottom, 0.08], [r, bottom, 0.08], [r, y, 0.17], [l, y, 0.17], tint, netting, 0.68)
    }
    const shade = y < 14 ? 0x777676 : 0x919093
    if (bays && y >= bays[2] && y <= bays[3]) {
      drop(0, bays[0], shade)
      drop(bays[0], bays[1], 0xaba9a6)
      drop(bays[1], w.width, shade)
    } else drop(0, w.width, shade)
    bottom = y + 0.09
    w.quad([0, y, 0.17], [w.width, y, 0.17], [w.width, bottom, 0.08], [0, bottom, 0.08], 0x666569)
    w.face(0, w.width, y - 0.08, y, 0.184, 0xa3a1a0)
  }
  w.face(0, w.width, bottom, top, 0.08, screen, netting)
}

// Keep the weave across the faint diagonals. Outer uprights pass in front.
function veiledBrace(w: Wall, l: number, y0: number, r: number, y1: number) {
  w.quad([l, y0, 0.205], [r, y1, 0.205], [r, y1 + 0.13, 0.205], [l, y0 + 0.13, 0.205], 0xbab9b6, netting)
}

function screened(edge: Edge, top: number, levels: number[], cap?: number): Street['walls'][number] {
  return {
    edge,
    decorate(w) {
      net(w, top, levels)
      if (cap) w.ledge(0, w.width, cap, cap + 0.29, 0, 0.22, 0xb9b9b8)
    },
  }
}

export const avenueDetails: Street['walls'] = [
  {
    edge: [2137.23, -2356.22, 2156.5, -2362.06],
    decorate(w) {
      corner(w, 4.04, 8.73, 19.55, 27.43, [2.4, 10, 13.8, 17.62])
      for (const x of [5.26, 6.36, 7.46]) {
        w.window(x, 21.13, 0.57, 1.69, pale, sash, 0.22)
        w.window(x, 24.72, 0.57, 1.84, pale, sash, 0.22)
      }
      w.window(6.23, 17.55, 1.4, 1.68, pale)
      entrance(w)
      for (const x of [2.4, 6.11, 13.8, 17.62]) w.window(x, 13.36, 1.58, 1.98, pale)
    },
  },
  {
    edge: [2127.02, -2362.88, 2137.23, -2356.22],
    decorate(w) {
      corner(w, 4.28, 8.12, 14.43, 24.64, [1.71, 9.7])
      w.window(1.71, 13.35, 1.43, 1.77, pale)
      w.window(6.21, 15.6, 2.07, 1.51, pale, sash, 0.22)
      for (const x of [5.29, 6.25, 7.21]) {
        w.window(x, 19.48, 0.52, 1.9, pale, sash, 0.22)
        w.window(x, 23.2, 0.52, 1.13, pale, sash, 0.22)
      }
    },
  },
  {
    edge: [2077.95, -2064.69, 2070.69, -2071.6],
    decorate(w) {
      w.face(0, w.width, 10.98, 30.44, 0.075, 0x77777b, render)
      // These pale fields have no discernible glazing.
      w.ledge(3.37, 4.17, 24.02, 25.86, 0, 0.14, 0xb9c0ca)
      for (const x of [2.66, 3.78, 4.96]) w.face(x - 0.48, x + 0.48, 12.22, 14.03, 0.12, 0xa2a3ae)
      for (const y of [17.36, 23.37]) w.ledge(4.84, 6.14, y, y + 0.31, 0, 0.52, 0xa9a9ae)
    },
  },
  {
    edge: [2068.91, -2055.15, 2077.95, -2064.69],
    decorate(w) {
      w.face(0, w.width, 10.98, 30.44, 0.075, 0x89898b, render)
      for (const y of [11.77, 16.8, 22.72]) balcony(w, 4.28, y)
      for (const y of [13.87, 19.77]) balcony(w, 10.25, y)
      for (const y of [12.94, 18.8, 24.66]) w.window(6.83, y, 0.95, 3.61, graphite)
      for (const x of [5.02, 11.29]) w.window(x, 26.52, 1.34, 1.88, graphite)
      w.window(1.76, 17.97, 1.36, 1.52, graphite)
      w.ledge(1.02, 2.5, 23.92, 25.68, 0, 0.17, pale)
      for (const y of [11.66, 17.94, 23.45]) w.ledge(7.76, 8.56, y, y + 2.16, 0, 0.17, pale)
    },
  },
  // Three adjoining runs and the short turn at 345 m.
  screened([2028.46, -2003.14, 2025.18, -2006.23], 25.28, [13.7, 15.64, 17.61, 19.56, 21.62], 23.93),
  screened(
    [2032.92, -1998.92, 2028.46, -2003.14],
    28.08,
    [13.56, 15.6, 17.6, 19.63, 21.63, 23.62],
    25.88,
  ),
  {
    edge: [2040, -1992.24, 2032.92, -1998.92],
    decorate(w) {
      net(w, 25.28, [13.73, 15.59, 17.44, 19.27, 21.21, 23.12], [0, 7.55, 15.59, 21.21])
      w.ledge(0, w.width, 23.88, 24.17, 0, 0.22, 0xb9b9b8)
      veiledBrace(w, 0.12, 23.61, 5.19, 19.27)
      veiledBrace(w, 2.98, 13.55, 5.19, 15.36)
    },
  },
  screened([2041.08, -1987.96, 2040, -1992.24], 25.28, [11.91, 13.62, 15.39, 17.09, 19.16, 20.48, 22.6]),
  {
    // The last face starts at station 346 m and continues past the bend.
    edge: [2046.47, -1966.61, 2041.08, -1987.96],
    decorate(w) {
      const rails = [11.52, 13.57, 15.59, 17.61, 19.65, 21.68, 23.72, 25.77]
      net(w, 28.08, rails, [9.67, 17.19, 17.61, 25.77])
      for (const y of [13.57, 17.61, 19.65, 21.68]) veiledBrace(w, 14.65, y, 17.19, y + 1.77)
      w.face(0, w.width, 10.6, 10.9, 0.08, screen)
      w.ledge(0, 19.87, 26.14, 26.94, 0, 0.29, 0xd4d3ce)
      for (const x of [2.15, 4.65, 7.13, 9.67, 12.16, 14.65, 17.19, 19.71]) {
        w.ledge(x - 0.034, x + 0.034, 10.9, 28.08, 0.16, 0.232, 0xc0beba)
        for (const y of rails) w.face(x - 0.058, x + 0.058, y - 0.085, y + 0.055, 0.244, 0x737474)
      }
      for (const y of rails) {
        w.quad([17.26, y, 0.38], [17.8, y, 0.38], [19.72, y + 1.86, 0.38], [19.18, y + 1.86, 0.38], pale)
      }
      for (const [x, y] of [
        [0, 12.05],
        [0, 16.08],
        [2.15, 17.74],
        [2.15, 21.81],
      ]) {
        const end = x ? 4.65 : 2.15
        w.quad([x, y, 0.25], [end, y + 1.79, 0.25], [end, y + 1.95, 0.25], [x, y + 0.16, 0.25], 0xc3c2c0)
      }
    },
  },
]
