import { buildingGround } from '../grafenberg/buildingGround'
import type { Field } from '../grafenberg/field'
import { avenue, avenueDetails } from '../grafenberg/avenue'
import { courses, sampleAtlas, elevations as finishSurface } from '../grafenberg/elevations'
import { displays, displayShader, glazedDoor } from '../grafenberg/displays'
import { staufen, bender, type Front } from '../grafenberg/facades'
import { benderGables, hillside } from '../grafenberg/facadeGables'
import { pitch } from './roof'
import { gable } from './gable'
import type { Street } from '../twin/facades'
import { brick, render, sash, transom, type Wall } from '../twin/relief'

const shell = 0xe6ddca,
  chalk = 0xece7db,
  zinc = 0x5b5751

/** Survey of the walls on the approach to the square. Coordinates are the ends
 * of the individual LoD2 facets, ordered left to right as seen from outside.
 * Keep blind gables and walls occluded in the oblique imagery untouched. */
type Elevation = [
  ...Front,
  ridge?: [left: number, right: number, height: number, run: number, valley?: number],
]
const elevations: Elevation[] = [
  [[6305.3, -780.98, 6313.14, -781.09], 30.28, 40.04, 0xe8dfcb, 3, 3, 0],
  [[6313.19, -780.3, 6323.28, -781.11], 30.05, 41.01, 0xf2e3c9, 3, 4, 2],
  [
    [6384.49, -801.61, 6385.15, -791.83],
    29.52,
    36.39,
    0xb96c51,
    2,
    3,
    2,
    29.66,
    [4.8, 4.8, 41.54, 5.31, 2.56],
  ],
  [[6317.6, -763.61, 6300.77, -763.64], 29.84, 39.45, 0xcabaae, 2, 5, 0, 30.21],
  [[6335.84, -763.59, 6317.6, -763.61], 29.84, 39.45, 0xe6d9c4, 2, 5, 0, 30.29],
  [[6331.65, -781.99, 6339.69, -782.52], 29.93, 38.02, 0xe6dccc, 2, 3, 2],
  [[6349.37, -763.48, 6335.84, -763.5], 29.74, 39.19, 0xcfbeac, 2, 4, 0, 30.18],
  [[6339.32, -782.93, 6347.55, -783.59], 29.8, 41.91, 0xf4e8d2, 3, 3, 2],
  [[6351.63, -783.82, 6366.73, -784.99], 29.56, 41.4, 0xece2d2, 3, 4, 0],
  [[6366.76, -784.58, 6375.57, -785.26], 29.47, 40.63, 0xe5dac7, 3, 3, 2],
  [[6378.74, -763.46, 6366.15, -763.23], 29.15, 39.19, 0xc1ada0, 2, 5, 0, 30.01],
  [[6375.57, -785.26, 6374.03, -805.2], 29.47, 40.63, 0xe5dac7, 3, 5, 4],
  [
    [6387.76, -776.29, 6390.16, -759.32],
    29.57,
    38.06,
    0x927c74,
    3,
    6,
    3,
    29.62,
    [2.59, 17.14, 41.65, 3.82],
  ],
  [
    [6385.15, -791.83, 6395.07, -791.96],
    29.52,
    36.39,
    0xb96c51,
    2,
    3,
    2,
    29.72,
    [5.03, 9.92, 41.54, 5.28],
  ],
  [[6398.83, -777.87, 6387.76, -776.29], 29.57, 38.06, 0x977e6f, 3, 3, 0, 29.78],
  [[6395.07, -791.96, 6403.22, -792.07], 29.52, 36.39, 0x9b5442, 2, 3, 2, 29.88, [0, 8.16, 41.54, 5.28]],
  [[6423.5, -806.78, 6423.79, -821.32], 30.72, 36.83, 0x9b8270, 2, 5, 0, 31.01],
]

function facade(
  w: Wall,
  [edge, base, top, color, floors, count, display, ground = base, ridge]: Elevation,
  historic: boolean,
) {
  if (ridge) pitch(w, top, ...ridge)
  const high = (top - ground) / floors
  const bay = w.width / count
  const stone = color < 0xb00000
  const trim = stone ? chalk : historic ? zinc : 0x8c877e
  w.face(0, w.width, base, top, 0.102, color, stone ? brick : render)
  w.ledge(0, w.width, base - 1.4, ground + 0.3, 0, 0.12, 0x716b64)
  w.ledge(0, w.width, top - 0.19, top, 0, 0.42, zinc)
  for (let f = 0; f < floors; f++) {
    const y = ground + high * f
    if (!f && display) {
      const { trim, kind, fascia } = displays.get(edge[0])!
      const width = w.width / display
      for (let k = 0; k < display; k++) {
        const x = width * (k + 0.5)
        w.window(x, y + 0.31, width - 0.43, high - 0.88, trim, kind)
      }
      w.ledge(0, w.width, y + high - 0.54, y + high - 0.15, 0, 0.39, fascia)
      w.ledge(0, w.width, y + high - 0.18, y + high - 0.05, 0, 0.62, zinc)
      continue
    }
    for (let k = 0; k < count; k++) {
      const door = historic && !f && k === Math.floor(count / 2)
      const width = door ? Math.min(1.76, bay * 0.68) : Math.min(historic ? 1.52 : 2.15, bay * 0.53)
      const height = door ? Math.min(3, high - 0.57) : Math.min(2.33, high * 0.55)
      const x = (k + 0.5) * bay
      const sill = door ? ground + 0.14 : y + high * 0.22
      w.window(
        x,
        sill,
        width,
        height,
        trim,
        door ? glazedDoor : f === 1 ? transom : sash,
        0,
        historic && high > 4 ? 0.31 : 0,
      )
    }
    if (f && (historic || f === 1))
      w.ledge(0, w.width, y - 0.04, y + 0.09, 0, 0.21, stone ? zinc : shell)
  }
}

function rowHouses(rows: Elevation[], historic: boolean): Street['walls'] {
  return rows.map((row) => ({ edge: row[0], decorate: (w) => facade(w, row, historic) }))
}

// End wall facing the tram stop. The three narrow stair windows and the
// horizontal bands are visible on the oblique image, the ground floor is shaded.
const stairwell: Street['walls'][number] = {
  edge: [5479.17, -1011.42, 5473.93, -999.25],
  decorate(w) {
    w.face(0, w.width, 46.53, 58.58, 0.06, 0x936b58, brick)
    for (const y of [49.65, 52.64, 55.65]) {
      w.ledge(0, w.width, y + 0.14, y + 0.35, 0, 0.1, shell)
      w.window(w.width * 0.48, y - 0.38, 1.36, 0.55, chalk, sash)
    }
  },
}

export const oldTown: Street = {
  name: 'Grafenberg · Fassadenrelief',
  reveal: 0.075,
  compactNormals: true,
  displayShader,
  // Cull each neighbourhood independently, including in the shadow pass.
  walls: [
    [...rowHouses(elevations, true), ...gable],
    hillside,
    rowHouses(staufen, false),
    [...rowHouses(bender, false), stairwell, ...benderGables],
    [...rowHouses(avenue, false), ...avenueDetails],
  ].flatMap((walls, tile) => walls.map((wall) => ({ ...wall, tile }))),
}

export function streetFacades(field: Field): Street {
  return {
    ...oldTown,
    finish(meshes, material, dusk) {
      const ground = buildingGround(field)
      const pixels = sampleAtlas(material)
      for (const m of meshes) courses(m.geometry, pixels, ground, field.ground)
      finishSurface(material, dusk)
    },
  }
}
