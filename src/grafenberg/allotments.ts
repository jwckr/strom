import { DoubleSide, Group, Mesh, type Material } from 'three'
import { Batch } from '../messe/geometry'
import { kind, Part, streetMaterial } from '../paderborn/life/kit'
import type { Plant } from '../trees'
import { Path } from '../world/path'
import { buildingGround } from './buildingGround'
import type { Field } from './field'
import { PathSurface, type pathProjector } from './paths'

// Am Boskampweg. Geobasis NRW 348/5680, scene metres east and south.
// DOM1 minus DGM1 (2022), nearest pixel at the estimated stem in each
// DOP crown. Keep these out of the closed-forest neighbour count.
const crowns = [
  [3811.1, -2777.3, 10.2],
  [3809.3, -2769.3, 16.3],
  [3810.5, -2762.3, 13.7],
  [3809.7, -2756.3, 14.4],
  [3810.8, -2751.3, 11.3],
  [3807.2, -2740.2, 11.5],
  [3807.4, -2732.2, 8.8],
  [3804.6, -2725.1, 13.8],
  [3808.8, -2717.2, 13.7],
  [3808.2, -2705.2, 14.1],
  [3802.4, -2700.0, 4.3],
  [3804.6, -2691.1, 4.8],
  [3803.8, -2684.1, 17.1],
  [3803.1, -2674.1, 6.5],
  [3803.3, -2667.1, 8.7],
  [3801.6, -2660.0, 14.3],
  [3799.7, -2653.9, 15.1],
  [3801.0, -2644.0, 14.2],
  [3800.3, -2635.9, 17.4],
  [3797.5, -2627.9, 14.6],
  [3795.9, -2615.8, 18.1],
  [3794.3, -2601.8, 9.6],
  [3795.7, -2588.8, 7.0],
  [3796.9, -2716.9, 3.5],
  [3794.7, -2721.8, 3.5],
  [3795.0, -2745.8, 3.6],
]

// Low growth along the visible garden edges. The canopy hides the
// understorey in the DOM, so heights and clump sizes are estimates.
const shrubs = [
  [3808.5, -2746.8, 1.5],
  [3807.5, -2744.7, 1.3],
  [3806.0, -2742.4, 1.8],
  [3804.5, -2739.2, 1.5],
  [3804.2, -2737.4, 1.7],
  [3805.2, -2735.5, 1.35],
  [3805.4, -2730.6, 1.45],
  [3804.4, -2729.0, 1.3],
  [3803.9, -2727.1, 1.6],
  [3802.8, -2725.3, 1.6],
  [3803.0, -2723.5, 1.55],
  [3801.7, -2720.8, 1.5],
  [3800.6, -2719.1, 1.6],
  [3798.2, -2718.7, 1.7],
  [3800.3, -2709.9, 1.2],
  [3800.6, -2708.2, 1.32],
  [3801.8, -2701.4, 1.4],
  [3802.1, -2699.5, 1.5],
  [3802.6, -2697.8, 1.6],
  [3803.4, -2696.2, 1.4],
  [3803.4, -2694.2, 1.6],
  [3803.9, -2692.3, 1.5],
  [3803.3, -2687.0, 1.3],
  [3802.9, -2685.3, 1.4],
  [3803.2, -2683.5, 1.7],
  [3803.0, -2680.9, 1.5],
  [3801.9, -2669.5, 1.5],
  [3801.6, -2667.9, 1.25],
  [3801.6, -2666.5, 1.3],
  [3800.9, -2665.0, 1.45],
  [3799.6, -2656.2, 1.5],
  [3798.4, -2654.4, 1.8],
  [3798.3, -2652.4, 1.65],
  [3798.0, -2650.5, 1.45],
  [3797.5, -2648.6, 1.3],
]

