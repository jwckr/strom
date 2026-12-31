import { surface } from './groundContact'
import {
  DynamicDrawUsage,
  Group,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  Vector3,
  type InstancedBufferGeometry,
  type Material,
} from 'three'
import { atlas } from '../waldgrund/atlas'
import { contact, fern, herbs, litter } from '../waldgrund/forms'
import { foliage, shade } from '../waldgrund/material'
import {
  batch,
  contactRange,
  fern as frond,
  litter as leaves,
  stride as layout,
} from '../waldgrund/scatter'
import type { Circuit } from '../world/course'
import { seeded } from '../world/path'
import type { Stage } from '../world/renderer'
import type { Field } from './field'
import { patches, room, type Patch } from './understorySites'

const stride = layout
const range = { grass: 39, fern: 29, litter: 16 }
const step = 1.5
const capacity = { grass: 5000, fern: 150, litter: 320, contact: 1700 }
const groups = 88 // clumps per 16 m cell
const mown = 6.7

/** Estimated, repeatable drifts under measured crowns. Only short grass on steep
 * green banks. Reserve woodland herbs, fern rosettes and dry litter for class 6. */
export function scatter(p: Patch, field: Field) {
  const random = seeded(Math.imul(p.x, 73856093) ^ Math.imul(p.z, 19349663))
  const signed = () => random() * 2 - 1
  const at = surface(field)
  const { grid } = field
  const half = grid.step / 2
  // Fold strays back into the owner cell without thinning the seams between
  // neighbouring forest samples. The full radius must stay on the same cover.
  const fold = (v: number) => (v > half ? grid.step - v : v < -half ? -grid.step - v : v)
  const cover = (x: number, z: number) =>
    grid.cells[Math.round((z - grid.z) / grid.step)][Math.round((x - grid.x) / grid.step)] % 10
  const habitat = p.forest ? 6 : 1
  const packed: number[] = []
  for (let i = 0; i < groups; i++) {
    const x0 = signed() * half,
      z0 = signed() * half
    const kind = random()
    let tile = 0
    if (!p.forest) tile = kind < 0.18 ? 2 : 0
    else if (kind < 0.16) tile = leaves
    else if (kind < 0.21) tile = frond
    else if (kind < 0.41) tile = 6
    else if (kind < 0.57) tile = 4
    else if (kind < 0.7) tile = 2
    const angle = random() * 2 * Math.PI
    const dx = Math.cos(angle),
      dz = Math.sin(angle)
    const stature = (tile === frond ? 0.56 : tile >= 4 ? 0.43 : 0.29) * (0.72 + random() * 0.56)
    const warmth = random() * 0.48,
      light = 0.61 + random() * 0.42
    const count = tile === frond ? 5 : tile === leaves ? 7 : 10
    for (let j = 0; j < count; j++) {
      const along = signed() * 1.72,
        cross = signed() * 0.73
      const x = p.x + fold(x0 + along * dx - cross * dz),
        z = p.z + fold(z0 + along * dz + cross * dx)
      const h = stature * (0.66 + 0.6 * random()),
        r = tile === leaves ? 0.14 + random() * 0.19 : 0.19 + h * 0.57
      const turn = random() * 2 * Math.PI
      const variant = tile + (random() < (tile === leaves ? 0.16 : 0.5) ? 1 : 0)
      const gain = light * (0.8 + random() * 0.4)
      const limit =
        (tile === leaves ? range.litter : tile === frond ? range.fern : range.grass) *
        (0.78 + 0.22 * random())
      const radius = r + 0.055 * (tile === leaves ? r : h)
      if (
        Math.max(Math.abs(x - p.x), Math.abs(z - p.z)) > half - radius &&
        (cover(x - radius, z - radius) !== habitat ||
          cover(x + radius, z - radius) !== habitat ||
          cover(x - radius, z + radius) !== habitat ||
          cover(x + radius, z + radius) !== habitat)
      )
        continue
      const gap = room(p, x, z, radius)
      if (!gap) continue
      const land = at(x, z)
      const slope = land.dx ** 2 + land.dz ** 2
      if (!(slope < 0.72 ** 2) || (!p.forest && slope < 0.18 ** 2)) continue
      const low = gap < mown || !p.forest
      if (low && tile === frond) continue
      const height = tile === leaves ? r : low ? Math.min(h, tile >= 4 ? 0.19 : 0.25) : h
      // Reject creases where a leaf would float or an entire root would show.
      const error = (u: number, v: number) =>
        Math.abs(at(x + u, z + v).y - land.y - u * land.dx - v * land.dz)
      if (
        Math.max(error(r, 0), error(-r, 0), error(0, r), error(0, -r)) >
        (tile === leaves ? 0.009 : 0.04 + height * 0.1)
      )
        continue
      packed.push(
        x,
        land.y,
        z,
        height,
        r * Math.cos(turn),
        r * Math.sin(turn),
        land.dx,
        land.dz,
        variant,
        warmth,
        gain,
        limit,
      )
    }
  }
  return new Float32Array(packed)
}

