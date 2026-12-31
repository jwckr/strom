import { knittkuhlHedge } from './knittkuhlBank'
import { gardenPlants } from './allotments'
import { duesselBanks } from './duesselBanks'
import { pillebachBanks } from './pillebachBanks'
import { gallberg } from './gallberg'
import { approachTrees } from '../wolfsaap/pastures'
import { surface } from './groundContact'
import { treeClearOfTracks } from './trackClearance'
import { growTrees } from '../grunewald'
import { model, species } from '../grunewald/growth'
import { specimen } from '../grunewald/render'
import type { Tree } from '../grunewald/plan'
import { createTrees, placement, type Plant } from '../trees'
import { grow } from '../trees/forms'
import { geometry } from '../trees/geometry'
import type { Stage } from '../world/renderer'
import { buildingGround } from './buildingGround'
import type { Field } from './field'
import { shrubs } from './fahneburg'
import { trees } from './wood.json'

/** A stem belongs to a wood when it stands this close to a well surrounded one.
 * Single rows along a street stay below the number of neighbours. Metres.
 * An estimate from the density of the survey, not a mapped forest boundary. */
export const wood = { radius: 18, neighbours: 5, edge: 15 }
/** Crown span of a stem in a closed stand, relative to its height. Neighbours keep it narrow. */
export const span = { slim: 0.74, broad: 0.92 }
/** Stem diameter per metre of span of the broadleaf models in src/grunewald/growth.ts. */
const STEM = 0.0246
const SHRUB = 4

type Site = { x: number; z: number; height: number; poplar: boolean }

function* sites(): Generator<Site> {
  for (const [a, b, h] of trees.filter(treeClearOfTracks))
    yield { x: a / 10, z: b / 10, height: h / 10, poplar: h > 170 && Math.abs(a % 11) === 0 }
}

/** Tells for each stem whether it grows in a closed stand. Reads positions only. */
export function stands(stems: readonly { x: number; z: number }[]) {
  const size = wood.radius
  const cells = new Map<number, number[]>()
  const cell = (v: number) => Math.floor(v / size)
  stems.forEach(({ x, z }, i) => {
    const key = cell(x) * 65536 + cell(z)
    const list = cells.get(key)
    if (list) list.push(i)
    else cells.set(key, [i])
  })
  function count(i: number, radius: number, accept: (j: number) => boolean) {
    const { x, z } = stems[i]
    let n = 0
    for (let a = cell(x) - 1; a <= cell(x) + 1; a++)
      for (let b = cell(z) - 1; b <= cell(z) + 1; b++)
        for (const j of cells.get(a * 65536 + b) ?? [])
          if (j !== i && (stems[j].x - x) ** 2 + (stems[j].z - z) ** 2 < radius ** 2 && accept(j)) n++
    return n
  }
  const core = stems.map((_, i) => count(i, wood.radius, () => true) >= wood.neighbours)
  return stems.map((_, i) => core[i] || count(i, wood.edge, (j) => core[j]) > 0)
}

// Both plane variants share the same root. Sample the fluted rim of each
// mesh and its edge midpoints, as a crease can run between two low corners.
function roots(variant: number) {
  const form = grow(variant)
  const trunk = { ...form, limbs: form.limbs.slice(0, 1), sprays: [] }
  const rim: [number, number][] = []
  for (const level of ['near', 'middle'] as const) {
    const mesh = geometry(trunk, variant, level)
    const p = mesh.attributes.position
    for (let i = 1; i < p.count && p.getY(i) === 0; i++) {
      rim.push([p.getX(i), p.getZ(i)])
      rim.push([(p.getX(i - 1) + p.getX(i)) / 2, (p.getZ(i - 1) + p.getZ(i)) / 2])
    }
    mesh.dispose()
  }
  return rim
}

/** Sort the surveyed plants by the renderer that draws them. The rail clearance has already been applied. */
export function plan(field: Field) {
  const { ground } = field
  const contact = surface(field)
  const terrain = buildingGround(field)
  const feet = { plane: roots(0), poplar: roots(2) }
  const models = species.map((_, i) => model(i))
  const buttresses = models.map(({ limbs, height }) =>
    limbs
      .filter(({ sides }) => sides === 6)
      .map(({ path }) => {
        const tip = path[path.length - 1]
        return [tip.x / height, tip.z / height]
      }),
  )
  const forest: Tree[] = []
  const open: Plant[] = []
  const stems: Site[] = []
  function plant({ x, z, height }: Site, kind: Plant['kind']) {
    // The projected crown centre puts the flared trunk in the east
    // stair at Rather Waldstadion. Offset only the modelled stem.
    if (x === 3882 && z === -3688.9) {
      x += 0.5
      z = -3689.2
    }
    const tree = { x, z, y: ground(x, z) - 0.23, height, kind }
    if (kind !== 'bush') {
      const { angle, width } = placement(tree)
      const c = width * Math.cos(angle),
        s = width * Math.sin(angle)
      // Keep the original depth on level ground. Leave 5 cm for creases
      // between samples and the fold from the near to the middle ring.
      for (const [u, v] of feet[kind])
        tree.y = Math.min(tree.y, terrain(x + u * c + v * s, z - u * s + v * c) - 0.05)
    }
    open.push(tree)
  }
  for (const site of sites()) {
    if (site.height < SHRUB) plant(site, 'bush')
    else stems.push(site)
  }
  const closed = stands(stems)
  stems.forEach((site, i) => {
    const { x, z, height } = site
    if (!closed[i]) return plant(site, site.poplar ? 'poplar' : 'plane')
    const seed = x * 0.7548 + z * 0.5698
    const share = span.slim + (span.broad - span.slim) * (seed - Math.floor(seed))
    // Solve the span formula of src/grunewald/render.ts for the diameter.
    const diameter = ((share - 0.46) / 0.54) * height * STEM
    // The renderer buries the centre by 12 cm. On steep banks account
    // for the downhill side of the trunk footprint as well.
    const { y, dx, dz } = contact(x, z)
    const drop = Math.min(0.48, 0.5 * diameter * Math.hypot(dx, dz))
    const tree: Tree = { x, z, y: Math.min(ground(x, z), y - drop), species: 'L', height, diameter }
    // The six buttresses run well beyond the stem. Keep their open ends
    // under the actual terrain triangles even when a rib crosses a crease.
    const { variant, c, s } = specimen(tree, models)
    // Leave 5 cm of the renderer's 12 cm allowance below each tip.
    for (const [u, v] of buttresses[variant])
      tree.y = Math.min(tree.y, terrain(x + u * c + v * s, z - u * s + v * c) + 0.07)
    forest.push(tree)
  })
  return { forest, open }
}

/** Avenues, gardens and shrubs keep the Rhine models. Closed stands use the forest models. */
export async function woodland(field: Field, signal?: AbortSignal): Promise<Stage[]> {
  const { ground } = field
  const { forest, open } = plan(field)
  for (const [x, z, height] of shrubs) open.push({ x, z, height, y: ground(x, z) - 0.16, kind: 'bush' })
  const stand = await growTrees(forest, signal, { solidWood: true })
  stand.root.name = 'Grafenberg · Laubwald'
  open.push(
    ...approachTrees(ground),
    ...gallberg(ground),
    ...gardenPlants(field),
    ...duesselBanks(field),
    ...pillebachBanks(field),
    ...knittkuhlHedge(field),
  )
  const avenues = createTrees(open)
  avenues.root.name = 'Grafenberg · Alleen und Gehölze'
  return [stand, avenues]
}
