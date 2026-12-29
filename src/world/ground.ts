import * as THREE from 'three'
import type { Circuit } from './course'
import { relief } from './fallback/relief'
import { floodplain } from './fallback/material'
import { disposeGroup } from './geometry'

export interface Terrain {
  root: THREE.Group
  update(x: number, z: number): void
  /** What feet, posts and trunks stand on, built walks included. */
  ground(x: number, z: number): number
  /** The drawn terrain alone, where a built walk lies above it. */
  relief?(x: number, z: number): number
  dispose(): void
}

/** Compact fallback for the first launch or without the NRW cache. */
export function createFallback(course: Circuit): Terrain {
  const root = new THREE.Group()
  root.name = 'Rheinauen · Basismodell'
  const { positions, indices, bank, ground } = relief(course)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(bank, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, floodplain())
  mesh.name = 'Rheinwiesen'
  mesh.receiveShadow = true
  root.add(mesh)
  return {
    root,
    ground,
    update() {},
    dispose() {
      disposeGroup(root)
    },
  }
}