function stream(name: string, g: InstancedBufferGeometry, material: Material, limit: number) {
  const mesh = new Mesh(g, material)
  mesh.name = 'Grafenberg · ' + name
  mesh.receiveShadow = !material.transparent
  mesh.frustumCulled = false
  const storage = new Float32Array(limit * stride)
  const buffer = new InstancedInterleavedBuffer(storage, stride)
  buffer.setUsage(DynamicDrawUsage)
  for (const [i, key] of ['origin', 'span', 'pigment'].entries())
    g.setAttribute(key, new InterleavedBufferAttribute(buffer, 4, i * 4))
  let count = 0
  return {
    mesh,
    append(data: Float32Array, n: number) {
      if (count === limit) return
      const base = count * stride
      for (let j = 0; j < stride; j++) storage[base + j] = data[n + j]
      count++
    },
    submit() {
      mesh.visible = count > 0
      g.instanceCount = count
      if (count) {
        buffer.clearUpdateRanges()
        buffer.addUpdateRange(0, count * stride)
        buffer.needsUpdate = true
        count = 0
      }
    },
  }
}

export function understory(course: Circuit, field: Field): Stage {
  const root = new Group()
  root.name = 'Grafenberg · Waldgrund'
  const { index, col, row, key } = patches(course, field)
  const viewer = new Vector3()
  const map = atlas(),
    plants = foliage(viewer, map),
    shadow = shade(viewer)
  const streams = [
    stream('Gräser und Kräuter', herbs(), plants, capacity.grass),
    stream('Farne', fern(), plants, capacity.fern),
    stream('Laub und Reisig', litter(), plants, capacity.litter),
    stream('Bodenkontakt', contact(), shadow, capacity.contact),
  ]
  for (const { mesh } of streams) root.add(mesh)
  const local = new Map<Patch, Float32Array>()
  const reach = range.grass + step + field.grid.step / Math.SQRT2
  let lastX = Infinity,
    lastZ = Infinity,
    disposed = false
  function update(x: number, z: number, seconds: number) {
    if (disposed || !Number.isFinite(x + z + seconds)) return
    viewer.set(x, z, seconds)
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 < step ** 2) return
    lastX = x
    lastZ = z
    for (const p of local.keys())
      if ((x - p.x) ** 2 + (z - p.z) ** 2 > (reach + field.grid.step) ** 2) local.delete(p)
    for (let i = col(x - reach); i <= col(x + reach); i++)
      for (let j = row(z - reach); j <= row(z + reach); j++) {
        const p = index.get(key(i, j))
        if (!p || (x - p.x) ** 2 + (z - p.z) ** 2 > reach ** 2) continue
        let data = local.get(p)
        if (!data) {
          data = scatter(p, field)
          local.set(p, data)
        }
        for (let n = 0; n < data.length; n += stride) {
          const d2 = (x - data[n]) ** 2 + (z - data[n + 2]) ** 2
          if (d2 > (data[n + 11] + step) ** 2) continue
          streams[batch(data[n + 8])].append(data, n)
          if (d2 < (contactRange + step) ** 2) streams[3].append(data, n)
        }
      }
    for (const stream of streams) stream.submit()
    root.visible = streams.some((s) => s.mesh.visible)
  }
  update(course.points[0].x, course.points[0].z, 0)
  return {
    root,
    update,
    dispose() {
      if (disposed) return
      disposed = true
      index.clear()
      local.clear()
      root.removeFromParent()
      root.clear()
      for (const { mesh } of streams) mesh.geometry.dispose()
      plants.dispose()
      shadow.dispose()
      map.dispose()
    },
  }
}
