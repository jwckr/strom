import { Raycaster } from 'three'
import { expect, it, vi } from 'vitest'
import { offset } from '../world/path'
import { surface } from './groundContact'
import { frontages, yardLift } from './pathsLawns'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'

vi.mock('../pack', () => ({ baseOnly: true }))

it('joins the cycle path diagonally and carries the lowered paving to the footway', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const surfaces = road.root.children.filter((m) => ['Asphalt', 'Pflaster', 'Bankett'].includes(m.name))
  function material(s: number, r: number) {
    const p = offset(course.ride(s, 3.8), r)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    return ray.intersectObjects(surfaces)[0]?.object.name
  }
  for (const [from, to] of [
    [8085, 8095],
    [8746, 8759],
  ]) {
    expect(material(from - 1, -1)).toBe('Asphalt')
    expect(material(from + 1, 1)).toBe('Pflaster')
    for (let s = from; s < to; s += 0.5) {
      expect(material(s, -3), String(s)).toBe('Asphalt')
      expect(material(s, 3.6), String(s)).toBe('Pflaster')
    }
  }
  // The change on the riding line after the crossing falls inside a panel.
  for (const s of [8721, 8735.2, 8738, 8741]) expect(material(s, -3)).toBe('Asphalt')
  for (const s of [8732, 8983]) for (const r of [-4, 4]) expect(material(s, r)).toBe('Asphalt')
  for (const [s, edge, walk] of [
    [8266.6, 2.4, 7.5],
    [8913.2, 2.4, 7],
    [8927.9, -3.9, -8.4],
  ]) {
    const sign = Math.sign(edge)
    expect(material(s, edge - sign * 0.2)).toBe('Asphalt')
    for (let r = edge + sign * 0.2; Math.abs(r) < Math.abs(walk); r += sign * 0.5)
      expect(material(s, r), [s, r].join()).toBe('Pflaster')
  }
  road.dispose()
})

it('ramps the driveway into the frontage slabs and the crossing footway', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ground = surface(field)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const paving = road.root.children.filter((m) => m.name === 'Pflaster')
  function lift(s: number, r: number) {
    const { x, y, z } = offset(course.at(s, 3.8), r)
    ray.ray.origin.set(x, y + 1, z)
    const top = ray.intersectObjects(paving)[0]?.point.y ?? -Infinity
    return Math.max(yardLift, top - ground(x, z).y)
  }
  for (const r of [4.5, 5.5, 6.5, 7.2]) {
    let last = lift(8264, r)
    expect(last).toBe(yardLift)
    for (let i = 1; i <= 50; i++) {
      const s = 8264 + i / 10
      const h = lift(s, r)
      expect(Math.abs(h - last), [s, r].join()).toBeLessThan(0.012)
      // The 3 m access road underneath rises to 42 mm outside the kerb.
      if (s >= 8265.2 && s <= 8268) expect(h).toBeGreaterThan(0.046)
      last = h
    }
    expect(last).toBe(yardLift)
  }
  // All three drives meet the 54 mm footway on the same terrain mesh.
  for (const [s, r] of [
    [8265, 7.75],
    [8266.5, 7.75],
    [8268, 7.75],
    [8913.2, 7.25],
    [8927.9, -8.65],
  ]) {
    const h = lift(s, r)
    expect(h).toBeGreaterThan(0.054)
    expect(h).toBeLessThan(0.064)
  }
  road.dispose()
})

it('fills the open corners without stacking paving on the surveyed frontages', () => {
  const rows = new Map<number, number[]>()
  frontages(course, (s, green, outline) => {
    if (s < 8082 || s > 8994) return
    const p = course.at(s, 3.8)
    const side = Math.sign((outline[0].z - p.z) * p.dx - (outline[0].x - p.x) * p.dz)
    const key = side * s
    if (!rows.has(key)) rows.set(key, [])
    rows.get(key)!.push(green)
  })
  for (const [from, to, side] of [
    [8082, 8118, 1],
    [8085, 8115, -1],
    [8262, 8271, 1],
    [8718, 8757, 1],
    [8718, 8757, -1],
    [8901, 8997, 1],
    [8901, 8997, -1],
  ])
    for (let s = from; s < to; s += 3) expect(rows.get(side * s), String(side * s)).toEqual([0])
})
