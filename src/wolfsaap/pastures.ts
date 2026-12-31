import type { Field } from '../grafenberg/field'
import type { Plant } from '../trees'

// Gut Grütersaap, Geobasis NRW DOP 350/5681 and 351/5681, 2025-04-07.
// Simplified outlines in scene metres. In the 16 m grid the pale April
// pasture was classified as paving, including the verge under the trees.
type Ring = readonly (readonly [number, number])[]
const eastPasture: Ring = [
  [6458, -4211],
  [6455, -4247],
  [6473, -4280],
  [6491, -4309],
  [6536, -4303],
  [6571, -4310],
  [6588, -4269],
  [6597, -4248],
  [6606, -4230],
  [6572, -4225],
  [6520, -4218],
  [6490, -4214],
]
const westPasture: Ring = [
  [6379, -4211],
  [6386, -4288],
  [6396, -4301],
  [6428, -4308],
  [6436, -4264],
  [6445, -4261],
  [6449, -4246],
  [6452, -4211],
]
const outerPasture: Ring = [
  [6278, -4310],
  [6306, -4323],
  [6342, -4298],
  [6385, -4298],
  [6377, -4278],
  [6371, -4218],
  [6329, -4207],
  [6295, -4265],
]
const dryField: Ring = [
  [6559, -4386],
  [6680, -4384],
  [6735, -4369],
  [6766, -4313],
  [6656, -4282],
  [6662, -4246],
  [6606, -4230],
  [6597, -4248],
  [6588, -4269],
  [6571, -4310],
]
const greenStrip: Ring = [
  [6656, -4282],
  [6766, -4313],
  [6787, -4307],
  [6792, -4280],
  [6662, -4246],
]
const verge: Ring = [
  [6350, -4216],
  [6380, -4217],
  [6450, -4216],
  [6490, -4217],
  [6580, -4229],
  [6610, -4236],
  [6668, -4252],
  [6778, -4280],
  [6855, -4299],
  [6854, -4290],
  [6778, -4271],
  [6670, -4237],
  [6610, -4219],
  [6580, -4212],
  [6540, -4207],
  [6490, -4200],
  [6400, -4199],
  [6350, -4202],
]

function inside(x: number, z: number, ring: Ring) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j]
    if (z < b !== z < d && x < a + ((z - b) * (c - a)) / (d - b)) hit = !hit
  }
  return hit
}

/** Terrain palette only. The farm drives, public road and glider strips
 * have their own geometry. Keep woodland and water intact. */
export function approachCover(x: number, z: number, cover: number) {
  if (x < 6278 || x > 6855 || z < -4386 || z > -4199 || cover >= 6) return cover
  // Headland on the south side. The two wheel marks are closer than
  // the mesh spacing, so treat them as one lighter band in the crop.
  if (x >= 6685 && x <= 6852) {
    const across = z + 4252.2 + (x - 6685) * 0.252
    if (across >= 4 && across <= 20) return across < 17 ? 0 : 3
  }
  if (inside(x, z, verge)) {
    // Openings on both sides of the main drive and at the west gate.
    if ((x >= 6451 && x <= 6460) || (x >= 6372 && x <= 6379)) return cover
    return 1
  }
  if (cover === 5) return cover
  // The round pen west of the stables and the pale rectangular pen
  // east of the entrance stand out against the surrounding grass.
  if ((x - 6365) ** 2 + (z + 4241) ** 2 < 9 ** 2 || (x >= 6480 && x <= 6501 && z >= -4260 && z <= -4248))
    return 3
  if (inside(x, z, greenStrip)) return 0
  if (inside(x, z, dryField)) return 2
  if (inside(x, z, eastPasture) || inside(x, z, westPasture) || inside(x, z, outerPasture)) return 0
  return cover
}

// 7 x 7 m local maxima of DOM1 minus DGM1 (2022), checked against the
// DOP. The general extractor rejects sites within 8.5 m of the route or
// inside the aerodrome polygon. These crowns are well outside both strips.
const crowns = [
  [6667.6, -4239, 10.7],
  [6652.7, -4235.6, 9.5],
  [6642.8, -4232.3, 7.4],
  [6628.9, -4228.9, 11.1],
  [6617, -4224.5, 10.7],
  [6604.2, -4220.2, 7.3],
  [6593.3, -4216.8, 9.6],
  [6580.4, -4214.5, 9.4],
  [6565.4, -4214, 10.8],
  [6553.4, -4213.7, 11.4],
  [6538.4, -4213.2, 13.2],
  [6528.5, -4211, 12.4],
  [6515.6, -4207.6, 12.7],
  [6502.7, -4204.2, 11.5],
  [6489.7, -4204.8, 10.4],
  [6475.7, -4204.4, 10.9],
  [6462.8, -4203, 10.7],
  [6450.8, -4203.7, 12.4],
  [6436.8, -4202.3, 11.5],
  [6423.8, -4204.9, 10.9],
  [6410.8, -4203.5, 11.2],
  [6397, -4196.1, 15.5],
  [6447.4, -4216.6, 12],
] as const

/** Append to the existing avenue batch, sharing the atlas and LOD limits. */
export function approachTrees(ground: Field['ground']): Plant[] {
  return crowns.map(([x, z, height]) => ({ x, z, height, y: ground(x, z) - 0.23, kind: 'plane' }))
}
