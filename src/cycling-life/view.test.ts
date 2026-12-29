import { InstancedMesh, SkinnedMesh, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { circuits } from '../world/course'
import { photoCamera } from '../world/photoCamera'
import { rideCamera } from '../world/rideCamera'
import { createCyclingLife } from './index'

const probes = [
  // Entry, frame at 8 m/s and 60 Hz, yaw and lift of a lens inside the posed mesh.
  ['city', 0, 454, -2.662318, 0.202243],
  ['havel', 0, 457, -0.393181, 0.289176],
  ['haxterberg', 0, 396, -2.795576, 0.282981],
  ['long', 7060, 559, -0.306487, 0.258559],
  ['north', 0, 481, -0.430349, 0.301035],
] as const

describe('passing cyclists at the playback lens', () => {
  for (const [id, start, frame, yaw, lift] of probes) {
    it('keeps the orbit free on ' + id + ' without moving the encounter', () => {
      const course = circuits[id]
      const life = createCyclingLife(course, () => -100)
      try {
        const time = frame / 60
        const s = start + time * 8
        const p = course.ride(s, 3.8)
        const entry = course.at(start)
        life.update(entry.x, entry.z, 0, start)
        life.update(p.x, p.z, time, s)
        const bike = life.root.children.find((n) => n instanceof SkinnedMesh && n.visible)!
        const shadow = life.root.children.find((n) => n instanceof InstancedMesh)!
        expect(bike).toBeDefined()
        expect(shadow.visible).toBe(true)
        const before = bike.position.clone()
        const pass = life.sidePass
        const view = (angle: number) => photoCamera(course, s, p, { yaw: angle, lift, zoom: 1 }, 1.6).eye
        life.clearView(view(yaw), p)
        expect(bike.visible).toBe(false)
        expect(shadow.visible).toBe(false)
        life.update(p.x, p.z, time, s)
        life.clearView(view(-yaw), p)
        expect(bike.visible).toBe(true)
        expect(shadow.visible).toBe(true)
        expect(bike.position).toEqual(before)
        expect(life.sidePass).toBe(pass)
        life.clearView(view(yaw), p)
        life.update(p.x, p.z, time, s)
        expect(bike.visible).toBe(true)
        expect(shadow.visible).toBe(true)
      } finally {
        life.dispose()
      }
    })
  }

  it('keeps a second rider and its contact shadow during a close pass', () => {
    const course = circuits.long
    const life = createCyclingLife(course, () => -100)
    try {
      const start = 9370
      const p = course.ride(start, 3.8)
      life.update(p.x, p.z, 0, start)
      const bikes = life.root.children.filter((n) => n instanceof SkinnedMesh && n.visible)
      expect(bikes).toHaveLength(2)
      const shadow = life.root.children.find((n) => n instanceof InstancedMesh) as InstancedMesh
      // The trailing gravel rider is level with the player. Its partner has passed.
      life.update(p.x, p.z, (126 + 5.7) / 7.9, start)
      expect(shadow.count).toBe(2)
      const eye = bikes[0].position.clone()
      eye.y += 0.98
      life.clearView(eye, p)
      expect(bikes.map((bike) => bike.visible)).toEqual([false, true])
      expect(shadow.count).toBe(1)
      expect(
        new Vector3().fromArray(shadow.instanceMatrix.array, 12).distanceTo(bikes[1].position),
      ).toBeLessThan(0.01)
    } finally {
      life.dispose()
    }
  })

  it('protects the centre of a fixed side view without an automatic pan', () => {
    const course = circuits.city
    const life = createCyclingLife(course, () => -100)
    try {
      life.update(0, 0, 0, 0)
      const s = 63.2
      const p = course.ride(s, 3.8)
      life.update(p.x, p.z, s / 8, s)
      const { eye } = rideCamera(course, s, 'side', true, p, life.sidePass)
      expect(eye).toEqual(rideCamera(course, s, 'side', true, p, 0).eye)
      expect(life.root.children.some((n) => n instanceof SkinnedMesh && n.visible)).toBe(true)
      life.clearView(eye, p)
      expect(life.root.children.some((n) => n.visible)).toBe(false)
    } finally {
      life.dispose()
    }
  })
})
