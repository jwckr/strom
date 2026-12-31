import { Color, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { circuits, type RouteId } from '../world/course'
import { fit, Joint, tilt, type Point } from './form'
import { createCyclingLife } from './index'
import { createModel } from './model'
import { createTraffic, type Cyclist } from './traffic'

// Built-up stretches with a paved path, by the names the ride itself shows.
const town: Record<RouteId, string[]> = {
  city: ['Rheinuferpromenade', 'Tonhallenufer'],
  north: ['Rheinuferpromenade', 'Tonhallenufer'],
  long: ['Messe Düsseldorf', 'Kaiserswerth'],
  seentour: ['Stolbergallee', 'Fürstenweg'],
  haxterberg: ['Liboristraße', 'Westfriedhof'],
  grafenberg: ['Graf-Recke-Straße', 'Benderstraße'],
  havel: ['Heerstraße', 'Messe Süd', 'Eichkampstraße'],
}
const pose = (extra: Partial<Cyclist> = {}): Cyclist => ({
  style: 'courier',
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  travel: 0,
  seed: 0,
  station: 0,
  greeting: 0,
  ...extra,
})

describe.each(Object.values(circuits))('couriers on $title', (course) => {
  it('stay rare, oncoming and within the town while the rider approaches', () => {
    const sample = createTraffic(course, () => -Infinity)
    const colours = new Map<number, number>()
    const kits = fit('courier').kits
    let all = 0,
      previous = false
    for (let s = 0; s < course.length; s += 2) {
      const p = course.at(s)
      const riders = sample(p.x, p.z, s / 7)
      if (riders.length && !previous) all++
      previous = !!riders.length
      for (const a of riders) {
        if (a.style !== 'courier') continue
        expect(riders).toHaveLength(1)
        colours.set(a.seed, kits[Math.floor(a.seed / 10) % kits.length][1])
        expect(town[course.id]).toContain(course.progress(s).segment)
        expect(town[course.id]).toContain(course.progress(a.station).segment)
        expect(course.viaduct(a.station)).toBe(false)
        const line = course.at(a.station)
        expect(Math.sin(a.yaw) * line.dx + Math.cos(a.yaw) * line.dz).toBeGreaterThan(0.98)
      }
    }
    // Two per lap, each with a different box. The other passes stay as before.
    expect(colours.size).toBe(2)
    expect(new Set(colours.values()).size).toBe(2)
    expect(all).toBe(
      { city: 14, north: 19, long: 46, havel: 32, haxterberg: 33, grafenberg: 33, seentour: 33 }[
        course.id
      ],
    )
  })
})

it('shows a square box in all four colours with three light stripes on the visible sides', () => {
  const material = new MeshStandardMaterial()
  const model = createModel('courier', material)
  const f = fit('courier')
  const corner = (x: number, y: number, z: number): Point => tilt(f.hip, -f.lean, x, y, z)
  try {
    for (const [i, kit] of f.kits.entries()) {
      model.pose(pose({ seed: i * 10 }), 5, 0)
      const { position, color, normal, skinIndex } = model.mesh.geometry.attributes
      // The outer lower corner belongs to three flat panels of its own colour.
      const normals: Vector3[] = []
      const target = new Vector3(...corner(0.25, 0.115, 0.45))
      const paint = new Color(kit[1])
      for (let v = 0; v < position.count; v++) {
        if (new Vector3().fromBufferAttribute(position, v).distanceTo(target) > 1e-5) continue
        normals.push(new Vector3().fromBufferAttribute(normal, v))
        expect(skinIndex.getX(v)).toBe(Joint.torso)
        expect(color.getX(v) / paint.r).toBeGreaterThan(0.79)
        expect(color.getX(v) / paint.r).toBeLessThan(1.01)
      }
      expect(normals).toHaveLength(3)
      for (const [a, b] of [
        [0, 1],
        [1, 2],
        [2, 0],
      ])
        expect(normals[a].dot(normals[b])).toBeCloseTo(0, 5)
      // Each panel faces away from the middle of the box.
      const outward = target.clone().sub(new Vector3(...corner(0, 0.31, 0.29)))
      for (const n of normals) expect(n.dot(outward)).toBeGreaterThan(0.1)
    }
    // Stripes sit 5 mm proud on both flanks and on the back.
    const { position, normal } = model.mesh.geometry.attributes
    const panels = { left: 0, right: 0, back: 0 }
    const back = new Vector3(...corner(0, 0, 1)).sub(new Vector3(...f.hip))
    for (let v = 0; v < position.count; v++) {
      const q = new Vector3().fromBufferAttribute(position, v)
      const n = new Vector3().fromBufferAttribute(normal, v)
      if (Math.abs(q.x - 0.255) < 1e-5 && n.x > 0.999) panels.right++
      if (Math.abs(q.x + 0.255) < 1e-5 && n.x < -0.999) panels.left++
      const depth = q.sub(new Vector3(...f.hip)).dot(back)
      if (Math.abs(depth - 0.455) < 1e-5 && n.dot(back) > 0.999) panels.back++
    }
    expect(panels).toEqual({ left: 12, right: 12, back: 12 })
  } finally {
    model.dispose()
    material.dispose()
  }
})

it('fits between the grips and behind the helmet and costs less than the commuter up close', () => {
  const material = new MeshStandardMaterial()
  const courier = createModel('courier', material)
  const commuter = createModel('commuter', material)
  const f = fit('courier')
  expect(0.256).toBeLessThan(f.grip[0] - 0.025)
  const q = new Vector3()
  const triangles = (mesh: Mesh) => mesh.geometry.index!.count / 3
  try {
    for (const distance of [5, 30, 90]) {
      courier.pose(pose(), distance, 0)
      commuter.pose(pose({ style: 'commuter' }), distance, 0)
      expect(triangles(courier.mesh)).toBeLessThanOrEqual(triangles(commuter.mesh))
    }
    for (let i = 0; i < 24; i++) {
      courier.pose(pose({ travel: i * 0.31, seed: i }), 1 + i / 3, i)
      const { mesh } = courier
      mesh.updateMatrixWorld(true)
      const torso = mesh.skeleton.bones[Joint.torso]
      const { position, skinIndex } = mesh.geometry.attributes
      for (let v = 0; v < position.count; v++) {
        if (skinIndex.getX(v) !== Joint.head) continue
        mesh.getVertexPosition(v, q).applyMatrix4(mesh.matrixWorld)
        torso.worldToLocal(q)
        const y = q.y * Math.cos(f.lean) - q.z * Math.sin(f.lean),
          z = q.y * Math.sin(f.lean) + q.z * Math.cos(f.lean)
        if (y < 0.57 && z > 0.135) throw Error('Head inside the box at pose ' + i)
      }
    }
  } finally {
    courier.dispose()
    commuter.dispose()
    material.dispose()
  }
})

it('keeps the same draw calls and stays in budget for a complete pass by a courier', () => {
  const course = circuits.city
  const life = createCyclingLife(course, () => 0)
  const { x, z } = course.at(815.5)
  let peak = 0,
    calls = 0
  try {
    for (let t = 0; t < 27; t += 0.1) {
      life.update(x, z, t)
      let sum = 0,
        count = 0
      life.root.traverseVisible((o) => {
        if (!(o instanceof Mesh)) return
        const passes = o.castShadow ? 2 : 1
        sum += (o.geometry.index!.count / 3) * (o.count ?? 1) * passes
        count += passes
      })
      if (!t) expect(life.root.children.find((o) => o.visible)!.name).toMatch(/courier$/)
      peak = Math.max(peak, sum)
      calls = Math.max(calls, count)
    }
    expect(calls).toBeLessThanOrEqual(3)
    expect(peak).toBeLessThan(28000)
  } finally {
    life.dispose()
  }
})
