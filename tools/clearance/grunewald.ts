import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Vector3,
} from 'three'
import { forest } from '../../src/trees/transitions'
import type { Circuit } from '../../src/world/course'
import type { Stage } from '../../src/world/renderer'

/** Reconstruct the close and middle meshes, including the tree-specific
 * bend in the vertex shader. Ignore billboards and high crowns. The separate
 * forest audit also measures every low tip under the maximum estimated gust.
 * Emit bounded batches so a full lap doesn't retain gigabytes of foliage. */
export function* grunewald(course: Circuit, stage: Stage) {
  // The Grafenberg stands are set further back. Sample the full near range there.
  const reach = course.id === 'grafenberg' ? forest.near.radius : 18
  const batches = stage.root.children.filter(
    (node): node is InstancedMesh => node instanceof InstancedMesh && !node.name.endsWith(' far'),
  )
  const seen = new Set<string>()
  const world = new Matrix4()
  const v = new Vector3()
  const material = new MeshBasicMaterial()
  let triangles: number[] = []
  function flush() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(triangles, 3))
    triangles = []
    const mesh = new Mesh(geometry, material)
    mesh.name = stage.root.name + ' · Stämme und bodennahe Äste'
    return mesh
  }
  try {
    for (const p of course.sections(6)) {
      stage.update(p.x, p.z, 0)
      for (const mesh of batches) {
        const { position, detail } = mesh.geometry.attributes
        const index = mesh.geometry.index!
        const xyz = new Float32Array(position.count * 3)
        for (let j = 0; j < mesh.count; j++) {
          mesh.getMatrixAt(j, world)
          const e = world.elements
          const x = e[12],
            z = e[14]
          if ((x - p.x) ** 2 + (z - p.z) ** 2 > reach ** 2) continue
          const key = mesh.name + ':' + x + ':' + z
          if (seen.has(key)) continue
          seen.add(key)
          const mix = x * 0.271 + z * 0.592
          const seed = mix - Math.floor(mix)
          for (let k = 0; k < position.count; k++) {
            const h = position.getY(k)
            v.fromBufferAttribute(position, k)
            v.x +=
              (seed - 0.5) * Math.max(0, h - 0.22) * 0.14 +
              h * Math.sin(h * 6.28 + seed * 6.28) * (detail.getZ(k) > 1 ? 0.087 : 0.032)
            v.applyMatrix4(world).toArray(xyz, k * 3)
          }
          // Beyond the longest eye reach the broad phase in passages()
          // does the final rejection. Keep triangles straddling either plane.
          for (let k = 0; k < index.count; k += 3) {
            const a = 3 * index.getX(k),
              b = 3 * index.getX(k + 1),
              c = 3 * index.getX(k + 2)
            if (
              Math.min(xyz[a + 1], xyz[b + 1], xyz[c + 1]) > p.y + 7 ||
              Math.max(xyz[a + 1], xyz[b + 1], xyz[c + 1]) < p.y - 3.5
            )
              continue
            triangles.push(
              xyz[a],
              xyz[a + 1],
              xyz[a + 2],
              xyz[b],
              xyz[b + 1],
              xyz[b + 2],
              xyz[c],
              xyz[c + 1],
              xyz[c + 2],
            )
          }
          if (triangles.length >= 450000) yield flush()
        }
      }
    }
    if (triangles.length) yield flush()
    if (seen.size < 1000) throw new Error('Missing low woodland batches ' + seen.size)
  } finally {
    material.dispose()
  }
}