// Clipped hedges along paths and between plots. The last column is
// the estimated height, with openings left for access.
const hedges = [
  [3777.6, -2789.1, 3777.4, -2775.8, 1.45],
  [3777.2, -2774.4, 3794.2, -2773.6, 1.15],
  [3780.0, -2767.7, 3794.9, -2767.4, 1.25],
  [3777.8, -2765.4, 3777.4, -2752.8, 1.4],
  [3777.3, -2751.4, 3776.9, -2738.1, 1.25],
  [3776.7, -2736.6, 3776.6, -2719.8, 1.35],
  [3776.8, -2719.4, 3793.2, -2717.8, 1.15],
  [3778.0, -2736.4, 3793.4, -2736.3, 1.12],
  [3779.3, -2732.8, 3793.6, -2733.0, 0.74],
  [3779.4, -2729.9, 3793.7, -2730.2, 0.75],
  [3772.7, -2713.6, 3795.0, -2711.1, 1.23],
  [3767.0, -2711.4, 3767.2, -2695.7, 1.3],
  [3767.2, -2694.1, 3767.6, -2671.7, 1.4],
  [3767.8, -2669.7, 3768.0, -2657.5, 1.45],
  [3768.1, -2655.7, 3768.4, -2640.5, 1.3],
  [3768.5, -2637.5, 3769.1, -2618.5, 1.24],
  [3769.2, -2615.5, 3769.7, -2597.5, 1.42],
  [3767.5, -2694.7, 3779.5, -2693.9, 1.04],
  [3767.8, -2670.8, 3777.9, -2670.3, 1.11],
  [3778.1, -2670.3, 3777.3, -2654.6, 1.25],
  [3781.3, -2683.1, 3779.3, -2670.6, 1.3],
  [3782.8, -2683.1, 3795.8, -2681.4, 1.1],
  [3769.4, -2638.3, 3783.3, -2637.5, 1.2],
]

// Only roofs also identifiable on the leaf-off orthophotos. Centre,
// length along ridge, span, heading north of east in degrees, eaves,
// ridge (low/high roof samples above DGM1) and approximate roof colour.
const huts = [
  [3802.5, -2762.4, 5.9, 4.7, 0, 2.5, 3.1, 0x675f56],
  [3800.9, -2747.6, 5.8, 4.7, -1, 2.7, 3.2, 0x645f59],
  [3800.5, -2732.5, 6.4, 5.1, -1, 2.7, 3.0, 0x615954],
  [3796.9, -2704.3, 5.2, 5.8, 84, 2.4, 2.7, 0x665c56],
  [3798.2, -2690.1, 5.6, 4.9, 84, 2.8, 3.6, 0x625e55],
  [3797.6, -2674.6, 5.9, 5, 82, 2.7, 3.1, 0x545450],
  [3794.5, -2661.5, 5.7, 5.1, -7, 2.1, 2.5, 0x797267],
  [3793.3, -2644.7, 6.7, 5.8, -6, 2.5, 2.9, 0x5c5952],
  [3792.4, -2629.9, 6.4, 4.3, -6, 2.1, 2.5, 0x796c60],
  [3789.8, -2615.9, 7.9, 4.9, -6, 2.7, 3.2, 0x875745],
  [3769.2, -2765.4, 6.5, 5, 89, 2.1, 2.6, 0x838682],
  [3767.6, -2746.6, 7.5, 5.2, 89, 2.6, 2.9, 0x675b55],
  [3776.6, -2709.2, 5.9, 4.7, -4, 2.5, 2.9, 0x757879],
  [3776.1, -2689.0, 5.8, 5.6, -4, 2.5, 2.8, 0x785a4c],
  [3772.8, -2666.2, 5.5, 4.4, -3, 2.4, 2.6, 0x756660],
]

const hedgeWidth = 0.72
const hedgeStep = 2
const gardenRange = 265
const shadowRange = 48

export function gardenPlants(field: Field) {
  const ground = buildingGround(field)
  const plants: Plant[] = []
  function add(points: number[][], kind: Plant['kind']) {
    for (const [x, z, height] of points) {
      const r = height * (kind === 'bush' ? 0.12 : 0.05)
      let y = ground(x, z)
      for (const u of [-r, r]) for (const v of [-r, r]) y = Math.min(y, ground(x + u, z + v))
      plants.push({ x, z, y: y - 0.08, height, kind })
    }
  }
  add(crowns, 'plane')
  add(shrubs, 'bush')
  return plants
}

// Estimated plaster and timber tones. Keyed by position so that
// refining a single roof does not recolour neighbouring plots.
const hutWalls = [0xb5a68e, 0xc3b9a2, 0xa99984, 0xb9ac98, 0xbaac91]

