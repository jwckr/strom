import { type InstancedMesh, Matrix4, Texture, TextureLoader, Vector3 } from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { circuits } from './course'
import { offset } from './path'
import { createRoad } from './road'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each(['city', 'north'] as const)('ends every free ramp railing on a post on %s', (id) => {
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
  const context = new Proxy(
    {},
    { get: (_, key) => (key === 'getImageData' ? () => ({ data: [] }) : () => {}) },
  )
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
  const course = circuits[id]
  const road = createRoad(course, () => 0)
  const posts: Vector3[] = []
  const matrix = new Matrix4()
  road.root.traverse((node) => {
    if (node.name !== 'Ufer · Stab') return
    const mesh = node as InstancedMesh
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      posts.push(new Vector3().setFromMatrixPosition(matrix))
    }
  })
  const ends = course.distances.filter(
    (s, i) => i > 0 && course.viaduct(course.distances[i - 1]) && !course.viaduct(s),
  )
  expect(ends).toHaveLength(2)
  for (const s of ends)
    for (const side of [-2.15, 2.15]) {
      const end = offset(course.at(s, 4.4), side)
      const nearest = Math.min(...posts.map((p) => Math.hypot(p.x - end.x, p.z - end.z)))
      expect(nearest, s.toFixed(1) + ' / ' + side).toBeLessThan(0.05)
    }
  road.dispose()
})
