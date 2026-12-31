import { progressiveTrees } from '../trees/progression'
import {
  Color,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Sphere,
  type Texture,
} from 'three'
import { forest, treeTransitions } from '../trees/transitions'
import { random } from '../trees/forms'
import { geometry, shrubScale, type Level } from './geometry'
import type { Model } from './growth'
import { materials } from './material'
import type { Tree } from './plan'

export const nearLimit = forest.near.count
export const middleLimit = forest.middle.count
const horizon = 1100
const step = forest.step
const guard = step * shrubScale
// The shader draws a tree as soon as it is within its edge, in every frame.
// Submit it one step early, so it never waits for the next spatial query.
const reach = horizon + step
const cell = (v: number) => Math.floor(v / 96)

export function specimen(tree: Tree, models: Model[]) {
  const { x, z, species, height, diameter } = tree
  const rand = random(Math.imul(4 * x, 73856093) ^ Math.imul(4 * z, 19349663))
  const bush = species === 'S'
  const variant = bush
    ? 5
    : species === 'B'
      ? 4
      : species === 'K'
        ? rand() < 0.52
          ? 0
          : 1
        : rand() < 0.53
          ? 2
          : 3
  const ref = models[variant]
  const angle = rand() * 2 * Math.PI
  // Combine recorded stem diameter and height rather than scaling a
  // thin young tree to the span of a veteran of the same height.
  const span = bush
    ? height
    : Math.min(
        height * 1.35,
        Math.max(height * 0.72, 0.46 * height + (0.54 * ref.height * diameter) / ref.diameter),
      )
  const width = span * (bush ? 1.06 + 0.55 * rand() : 0.91 + 0.26 * rand())
  const warmth = rand() ** 2
  const tint = new Color(0.83 + warmth * 0.54, 0.9 + rand() * 0.19, 0.77 + rand() * 0.34)
  tint.multiplyScalar((0.73 + 0.45 * rand()) * (bush ? 0.68 : height < 11 ? 0.77 : 1))
  const seed = x * 0.34765625 + z * 0.12890625
  const edge = bush ? 240 / shrubScale : 220 + 880 * (seed - Math.floor(seed)) ** 3
  return {
    plant: tree,
    variant,
    width,
    c: width * Math.cos(angle),
    s: width * Math.sin(angle),
    tint,
    scale: bush ? shrubScale : 1,
    edge,
    d: 0,
  }
}
type Plant = ReturnType<typeof specimen>
type Batch = { mesh: InstancedMesh; level: Level; slots: Plant[]; first: number; end: number }

