import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
} from 'three'
import { tau } from './form'
import type { Cyclist } from './traffic'

// Soft occlusion plus two narrow contact patches. Independent of the shadow
// camera and its texel size, also visible on the shaded side of the quay.
export function contactShadow() {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  function oval(z: number, w: number, l: number, opacity: number) {
    const n = 14
    for (const r of [0, 0.45, 1]) {
      const base = positions.length / 3
      for (let j = 0; j < n; j++) {
        const a = (tau * j) / n
        positions.push(w * r * Math.cos(a), 0, z + l * r * Math.sin(a))
        colors.push(0.012, 0.009, 0.009, opacity * (1 - r) ** 1.4)
        if (r) {
          const u = base + j,
            v = base + ((j + 1) % n)
          indices.push(u - n, v, u, v, u - n, v - n)
        }
      }
    }
  }
  oval(0, 0.352, 1.08, 0.56)
  for (const z of [-0.524, 0.524]) oval(z, 0.089, 0.242, 0.78)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 4))
  geometry.setIndex(indices)
  const material = new MeshBasicMaterial({
    transparent: true,
    vertexColors: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const mesh = new InstancedMesh(geometry, material, 2)
  mesh.frustumCulled = false
  mesh.name = 'Rheinradweg · Bodenkontakt'
  const transform = new Object3D()
  return {
    mesh,
    add(a: Cyclist, coverage = 1) {
      // Narrow all three contact patches together as their bike dissolves.
      transform.scale.x = coverage
      transform.position.set(a.x, a.y + 0.008, a.z)
      transform.rotation.set(a.pitch, a.yaw, 0, 'YXZ')
      transform.updateMatrix()
      mesh.setMatrixAt(mesh.count++, transform.matrix)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      mesh.dispose()
    },
  }
}
