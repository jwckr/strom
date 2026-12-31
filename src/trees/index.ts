import { progressiveTrees } from './progression'
import { Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4 } from 'three'
import { rhine, treeTransitions } from './transitions'
import { paintAtlas } from './atlas'
import { forms, grow, random } from './forms'
import { geometry, levels, shrubDistanceScale, type Level } from './geometry'
import { treeMaterials } from './material'

export interface Plant {
  x: number
  y: number
  z: number
  height: number
  kind: 'plane' | 'poplar' | 'bush'
}

const horizon = rhine.fade.end
const nearLimit = rhine.near.count
const middleLimit = rhine.middle.count

export function placement(plant: Plant) {
  const rand = random(
    Math.imul(Math.round(100 * plant.x), 73856093) ^ Math.imul(Math.round(100 * plant.z), 19349663),
  )
  const variant = plant.kind === 'plane' ? (rand() > 0.5 ? 0 : 1) : plant.kind === 'poplar' ? 2 : 3
  const warmth = rand() ** 3
  const color = new Color(
    0.92 + warmth * 0.43,
    0.94 + rand() * 0.13,
    0.87 + rand() * 0.23,
  ).multiplyScalar(0.84 + rand() * 0.3)
  const angle = rand() * Math.PI * 2
  const width = plant.height * (0.85 + rand() * 0.31)
  const scale = plant.kind === 'bush' ? shrubDistanceScale : 1
  return { plant, variant, width, angle, color, scale, d: 0, mask: 0 }
}

type Entry = ReturnType<typeof placement>
interface Batch {
  mesh: InstancedMesh
  level: Level
  members: Entry[]
  dirty: boolean
}

export function createTrees(plants: Plant[]): {
  root: Group
  update(x: number, z: number, timeSeconds: number): void
  dispose(): void
} {
  const root = new Group()
  root.name = 'Rhein – vegetation'
  if (plants.length === 0) {
    return {
      root,
      update() {},
      dispose() {
        root.removeFromParent()
      },
    }
  }
  const entries = plants.map(placement)
  const models = forms.map((_, i) => grow(i))
  const map = paintAtlas(models)
  const { material, depth, viewerTime, transition } = treeMaterials(map, rhine.fade)
  const bands = treeTransitions(transition, rhine.step * shrubDistanceScale, rhine.near, rhine.middle)
  const shape = progressiveTrees((i, level, layout) => geometry(models[i], i, level, layout))
  const batches: Batch[] = []

  function batch(level: Level, variant: number, members: Entry[], limit: number) {
    const geo = shape(variant, level)
    const mesh = new InstancedMesh(geo, material, Math.min(members.length, limit))
    mesh.name = `${forms[variant]}-${variant}-${level}`
    mesh.count = 0
    mesh.visible = false
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.setColorAt(0, new Color())
    mesh.instanceColor!.setUsage(DynamicDrawUsage)
    mesh.castShadow = level === 'near'
    mesh.receiveShadow = level !== 'far'
    mesh.customDepthMaterial = depth
    const group = { mesh, level, members, dirty: false }
    batches.push(group)
    root.add(mesh)
    return group
  }

  const variants = models.map((_, i) => {
    const members = entries.filter((entry) => entry.variant === i)
    if (!members.length) return null
    return {
      near: batch('near', i, members, nearLimit),
      middle: batch('middle', i, members, middleLimit),
      far: batch('far', i, members, members.length),
    }
  })
  const local: Entry[] = []
  const matrix = new Matrix4()
  let lastX = Infinity
  let lastZ = Infinity

  function assign(entry: Entry, mask: number) {
    const changed = mask ^ entry.mask
    if (!changed) return
    const groups = variants[entry.variant]!
    if (changed & levels.near) groups.near.dirty = true
    if (changed & levels.middle) groups.middle.dirty = true
    if (changed & levels.far) groups.far.dirty = true
    entry.mask = mask
  }

  function upload(batch: Batch) {
    batch.dirty = false
    const { level, mesh } = batch
    mesh.count = 0
    for (const { mask, plant, color, angle, width } of batch.members) {
      if (!(mask & levels[level])) continue
      const { x, y, z, height } = plant
      const c = level === 'far' ? width : width * Math.cos(angle)
      const s = level === 'far' ? 0 : width * Math.sin(angle)
      matrix.set(c, 0, s, x, 0, height, 0, y, -s, 0, c, z, 0, 0, 0, 1)
      mesh.setMatrixAt(mesh.count, matrix)
      mesh.setColorAt(mesh.count, color)
      mesh.count++
    }
    mesh.visible = mesh.count !== 0
    if (!mesh.visible) return
    for (const buffer of [mesh.instanceMatrix, mesh.instanceColor!]) {
      buffer.clearUpdateRanges()
      buffer.addUpdateRange(0, buffer.itemSize * mesh.count)
      buffer.needsUpdate = true
    }
    mesh.computeBoundingSphere()
  }

  function update(x: number, z: number, timeSeconds: number) {
    viewerTime.set(x, z, timeSeconds)
    // Billboard orientation, wind and transitions are evaluated every frame
    // on the GPU. Only a change of membership causes a new buffer upload.
    if ((lastX - x) ** 2 + (lastZ - z) ** 2 < rhine.step ** 2) return bands.update(x, z)
    lastX = x
    lastZ = z
    local.length = 0
    for (const entry of entries) {
      const p = entry.plant
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2
      if (d2 >= (horizon / entry.scale + rhine.step) ** 2) assign(entry, 0)
      else if (d2 >= bands.outer ** 2) assign(entry, levels.far)
      else {
        entry.d = Math.sqrt(d2) * entry.scale
        local.push(entry)
      }
    }
    local.sort((a, b) => a.d - b.d)
    const { nearEnd, middleEnd, middleStart, farStart } = bands.select(local, x, z)
    for (const entry of local) {
      const d = entry.d
      let mask = d < nearEnd ? levels.near : 0
      if (d >= middleStart && d < middleEnd) mask |= levels.middle
      if (d >= farStart) mask |= levels.far
      assign(entry, mask)
    }
    for (const batch of batches) {
      if (batch.dirty) upload(batch)
    }
  }

  function dispose() {
    root.removeFromParent()
    root.clear()
    for (const { mesh } of batches) {
      mesh.geometry.dispose()
      mesh.dispose()
    }
    material.dispose()
    depth.dispose()
    map.dispose()
  }
  return { root, update, dispose }
}