export function gardens(root: Group, ground: Field['ground']) {
  const batch = new Batch()
  for (const [x, z, length, span, degrees, eave, top, color] of huts) {
    const hut = new Part(batch, x, ground(x, z), z, (degrees * Math.PI) / 180)
    const u = length / 2,
      v = span / 2
    const a = u - 0.16,
      b = v - 0.16
    let low = 0
    for (const i of [-a, a])
      for (const j of [-b, b]) {
        const [px, , pz] = hut.point(i, 0, j)
        low = Math.min(low, ground(px, pz) - hut.y)
      }
    const wall = hutWalls[Math.round(x - z) % hutWalls.length]
    const floor = low - 0.18
    // Meet the roof plane inside the overhang, including the gable corners.
    const head = top - ((top - eave) * b) / v
    hut.box(0, floor, 0, 2 * a, head - floor, 2 * b, wall)
    for (const sign of [-1, 1]) {
      const end = sign * a,
        edge = sign * v
      hut.face([end, head, -b], [end, head, b], [end, top, 0], null, wall)
      hut.face([-u, eave, edge], [u, eave, edge], [u, top, 0], [-u, top, 0], color)
    }
  }
  for (const [x, z, ex, ez, h] of hedges) {
    const length = Math.hypot(ex - x, ez - z)
    const n = Math.ceil(length / hedgeStep)
    const hedge = new Part(batch, x, 0, z, Math.atan2(z - ez, ex - x))
    const row = (i: number) => {
      const u = (i * length) / n
      const [px, , pz] = hedge.point(u, 0, 0)
      const y = ground(px, pz)
      const w = hedgeWidth / 2
      const top = y + h + 0.035 * Math.sin(u * 1.3)
      return [
        hedge.point(u, y - 0.18, -w),
        hedge.point(u, top, -w),
        hedge.point(u, top, w),
        hedge.point(u, y - 0.18, w),
      ] as const
    }
    let a = row(0)
    batch.face(...a, 0x546537, kind.leaf)
    for (let i = 1; i <= n; i++) {
      const b = row(i)
      for (let j = 0; j < 3; j++)
        batch.face(a[j], a[j + 1], b[j + 1], b[j], j === 1 ? 0x748344 : 0x546537, kind.leaf)
      a = b
    }
    batch.face(...a, 0x546537, kind.leaf)
  }

  const group = new Group()
  group.name = 'Gärten am Boskampweg'
  root.add(group)
  const { material } = streetMaterial()
  material.side = DoubleSide
  const { geometry } = batch.build()
  const mesh = new Mesh(geometry, material)
  mesh.receiveShadow = true
  group.add(mesh)
  const { center, radius } = geometry.boundingSphere!
  return (x: number, z: number) => {
    const distance = Math.hypot(center.x - x, center.z - z) - radius
    group.visible = distance < gardenRange
    mesh.castShadow = distance < shadowRange
  }
}

// OSM 161703873 reaches the gate. 1445415862 and 1445415863 connect
// it to the Boskampweg on either side of the trees. All three are paved.
export const gardenWays = new Set([511, 1516, 1517])

export function gardenPaths(
  root: Group,
  paving: Material,
  streets: number[][],
  project: ReturnType<typeof pathProjector>,
) {
  const stones = new PathSurface(3, 0.051)
  function branch(coords: number[]) {
    const points = []
    for (let i = 0; i < coords.length; i += 2)
      points.push({ x: coords[i] / 10, z: coords[i + 1] / 10, y: 0 })
    const axis = new Path(points, false)
    // Average each bend over a short chord. Retain the mapped endpoints
    // and the full three-metre width through both approaches.
    const radius = 1.8
    function section(s: number) {
      const p = axis.at(s, radius)
      if (s < radius || s > axis.length - radius) return p
      // The tangent of this moving average is the chord used by Path.at.
      p.x = p.z = 0
      for (let k = -5; k <= 5; k += 2) {
        const q = axis.position(s + (k * radius) / 6)
        p.x += q.x / 6
        p.z += q.z / 6
      }
      return p
    }
    let last = section(0)
    for (const d of axis.distances.slice(1, -1)) {
      for (let i = -3; i <= 3; i++) {
        const s = d + (i * radius) / 3
        if (s <= last.distance || s >= axis.length) continue
        const next = section(s)
        project(stones, last, next, -1.5, 1.5)
        last = next
      }
    }
    project(stones, last, section(axis.length), -1.5, 1.5)
  }
  branch([...streets[511].slice(1, -2), ...streets[1516].slice(1)])
  branch(streets[1517].slice(1))
  return stones.build(root, paving, 'Gartenwege')
}
