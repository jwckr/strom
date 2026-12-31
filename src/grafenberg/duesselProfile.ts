import { clamp, mix } from '../world/path'

// Far bank upstream of the Graf-Recke-Straße culvert. DGM1 347/5679,
// Geobasis NRW 2022. Every 2 m: estimated waterline offset from the SE
// diagonal, then surveyed rises at 2, 4, 6 and 8 m inland. All in cm.
const profiles = [
  [-5, 64, 150, 176, 180],
  [-10, 65, 150, 181, 185],
  [-23, 72, 151, 181, 183],
  [-42, 77, 155, 180, 181],
  [-63, 80, 163, 180, 180],
  [-84, 73, 154, 177, 181],
  [-104, 58, 141, 179, 184],
  [-118, 62, 147, 185, 186],
  [-112, 63, 148, 188, 186],
  [-84, 66, 149, 175, 179],
  [-46, 69, 127, 151, 175],
  [-13, 64, 99, 129, 184],
  [11, 50, 77, 123, 210],
  [30, 43, 66, 144, 233],
  [43, 33, 77, 173, 260],
  [38, 31, 96, 193, 277],
  [13, 38, 116, 205, 286],
  [-15, 52, 144, 230, 295],
  [-29, 84, 180, 251, 288],
  [-23, 112, 197, 234, 248],
  [-9, 104, 185, 190, 181],
  [7, 117, 152, 129, 116],
  [27, 88, 95, 61, 52],
  [55, 55, 36, 13, 19],
  [89, 28, 14, 6, 21],
  [122, 27, 17, 12, 35],
  [143, 26, 28, 27, 62],
  [150, 29, 31, 59, 104],
  [145, 35, 64, 108, 152],
  [131, 53, 110, 154, 194],
  [111, 66, 136, 190, 233],
  [90, 81, 155, 219, 267],
  [74, 92, 171, 241, 297],
  [66, 92, 180, 258, 318],
  [66, 87, 183, 274, 333],
  [71, 92, 184, 280, 343],
  [81, 97, 185, 280, 345],
  [98, 90, 184, 277, 344],
  [120, 84, 178, 268, 335],
  [139, 82, 169, 258, 327],
  [148, 66, 153, 246, 308],
]
const spacing = 2
const end = (profiles.length - 1) * spacing
const level = 10

function fade(t: number) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

function profileAt(x: number, z: number) {
  // Local origin at the western end of the mapped culvert mouth.
  const east = x - 3111.1,
    south = z + 1427
  const along = (east + south) * Math.SQRT1_2
  if (along <= 1 || along >= end) return

  const u = along / spacing,
    i = Math.floor(u)
  const sample = (j: number) => mix(profiles[i][j], profiles[i + 1][j], u - i) / 100
  const across = (south - east) * Math.SQRT1_2 - sample(0)
  if (across <= -3 || across >= 10) return
  return { along, across, sample }
}

/** The mapped river includes two low shelves. Let the terrain cross the
 * sheet there instead of excavating the entire ring to below water level. */
export function duesselProfile(x: number, z: number, bed: number) {
  const profile = profileAt(x, z)
  if (!profile) return bed
  const { along, across, sample } = profile

  // Continue the slope under water. The DGM records the water surface,
  // so only the dry side has measured elevations.
  const v = clamp(across / spacing, 0, 4),
    j = Math.min(3, Math.floor(v))
  const rise = across < 0 ? 0.24 * across : mix(j ? sample(j) : 0, sample(j + 1), v - j)
  const ends = fade((along - 1) / 7) * fade((end - along) / 10)
  const sides = fade((across + 3) / 1.6) * fade((10 - across) / 3)
  return mix(bed, level + rise, ends * sides)
}