export function render(trees: Tree[], models: Model[], map: Texture, solidWood = false) {
  const root = new Group()
  root.name = 'Grunewald'
  const { surface, depth, viewer, ranges } = materials(map, solidWood)
  const bands = treeTransitions(ranges, guard, forest.near, forest.middle)
  const cells = new Map<number, Plant[]>()
  const totals = models.map(() => 0)
  for (const tree of trees) {
    const plant = specimen(tree, models)
    const key = cell(tree.x) * 65536 + cell(tree.z)
    const bucket = cells.get(key)
    if (bucket) bucket.push(plant)
    else cells.set(key, [plant])
    totals[plant.variant]++
  }
  const shape = progressiveTrees((i, level, layout) => {
    const mesh = geometry(models[i], i, level, layout)
    if (solidWood && level === 'middle' && layout) {
      // The card is painted from these very joints. Collapse each ring onto
      // its axis, not onto a point on one side of the bark.
      const axis = mesh.attributes.position.clone()
      for (const [limb, { start, sides, knots }] of layout.wood) {
        let j = start
        for (const k of knots) {
          const p = models[i].limbs[limb].path[k]
          const h = models[i].height
          for (let n = 0; n <= sides; n++) axis.setXYZ(j++, p.x / h, p.y / h, p.z / h)
        }
      }
      mesh.setAttribute('endPosition', axis)
    }
    return mesh
  })
  const batches: Batch[] = []
  function batch(variant: number, level: Level, capacity: number): Batch {
    const geo = shape(variant, level)
    const mesh = new InstancedMesh(geo, surface, Math.min(capacity, totals[variant]))
    geo.setAttribute(
      'paint',
      new InstancedBufferAttribute(new Float32Array(mesh.count * 2), 2).setUsage(DynamicDrawUsage),
    )
    mesh.name = `Grunewald ${models[variant].species}${variant} ${level}`
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.setColorAt(0, new Color())
    mesh.instanceColor!.setUsage(DynamicDrawUsage)
    mesh.castShadow = mesh.receiveShadow = level !== 'far'
    mesh.customDepthMaterial = depth
    mesh.boundingSphere = new Sphere()
    mesh.count = 0
    mesh.visible = false
    root.add(mesh)
    const b = { mesh, level, slots: [], first: Infinity, end: 0 }
    batches.push(b)
    return b
  }
  const forms = totals.map((n, i) =>
    n
      ? {
          near: batch(i, 'near', nearLimit),
          middle: batch(i, 'middle', middleLimit),
          far: batch(i, 'far', n),
        }
      : null,
  )
  const matrix = new Matrix4()
  function submit(b: Batch, p: Plant) {
    const i = b.mesh.count++
    if (b.slots[i] === p) return
    b.slots[i] = p
    const { x, y, z, height } = p.plant
    const c = b.level === 'far' ? p.width : p.c
    const s = b.level === 'far' ? 0 : p.s
    matrix.set(c, 0, s, x, 0, height, 0, y - (p.variant === 5 ? 0.1 : 0.12), -s, 0, c, z, 0, 0, 0, 1)
    b.mesh.setMatrixAt(i, matrix)
    b.mesh.setColorAt(i, p.tint)
    const mark = p.plant.stripe
    b.mesh.geometry.attributes.paint.setXY(i, mark?.x ?? 0, mark?.z ?? 0)
    b.first = Math.min(i, b.first)
    b.end = i + 1
  }
  let lastX = Infinity,
    lastZ = Infinity
  const local: Plant[] = []
  function update(x: number, z: number, seconds: number) {
    viewer.set(x, z, seconds)
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 < step ** 2) return bands.update(x, z)
    lastX = x
    lastZ = z
    local.length = 0
    for (const b of batches) b.mesh.count = 0
    for (let i = cell(x - reach); i <= cell(x + reach); i++) {
      for (let j = cell(z - reach); j <= cell(z + reach); j++) {
        const plants = cells.get(i * 65536 + j)
        if (!plants) continue
        for (const p of plants) {
          const d2 = (p.plant.x - x) ** 2 + (p.plant.z - z) ** 2
          if (d2 >= (p.edge + step) ** 2) continue
          if (d2 * p.scale * p.scale >= bands.outer ** 2) submit(forms[p.variant]!.far, p)
          else {
            p.d = Math.sqrt(d2) * p.scale
            local.push(p)
          }
        }
      }
    }
    local.sort((a, b) => a.d - b.d)
    const { nearEnd, middleEnd, middleStart, farStart } = bands.select(local, x, z)
    for (const p of local) {
      const group = forms[p.variant]!
      if (p.d < nearEnd) submit(group.near, p)
      if (p.d >= middleStart && p.d < middleEnd) submit(group.middle, p)
      if (p.d >= farStart) submit(group.far, p)
    }
    for (const b of batches) {
      const { mesh, first, end } = b
      mesh.visible = mesh.count > 0
      b.slots.length = mesh.count
      // The driver can be above the ground under a bridge. A conservative
      // moving sphere avoids recomputing thousands of billboard bounds.
      mesh.boundingSphere!.center.set(x, 40, z)
      mesh.boundingSphere!.radius = b.level === 'far' ? reach + 120 : 210
      if (!end) continue
      for (const attr of [
        mesh.instanceMatrix,
        mesh.instanceColor!,
        mesh.geometry.attributes.paint as InstancedBufferAttribute,
      ]) {
        const pending = attr.updateRanges[0]
        const start = Math.min(first * attr.itemSize, pending?.start ?? Infinity)
        const until = Math.max(end * attr.itemSize, pending ? pending.start + pending.count : 0)
        attr.clearUpdateRanges()
        attr.addUpdateRange(start, until - start)
        attr.needsUpdate = true
      }
      b.first = Infinity
      b.end = 0
    }
  }

  function dispose() {
    root.removeFromParent()
    root.clear()
    local.length = 0
    cells.clear()
    for (const { mesh, slots } of batches) {
      slots.length = 0
      mesh.geometry.dispose()
      mesh.dispose()
    }
    surface.dispose()
    depth.dispose()
    map.dispose()
  }
  return { root, update, dispose }
}
