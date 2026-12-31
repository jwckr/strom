import { glazedDoor } from '../grafenberg/displays'
import { pitch } from './roof'
import { dormer } from '../grafenberg/facadeGables'
import type { Street } from '../twin/facades'
import { attic, render, sash, type Wall } from '../twin/relief'

const plaster = 0xeee4cd
const sandstone = 0xad6446
const slate = 0x494950
const stucco = 0xf0eee4
const trim = 0xb8b3a5

// The two returns of the recessed entrance sit 57 cm behind the wings.
// Work in each face's own plane, including the two separate dormers.
function wing(w: Wall) {
  pitch(w, 34.12, -0.07, w.width - 0.07, 39.96, 5.75)
  w.face(0, w.width, 30.05, 34.12, 0.06, plaster, render)
  w.ledge(0, w.width, 29.5, 30.5, 0, 0.09, 0xbeb39d)
  w.ledge(0, w.width, 33.88, 34.12, 0, 0.24, sandstone)
  w.window(w.width / 2, 30.98, 1.28, 2.03, sandstone, sash)
}

// Front gables and dormers have separate UV islands from the walls below.
export const gable: Street['walls'] = [
  {
    edge: [6315.76, -780.51, 6320.95, -780.92],
    decorate(w) {
      const x = 2.6
      w.quad([x, 41.01, 0.07], [w.width, 41.01, 0.07], [x, 46.11, 0.07], [0, 41.01, 0.07], plaster)
      for (const centre of [1.85, 3.35]) w.window(centre, 41.68, 0.82, 1.31, slate, attic)
    },
  },
  dormer([6314.05, -781.08, 6315.33, -781.19], 41.66, 43.34, 1),
  dormer([6321.38, -781.67, 6322.66, -781.77], 41.66, 43.34, 1),
  dormer([6357.1, -784.62, 6359.56, -784.81], 41.83, 42.97, 2),
  // Beyond the corner shop on the right. The bay projects 1.04 m from
  // the main wall and has lower sills than the windows on either side.
  {
    edge: [6390.31, -759.34, 6392.23, -745.76],
    decorate(w) {
      pitch(w, 42.24, 0, w.width, 47.72, 5.62)
      w.face(0, w.width, 29.43, 42.24, 0.06, stucco, render)
      w.ledge(0, w.width, 28.9, 29.63, 0, 0.12, slate)
      w.ledge(0, w.width, 41.96, 42.24, 0, 0.32, trim)
      for (const [l, r] of [
        [0, 6.36],
        [9.7, w.width],
      ])
        w.ledge(l, r, 34.02, 34.35, 0, 0.28, trim)
      for (const x of [1.58, 3.99, 5.71, 10.44, 12.18]) {
        w.window(x, 34.83, 0.97, 2.26, trim)
        w.window(x, 38.6, 0.97, 2.22, trim)
        w.ledge(x - 0.69, x + 0.69, 37.38, 37.57, 0, 0.39, trim)
      }
      w.window(1.58, 29.66, 0.94, 2.26, slate, sash, 0, 0.39)
      w.window(4.91, 29.66, 2.77, 3.23, slate, sash, 0, 0.83)
      w.window(11.33, 29.66, 2.72, 2.73, slate)
    },
  },
  {
    edge: [6390.17, -752.9, 6390.64, -749.59],
    decorate(w) {
      w.face(0, w.width, 29.43, 41.18, 0.06, stucco, render)
      w.ledge(0, w.width, 28.9, 29.63, 0, 0.12, slate)
      w.window(w.width / 2, 29.66, 1.82, 2.7, slate)
      for (const y of [33.78, 37.52]) {
        w.ledge(0, w.width, y - 0.45, y - 0.17, 0, 0.31, trim)
        for (const x of [1.05, 2.23]) w.window(x, y, 0.67, 2.23, trim)
      }
      w.ledge(0, w.width, 40.94, 41.18, 0, 0.24, trim)
    },
  },
  {
    edge: [6391.14, -754.45, 6392.01, -748.27],
    decorate(w) {
      const x = w.width / 2
      w.quad([x, 42.37, 0.06], [w.width, 42.37, 0.06], [x, 47.32, 0.06], [0, 42.37, 0.06], stucco)
      for (const centre of [2.4, 3.88]) w.window(centre, 42.57, 0.8, 1.27, trim, attic, 0, 0.26)
    },
  },
  dormer([6390.87, -757.74, 6391.22, -755.2], 42.55, 43.63, 2),
  {
    edge: [6399.67, -760.67, 6390.31, -759.34],
    decorate(w) {
      // The adjacent shop ridge is offset from the upper ridge. Trace
      // both pitches to the eaves instead of covering the shared wall.
      const profile = [
        [0, 38.06, 43.55],
        [1.97, 38.06, 45.69],
        [3.83, 39.81, 47.72],
        [5.78, 41.65, 45.82],
        [w.width, 38.2, 42.24],
      ]
      for (let i = 1; i < profile.length; i++) {
        const [l, base, top] = profile[i - 1]
        const [r, foot, head] = profile[i]
        w.quad([l, base, 0.06], [r, foot, 0.06], [r, head, 0.06], [l, top, 0.06], 0x76584e, render)
      }
    },
  },
  {
    edge: [6360.38, -784.5, 6366.73, -784.99],
    decorate(w) {
      w.quad([0, 41.51, 0.07], [w.width, 41.4, 0.07], [4.14, 44.14, 0.07], [2.14, 44.14, 0.07], plaster)
      for (const centre of [2.26, 3.98]) w.window(centre, 42, 0.86, 1.12, slate, attic)
    },
  },
  dormer([6385.24, -800.64, 6385.36, -798.87], 37.06, 38.65, 1),
  dormer([6385.45, -797.63, 6385.57, -795.86], 37.06, 38.65, 1),
  dormer([6390.46, -791.9, 6395.07, -791.96], 36.39, 38.81, 3),
  dormer([6396.51, -792.56, 6398.3, -792.59], 36.96, 38.61, 1),
  dormer([6400.19, -792.61, 6401.98, -792.64], 36.96, 38.61, 1),

  {
    edge: [6403.13, -799.54, 6403.25, -789.81],
    decorate(w) {
      // Only the part projecting beyond the party wall is exposed on approach.
      const l = w.width - 2.26
      w.quad(
        [l, 30.05, 0.06],
        [w.width, 30.05, 0.06],
        [w.width, 34.12, 0.06],
        [l, 36.39, 0.06],
        plaster,
        render,
      )
      w.ledge(l, w.width, 29.5, 30.5, 0, 0.09, 0xbeb39d)
      w.window(w.width - 1.11, 30.98, 1.1, 2.03, sandstone)
      w.window(w.width - 1.36, 33.63, 0.85, 1.12, sandstone, attic)
    },
  },
  { edge: [6403.25, -789.81, 6406.77, -789.86], decorate: wing },
  {
    edge: [6406.76, -790.43, 6409.52, -790.46],
    decorate(w) {
      const centre = w.width / 2
      w.face(0, w.width, 30.05, 34.7, 0.06, plaster, render)
      w.ledge(0, w.width, 29.5, 30.21, 0, 0.1, 0xbeb39d)
      w.window(centre, 30.22, 1.56, 2.52, sandstone, glazedDoor)
      w.ledge(-0.15, w.width + 0.15, 32.87, 33.03, 0, 0.76, 0xb9ac91)
      w.window(centre, 33.52, 1.03, 1.85, sandstone)
    },
  },
  {
    edge: [6406.59, -790.43, 6409.69, -790.47],
    decorate(w) {
      // The municipal model splits the pediment through the upper window.
      const x = w.width / 2
      w.quad(
        [0.18, 34.7, 0.06],
        [w.width - 0.18, 34.7, 0.06],
        [w.width, 35.99, 0.06],
        [0, 35.99, 0.06],
        plaster,
      )
      w.quad([x, 35.99, 0.06], [w.width, 35.99, 0.06], [x, 37.59, 0.06], [0, 35.99, 0.06], plaster)
      w.window(x, 35.92, 0.68, 0.62, sandstone, attic, 0, 0.33)
    },
  },
  { edge: [6409.53, -789.89, 6412.59, -789.93], decorate: wing },
  dormer([6404.31, -792.22, 6406.06, -792.24], 36.56, 38.22, 1),
  dormer([6410.05, -792.3, 6411.8, -792.32], 36.56, 38.22, 1),
  // The hipped roof across the square, in sight from the portal.
  // Trees obscure the ground floor in the photo. Keep it as photographed.
  {
    edge: [6452.98, -855, 6467.49, -857.71],
    decorate(w) {
      pitch(w, 34.67, 7.38, 7.38, 40.75, 7.39)
      w.ledge(0, w.width, 34.5, 34.67, 0, 0.22, slate)
    },
  },
  {
    edge: [6450.28, -869.54, 6452.98, -855],
    decorate(w) {
      pitch(w, 34.67, 7.39, 7.39, 40.75, 7.38)
      w.ledge(0, w.width, 34.5, 34.67, 0, 0.22, slate)
    },
  },
  dormer([6458.45, -856.91, 6460.01, -857.21], 35.39, 37.11, 1),
  dormer([6452.27, -864.24, 6452.57, -862.63], 35.49, 37.27, 1),
]
