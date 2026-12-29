import { BufferGeometry, Mesh, MeshStandardMaterial, Texture } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { circuits } from '../../world/course'
import { cells, cellSplit, createField, depth, width } from '../field'
import { covers, createCrossings, exclusions } from './index'
import { ballast, masts, paved, rails, refined, surfaces, terrain, water } from './survey'

const course = circuits.haxterberg
const field = createField(course)
const corners = ({ points }: { points: Float32Array }) =>
  Array.from({ length: points.length / 3 }, (_, i) => [...points.subarray(i * 3, i * 3 + 3)])

describe('Straßen- und Bahnbrücken', () => {
  it('leaves the riding strip free and meets it without a step', () => {
    let near = 0
    for (const mesh of Object.values(surfaces))
      for (const [x, y, z] of corners(mesh)) {
        const p = course.project({ x, z })
        if (p.separation > 3) continue
        near++
        expect(p.separation).toBeGreaterThan(1.85)
        expect(Math.abs(y - course.at(p.distance).y), `${x}, ${z}`).toBeLessThan(0.05)
      }
    expect(near).toBeGreaterThan(200)
  })

  it('carries every carriageway above the drawn ground', () => {
    let buried = 0,
      points = 0
    for (const id of ['ring', 'alme'] as const) {
      const { points: p, triangles } = surfaces[id]
      for (let t = 0; t < triangles.length; t += 3) {
        const at = (o: number) =>
          (p[triangles[t] * 3 + o] + p[triangles[t + 1] * 3 + o] + p[triangles[t + 2] * 3 + o]) / 3
        points++
        if (at(1) < field.surface(at(0), at(2)) + 0.01) buried++
      }
    }
    expect(points).toBeGreaterThan(2000)
    expect(buried / points).toBeLessThan(0.003)
  })

  it('refines the relief without holes or towers', () => {
    let points = 0
    for (let j = 0; j < depth; j++)
      for (let i = 0; i < width; i++) {
        if (!refined(i, j)) continue
        const around = [cells[j][i], cells[j][i + 1], cells[j + 1][i], cells[j + 1][i + 1]]
        for (let v = 0; v <= 8; v++)
          for (let u = 0; u <= 8; u++) {
            const y = terrain(i, j, u / 8, v / 8)!
            points++
            expect(y, `${i}, ${j}`).toBeGreaterThan(Math.min(...around) / 100 - 9)
            expect(y, `${i}, ${j}`).toBeLessThan(Math.max(...around) / 100 + 9)
          }
      }
    expect(points).toBeGreaterThan(10000)
  })

  it('keeps the railway open below the Ring', () => {
    let below = 0
    for (const { points } of rails)
      for (const [x, y, z] of points) {
        const deck = paved.ring(x, z)
        if (deck === undefined) continue
        below++
        // Slab of 1.3 m, contact wire 5.5 m above the sleepers.
        expect(deck - 1.3 - y).toBeGreaterThan(5.6)
        expect(field.surface(x, z)).toBeLessThan(y + 0.2)
      }
    expect(below).toBeGreaterThan(8)
  })

  it('spans the Alme, which lies in its bed', () => {
    let below = 0
    for (const [x, y, z] of corners(water)) {
      const deck = paved.alme(x, z)
      if (deck === undefined) continue
      below++
      expect(deck - y).toBeGreaterThan(2.4)
    }
    expect(below).toBeGreaterThan(4)
  })

  it('puts masts beside the tracks', () => {
    for (const mast of masts) {
      let gap = Infinity
      for (const [x, , z] of corners(ballast)) gap = Math.min(gap, Math.hypot(x - mast.x, z - mast.z))
      expect(gap).toBeLessThan(12)
      expect(course.project(mast).separation).toBeGreaterThan(8)
    }
  })

  it('replaces the plain side streets and keeps plants away', () => {
    expect(covers(-2248, 1400)).toBe(true)
    expect(covers(-2990, 3077)).toBe(true)
    expect(covers(-2200, 1250)).toBe(false)
    expect(exclusions.some((e) => Math.hypot(e.x + 2248, e.z - 1400) < e.radius + 2)).toBe(true)
  })

  it('stays within the budget at km 21', () => {
    const asphalt = new MeshStandardMaterial({ map: new Texture() })
    const released = vi.fn()
    asphalt.addEventListener('dispose', released)
    asphalt.map!.addEventListener('dispose', released)
    const stage = createCrossings(course, field, asphalt)
    const road = stage.root.getObjectByName('Fahrbahn')
    expect(road).toBeInstanceOf(Mesh)
    expect((road as Mesh).material).toBe(asphalt)
    const p = course.at(21100)
    stage.update(p.x, p.z, 0)
    let calls = 0,
      triangles = 0
    stage.root.traverseVisible((node) => {
      if (!(node instanceof Mesh)) return
      const { index, drawRange } = node.geometry as BufferGeometry
      const n = Math.min(index!.count, drawRange.count) / 3
      calls += node.castShadow ? 2 : 1
      triangles += node.castShadow ? 2 * n : n
    })
    // Ground cells that would otherwise be two triangles. Those along the loop were fine before.
    let cells = 0
    for (let j = 0; j < depth; j++) for (let i = 0; i < width; i++) if (refined(i, j)) cells++
    console.info(`km 21.1: ${calls} calls, ${triangles} triangles, ${cells} refined cells`)
    expect(calls).toBeLessThanOrEqual(8)
    expect(triangles).toBeLessThan(40000)
    expect(cells * 2 * cellSplit ** 2).toBeLessThan(29000)
    const far = course.at(9000)
    stage.update(far.x, far.z, 0)
    expect(stage.root.children.every((c) => !c.visible)).toBe(true)
    stage.dispose()
    expect(released).not.toHaveBeenCalled()
    asphalt.map!.dispose()
    asphalt.dispose()
  })
})
