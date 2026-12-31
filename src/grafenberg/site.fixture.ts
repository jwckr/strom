import * as T from 'three'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { circuits } from '../world/course'
import type { Stage } from '../world/renderer'
import { createField } from './field'

export const course = circuits.grafenberg
export const field = createField(course)

beforeEach(() => {
  const context = new Proxy(
    {},
    {
      get: (_, key) => (key === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}),
    },
  )
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
})

afterEach(() => vi.unstubAllGlobals())

/** All visible instances, before camera frustum culling and shadow passes. */
export function cost(root: T.Object3D) {
  let triangles = 0,
    draws = 0
  root.traverseVisible((object) => {
    if (!(object instanceof T.Mesh)) return
    const g = object.geometry
    const count = object instanceof T.InstancedMesh ? object.count : 1
    if (!count) return
    triangles += (count * (g.index?.count ?? g.getAttribute('position').count)) / 3
    draws++
  })
  return { triangles, draws }
}

/** A rider must actually pass within range of the close model. */
export function visit(stage: Stage, station: number, maxTriangles: number, maxDraws: number) {
  const { root } = stage
  const p = course.at(station)
  stage.update(p.x, p.z, 42, station)
  const { triangles, draws } = cost(root)
  const box = new T.Box3().setFromObject(root)
  expect(triangles).toBeGreaterThan(0)
  expect(triangles).toBeLessThanOrEqual(maxTriangles)
  expect(draws).toBeLessThanOrEqual(maxDraws)
  expect(Number.isFinite(box.getSize(new T.Vector3()).length())).toBe(true)
  stage.update(-2000, -5000, 60)
  expect(cost(root).draws).toBe(0)
  stage.dispose()
  return box
}
