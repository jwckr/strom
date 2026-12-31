import type { Street } from '../twin/facades'
import { attic, render, sash, type Edge, type Wall } from '../twin/relief'

const white = 0xebe7da
const grey = 0x59575a
const limestone = 0xd8d1c0
type Facet = Street['walls'][number]

// A short row of panes at a common sill. Distances are local to the wall,
// read from the rectified photographs, never continued round blind corners.
function panes(w: Wall, xs: number[], sill: number, width: number, height: number) {
  for (const x of xs) w.window(x, sill, width, height, grey, sash)
}

// Two dark discs flank the pale panels under the paired dormers. The
// oblique does not show through them, so they receive no interior light.
function disc(w: Wall, x: number) {
  function point(i: number, r = 0.48, depth = 0.104): [number, number, number] {
    const angle = (i * Math.PI) / 8
    return [x + r * Math.cos(angle), 25.3 + r * Math.sin(angle), depth]
  }
  for (let i = 0; i < 16; i++) {
    w.quad(point(i, 0.55, 0.13), point(i + 1, 0.55, 0.13), point(i + 1), point(i), 0xaba395)
  }
  for (let i = 0; i < 16; i += 2)
    w.quad([x, 25.3, 0.104], point(i), point(i + 1), point(i + 2), 0x5d6061)
}

// Preserve the measured ridge offset, including asymmetric eaves. Both
// halves use their own local height so no rectangle sticks out above a rake.
function gableEnd(
  edge: Edge,
  base: number,
  left: number,
  ridgeX: number,
  ridgeY: number,
  right: number,
  openings: (w: Wall) => void,
  tint = white,
): Facet {
  return {
    edge,
    decorate(w) {
      const z = 0.063
      w.quad([0, base, z], [ridgeX, base, z], [ridgeX, ridgeY, z], [0, left, z], tint, render)
      w.quad(
        [ridgeX, base, z],
        [w.width, base, z],
        [w.width, right, z],
        [ridgeX, ridgeY, z],
        tint,
        render,
      )
      for (const [a, b, c, d] of [
        [0, left, ridgeX, ridgeY],
        [ridgeX, ridgeY, w.width, right],
      ])
        w.quad([a, b - 0.18, 0.12], [c, d - 0.18, 0.12], [c, d, 0.12], [a, b, 0.12], grey)
      w.ledge(0, w.width, base - 1, base + 0.38, 0, 0.13, 0x948a7a)
      openings(w)
    },
  }
}

function front(edge: Edge, base: number, eaves: number, openings: (w: Wall) => void): Facet {
  return {
    edge,
    decorate(w) {
      w.face(0, w.width, base, eaves, 0.063, white, render)
      w.ledge(0, w.width, base - 1, base + 0.38, 0, 0.13, 0x948a7a)
      w.ledge(0, w.width, eaves - 0.17, eaves, 0, 0.26, grey)
      openings(w)
    },
  }
}

export function dormer(edge: Edge, base: number, top: number, count: number): Facet {
  return {
    edge,
    decorate(w) {
      const bay = w.width / count
      w.face(0, w.width, base, top, 0.048, grey)
      w.ledge(0, w.width, top - 0.09, top, 0, 0.21, grey)
      for (let i = 0; i < count; i++)
        w.window((i + 0.5) * bay, base + 0.21, bay - 0.43, top - base - 0.48, limestone, attic)
    },
  }
}

// Side walls at the entrances to the Benderstraße blocks. The photographs
// show high openings only. The lower portions are blind or obscured.
export const benderGables: Street['walls'] = [
  gableEnd([5365.71, -1023.58, 5361.6, -1013.77], 49.17, 58.48, 5.28, 61.94, 58.48, (w) => {
    panes(w, [4.17, 6.34], 57.63, 0.74, 1.31)
  }),
  gableEnd([5474.31, -964.06, 5478.01, -972.3], 46.77, 55.6, 4.52, 58.42, 55.6, (w) => {
    panes(w, [2.67, 5.52], 55.6, 0.59, 0.63)
  }),
  gableEnd(
    [5449.61, -988.72, 5444.93, -977.77],
    47.07,
    57.22,
    6.4,
    62.06,
    57.22,
    (w) => {
      panes(w, [4.4, 8.3], 56.1, 1.08, 1.7)
    },
    0xab8973,
  ),
  gableEnd([5484.49, -973.25, 5479.27, -961.64], 46.16, 55.73, 6.57, 59.62, 56.14, (w) => {
    for (const y of [49.1, 52.07, 54.95]) panes(w, [5.8, 6.92, 8.04], y, 0.67, 1.28)
  }),
]

export const hillside: Street['walls'] = [
  // Fahneburgstraße, north side. The hipped end has a horizontal upper
  // section, then a short fall towards the road.
  {
    edge: [3843.45, -2429.32, 3845.64, -2422.34],
    decorate(w) {
      w.face(0.94, w.width, 18.12, 22.19, 0.06, white, render)
      w.quad(
        [0, 22.19, 0.06],
        [w.width, 22.19, 0.06],
        [4.32, 25.41, 0.06],
        [0, 25.41, 0.06],
        white,
        render,
      )
      w.ledge(0.94, w.width, 17.1, 18.55, 0, 0.13, 0x9a8d7a)
      w.ledge(0.94, w.width, 21.92, 22.09, 0, 0.21, limestone)
      panes(w, [2.32], 19.14, 1.3, 1.6)
      panes(w, [2.15], 22.91, 1.42, 1.54)
    },
  },
  front([3845.64, -2422.34, 3857.05, -2425.93], 18.12, 22.19, (w) =>
    panes(w, [3.07, 6.97, 9.25], 19.42, 1.16, 1.48),
  ),
  dormer([3847.47, -2424.42, 3848.89, -2424.86], 23.73, 25.41, 1),
  dormer([3849.66, -2425.09, 3852.48, -2425.97], 23.71, 25.41, 2),
  dormer([3853.32, -2426.27, 3854.8, -2426.74], 23.74, 25.41, 1),
  front([3841.79, -2431.14, 3842.74, -2428.11], 18.12, 20.85, (w) => panes(w, [1.15], 18.9, 1.15, 1.4)),
  // South side. Keep the low garden wings and the stepped terrain visible.
  gableEnd([3847.98, -2396.5, 3851.9, -2384.41], 17.97, 23.8, 6.3, 30.69, 23.8, (w) => {
    for (const y of [19.08, 22.1]) panes(w, [1.34, 3.05], y, 1.01, 1.16)
    panes(w, [6.06], 25.05, 1.09, 1.31)
  }),
  front([3860.69, -2400.63, 3847.98, -2396.5], 17.97, 23.8, (w) => {
    for (const y of [18.96, 21.87]) panes(w, [3.56, 4.95, 6.38, 7.77], y, 0.96, 1.27)
  }),
  dormer([3858.01, -2398.99, 3853.09, -2397.39], 24.6, 26.47, 4),
  gableEnd([3867.9, -2402.66, 3871.75, -2390.8], 18.66, 25.25, 5.98, 31.48, 25.25, (w) => {
    for (const y of [19.93, 23.06]) panes(w, [1.22, 2.77], y, 0.91, 1.25)
    panes(w, [4.31, 5.86, 7.4], 26.36, 1.04, 1.32)
    panes(w, [5.98], 28.71, 0.65, 0.76)
  }),
  front([3880.57, -2406.78, 3867.9, -2402.66], 18.66, 25.25, (w) => {
    for (const y of [19.92, 23.1]) panes(w, [4.14, 5.65, 7.16, 8.67], y, 0.99, 1.31)
  }),
  dormer([3878, -2405.39, 3872.92, -2403.73], 25.8, 27.56, 4),
  front([3887.84, -2409.38, 3891.36, -2398.02], 20.05, 26, (w) => {
    panes(w, [1.6, 2.77, 3.94], 23.46, 0.78, 1.05)
    // The short hip is part of the roof. Its apex recedes by 1.87 m.
    w.quad([5.89, 26.05, 0], [w.width, 26.05, 0], [5.89, 31.82, -1.87], [0, 26.05, 0], grey)
  }),
  dormer([3899.1, -2412.18, 3890.67, -2409.55], 26.66, 28.09, 6),
  front([3901.44, -2413.61, 3887.84, -2409.38], 20.05, 26, (w) => {
    panes(w, [2.72, 4.24, 10.05, 11.52, 12.95], 23.85, 0.99, 1.22)
  }),
  gableEnd([3909.65, -2413.25, 3912.63, -2404.07], 22.1, 27.49, 4.75, 33.05, 27.49, (w) => {
    panes(w, [4, 5.6], 28.04, 0.91, 1.19)
  }),
  dormer([3913.45, -2414.24, 3910.59, -2413.32], 27.75, 30.22, 2),
  {
    edge: [3921.96, -2417.25, 3909.65, -2413.25],
    decorate(w) {
      w.face(0, w.width, 22.23, 27.48, 0.063, 0xb6a59a, render)
      w.ledge(0, w.width, 22.1, 24.12, 0, 0.11, 0x625952)
      w.ledge(0, w.width, 27.32, 27.48, 0, 0.26, grey)
      for (const [l, r] of [
        [0, 0.89],
        [4.13, 5.94],
        [7.23, 9.04],
        [12.26, w.width],
      ]) {
        w.ledge(l, r, 24.14, 27.07, 0, 0.132, 0x918b82)
        w.face(l + 0.055, r - 0.055, 24.22, 26.99, 0.138, 0xdcd9ce, render, 0.83)
        w.ledge(l - 0.02, r + 0.02, 24.09, 24.17, 0.085, 0.2, 0xa7a29a)
      }
      disc(w, 2.51)
      disc(w, 10.6)
    },
  },
  dormer([3921.07, -2416.63, 3918.33, -2415.74], 27.86, 30.15, 2),
  dormer([3956.28, -2430.92, 3952.32, -2429.72], 28.83, 30.26, 3),
  gableEnd([3947.52, -2429.61, 3951.39, -2416.75], 23.57, 27.72, 8.42, 35.05, 31.62, (w) => {
    panes(w, [5.52], 29.01, 1.31, 1.37)
    panes(w, [7.85], 29.01, 0.65, 1.37)
    panes(w, [8.11], 32.09, 1.25, 1.11)
  }),
  gableEnd([3968.26, -2434.87, 3971.52, -2424.37], 24.27, 31.59, 5.7, 35.97, 31.59, (w) => {
    panes(w, [3.59, 6.56], 30.13, 1.08, 1.39)
  }),
  front([3984.01, -2439.78, 3968.26, -2434.87], 24.27, 31.59, (w) => {
    panes(w, [4.38, 6.03, 7.68, 9.33, 10.98, 12.63, 14.28], 29.75, 1, 1.24)
    panes(w, [6.47, 8.02, 9.57, 11.12], 27.04, 1.02, 1.34)
  }),
  // The short projection below the main roof has a sloping return. Only
  // its side opening is legible through the vegetation in the photo.
  {
    edge: [3983.04, -2442.89, 3984.01, -2439.78],
    decorate(w) {
      w.quad(
        [0, 24.27, 0.06],
        [w.width, 24.27, 0.06],
        [w.width, 31.59, 0.06],
        [0, 29.9, 0.06],
        white,
        render,
      )
      w.window(2.51, 27.68, 1.01, 1.03, grey)
    },
  },
  {
    edge: [3988.55, -2444.61, 3983.04, -2442.89],
    decorate(w) {
      w.face(0, w.width, 24.27, 29.9, 0.06, 0xc3b9ab, render)
      w.ledge(0, w.width, 29.73, 29.9, 0, 0.21, grey)
      w.quad([0, 29.95, 0], [w.width, 29.95, 0], [w.width, 31.64, -3.26], [0, 31.64, -3.26], 0x786357)
    },
  },
  front([4017.63, -2450.18, 4000.1, -2444.45], 27.6, 32.95, (w) => {
    panes(w, [11.71, 12.85, 13.99, 15.13, 16.27], 30.92, 0.78, 1.23)
  }),
  dormer([4012.8, -2447.78, 4010.12, -2446.9], 33.67, 35.38, 2),
  dormer([4004.76, -2445.18, 4002.11, -2444.31], 33.64, 35.31, 2),
  gableEnd([4000.1, -2444.45, 4003.95, -2432.62], 27.6, 32.95, 6.42, 38.87, 32.95, (w) => {
    panes(w, [6.29], 32.94, 1.5, 1.86)
    panes(w, [6.42], 36.26, 0.62, 0.75)
  }),
]
